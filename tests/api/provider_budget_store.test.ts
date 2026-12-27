import { randomUUID } from 'crypto';
import { ALL_BILLING, createBillingDb, type BillingDb } from './helpers/billing_db';
import { applyCreditTransaction, reserveCredits, releaseCredits, finalizeCredits, getCreditBalance } from '../../api/ai/credits';
import { SOL_LIMITS } from '../../api/ai/agent/response_budget';
import { createProviderBudgetStore, type ProviderAttemptIdentity, type ProviderBudgetStore } from '../../api/ai/agent/provider_budget_store';

let db: BillingDb;
let store: ProviderBudgetStore;
const RATE = SOL_LIMITS.maxInputNanoUsdPerToken, CACHE = SOL_LIMITS.cachedInputNanoUsdPerToken, OUT = SOL_LIMITS.outputNanoUsdPerToken;
const HOLD = 1000 * RATE + 512 * OUT;

beforeAll(async () => {
  db = await createBillingDb([...ALL_BILLING, 'billing/006_provider_budget_draft.sql']);
  store = createProviderBudgetStore(db.sql);
}, 60_000);
afterAll(async () => { await db?.pg.close(); });

beforeEach(async () => {
  // Synthetic DB only. Each test independently rehearses the singleton cap.
  await db.pg.exec('DELETE FROM provider_reply_attempts; DELETE FROM provider_reply_budgets; DELETE FROM provider_budget_policy;');
});

async function policy(overrides: { operation?: number; account?: number; exposure?: number; total?: number; enabled?: boolean } = {}) {
  await db.pg.query(`INSERT INTO provider_budget_policy (enabled,payment_environment,operation_limit_nano_usd,
     account_exposure_limit_nano_usd,global_exposure_limit_nano_usd,global_total_limit_nano_usd)
     VALUES($1,'sandbox',$2,$3,$4,$5)`, [
    overrides.enabled ?? true, overrides.operation ?? 300000000, overrides.account ?? 600000000,
    overrides.exposure ?? 1000000000, overrides.total ?? 2000000000,
  ]);
}

async function paidUser(credits=3) {
  const userId = await db.newUser();
  const grant = await applyCreditTransaction(db.sql, { userId, delta: credits, kind: 'purchase', reference: 'synthetic:' + randomUUID() });
  const lot = await db.one<{ id: string }>('SELECT id FROM credit_lots WHERE grant_transaction_id=$1', [grant.transactionId]);
  const p = await db.one<{ id: string }>(`INSERT INTO payments (environment,user_id,package_id,package_version,credits_purchased,
      paddle_price_id,paddle_transaction_id,checkout_state,amount_total,currency,lot_id,terms)
      VALUES('sandbox',$1,'synthetic',1,$2,'synthetic','synthetic:'||$3,'completed',1000,'USD',$4,'{}'::jsonb) RETURNING id`,
    [userId, credits, randomUUID(), lot.id]);
  await db.pg.query('UPDATE credit_lots SET payment_id=$1 WHERE id=$2', [p.id, lot.id]);
  return { userId, paymentId: p.id, lotId: lot.id, credits };
}

async function operation(userId: string, options: { credits?: number; model?: string; provider?: string }={}) {
  const operationId = randomUUID();
  const r = await reserveCredits(db.sql,{ userId,operationId,credits:options.credits ?? 1,
    endpoint:'conversation',provider:options.provider ?? 'openai',model:options.model ?? 'gpt-6-sol' });
  expect(r.status).toMatch(/^(applied|exempt)$/);
  const id = { userId,operationId,runId:randomUUID(),attemptId:randomUUID() };
  await store.open(id);
  return id;
}
const anotherAttempt = (id:ProviderAttemptIdentity) => ({ ...id, attemptId:randomUUID() });
const answer = (input=1000,output=512,cached=0,status='completed') => ({
  model:'gpt-6-sol',service_tier:'default',status,
  usage:{ input_tokens:input,output_tokens:output,input_tokens_details:{cached_tokens:cached} },
});
const reserve = (id:ProviderAttemptIdentity) => store.authorize(id,1000,512);

const denied = (status: string) => ({ dispatchAllowed:false,status });

test('draft migration defaults closed, no payment/operation or caller policy bypass', async () => {
  const user = await paidUser();
  const op = await operation(user.userId);
  expect(await reserve(op)).toEqual(denied('disabled'));
  await policy({enabled:false});
  expect(await reserve(op)).toEqual(denied('disabled'));
  await db.pg.exec('UPDATE provider_budget_policy SET enabled=true');
  expect(await store.open(op)).toBe('opened');
  expect(await reserve({...op,operationId:randomUUID()})).toEqual(denied('not_entitled'));
  expect(await reserve({...op,userId:await db.newUser()})).toEqual(denied('not_entitled'));
  expect(await store.authorize(op,-1,512)).toEqual(denied('invalid'));
  expect(await store.authorize(op,1000.5,512)).toEqual(denied('invalid'));
  expect(await store.authorize(op,272001,512)).toEqual(denied('invalid'));
  expect(await store.authorize(op,1000,10)).toEqual(denied('budget_exhausted'));
  expect(await db.rows('SELECT * FROM provider_reply_attempts')).toEqual([]);
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits); // no charge here
});

test('only verified payment-funded single-credit current-model reserved operations qualify', async () => {
  await policy();
  const user = await paidUser(5);
  const wrongModel=await operation(user.userId,{model:'gpt-6-astra'});
  expect(await reserve(wrongModel)).toEqual(denied('not_entitled'));
  const wrongProvider=await operation(user.userId,{provider:'other'});
  expect(await reserve(wrongProvider)).toEqual(denied('not_entitled'));
  const twoCredits=await operation(user.userId,{credits:2});
  expect(await reserve(twoCredits)).toEqual(denied('not_entitled'));
  const unlinked = await db.newUser();
  await applyCreditTransaction(db.sql,{userId:unlinked,delta:1,kind:'purchase',reference:'synthetic:'+randomUUID()});
  expect(await reserve(await operation(unlinked))).toEqual(denied('not_entitled'));
  const promo = await db.newUser();
  await applyCreditTransaction(db.sql,{userId:promo,delta:1,kind:'promo_grant'});
  expect(await reserve(await operation(promo))).toEqual(denied('not_entitled'));
  const dev=await db.newUser();
  await db.pg.query('UPDATE profiles SET billing_exempt=true WHERE id=$1',[dev]);
  expect(await reserve(await operation(dev))).toEqual(denied('not_entitled'));
  const other = await paidUser();
  const refunded = await operation(other.userId);
  await db.pg.query('UPDATE payments SET dispute_state=\'chargeback\' WHERE id=$1',[other.paymentId]);
  expect(await reserve(refunded)).toEqual(denied('not_entitled'));
  expect(await db.rows('SELECT * FROM provider_reply_attempts')).toEqual([]);
});

test('one fresh attempt dispatch permission only; concurrent/replayed attempts cannot share hold', async () => {
  await policy();
  const user=await paidUser(), op=await operation(user.userId);
  const [a,b]=await Promise.all([reserve(op),reserve(anotherAttempt(op))]);
  expect([a.dispatchAllowed,b.dispatchAllowed].filter(Boolean)).toHaveLength(1);
  const allowed=[a,b].find(x=>x.dispatchAllowed)!;
  if (!allowed.dispatchAllowed) throw new Error('no held attempt');
  expect(allowed.hold.reservedNanoUsd).toBe(HOLD);
  expect(await reserve(allowed.hold)).toEqual(denied('duplicate_attempt'));
  // New service object (worker restart) cannot forget pending reservation.
  expect(await createProviderBudgetStore(db.sql).authorize(anotherAttempt(op),1000,512)).toEqual(denied('pending'));
  expect(await db.rows('SELECT state FROM provider_reply_attempts')).toEqual([{state:'held'}]);
});

test('settle usage conservatively, enforce per-reply cumulative cap and exact replay', async () => {
  await policy({operation:15_000_000});
  const user=await paidUser(), op=await operation(user.userId);
  expect((await reserve(op)).dispatchAllowed).toBe(true);
  const response=answer(1000,300,700);
  const actual=(1000-700)*RATE+700*CACHE+300*OUT;
  expect(await store.settle(op,response)).toEqual({status:'settled',settledNanoUsd:actual});
  expect(await store.settle(op,response)).toEqual({status:'replayed',settledNanoUsd:actual});
  expect(await reserve(op)).toEqual(denied('duplicate_attempt'));
  const next=anotherAttempt(op);
  const hold=await store.authorize(next,1000,4096);
  expect(hold.dispatchAllowed).toBe(true);
  if (!hold.dispatchAllowed) throw new Error('expected hold');
  expect(hold.hold.outputLimit).toBe(Math.floor((15_000_000-actual-1000*RATE)/OUT));
  expect(hold.hold.reservedNanoUsd+actual).toBeLessThanOrEqual(15_000_000);
  expect(await store.settle(next,answer(1000,hold.hold.outputLimit,0))).toEqual({
    status:'settled',settledNanoUsd:hold.hold.reservedNanoUsd});
  expect(await reserve(anotherAttempt(op))).toEqual(denied('budget_exhausted'));
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits); // provider budget is never user-credit deduction
});

test('timeout/invalid usage leaves the entire hold and blocks future generations; later known charge stays blocked', async () => {
  await policy();
  const user=await paidUser(), op=await operation(user.userId);
  await reserve(op);
  expect(await store.uncertain(op)).toBe('uncertain');
  expect(await store.uncertain(op)).toBe('uncertain');
  expect(await reserve(anotherAttempt(op))).toEqual(denied('blocked'));
  expect(await store.settle(op,{ model:'gpt-6-sol',service_tier:'default' })).toEqual({status:'uncertain'});
  const held=await db.one<{ state:string; reserved_nano_usd:string; settled_nano_usd:null }>('SELECT state,reserved_nano_usd,settled_nano_usd FROM provider_reply_attempts WHERE attempt_id=$1',[op.attemptId]);
  expect(held.state).toBe('uncertain');
  expect(Number(held.reserved_nano_usd)).toBe(HOLD);
  expect(held.settled_nano_usd).toBeNull();
  expect(await store.settle(op,answer(1000,100,0))).toEqual({status:'settled',settledNanoUsd:1000*RATE+100*OUT});
  expect(await reserve(anotherAttempt(op))).toEqual(denied('blocked'));
});

test('incomplete/failed response with valid usage settles, but cannot buy another provider step; conflict never rewrites cost', async () => {
  await policy();
  const user=await paidUser(), op=await operation(user.userId);
  await reserve(op);
  expect(await store.settle(op,answer(1000,200,0,'incomplete'))).toEqual({status:'settled',settledNanoUsd:1000*RATE+200*OUT});
  expect(await reserve(anotherAttempt(op))).toEqual(denied('blocked'));
  expect(await store.settle(op,answer(1000,100,0,'incomplete'))).toEqual({status:'conflict',settledNanoUsd:1000*RATE+200*OUT});
  expect(await reserve(await operation(user.userId))).toEqual(denied('disabled'));
  expect(await db.one('SELECT freeze_reason FROM provider_budget_policy')).toEqual({freeze_reason:'conflicting_settlement'});
});

test('observed unexpected tier or token usage above hold freezes the entire policy, retaining uncertainty', async () => {
  await policy();
  const user=await paidUser(), op=await operation(user.userId);
  await reserve(op);
  expect(await store.settle(op,{...answer(1001),service_tier:'priority'})).toEqual({status:'uncertain'});
  expect(await db.one('SELECT enabled,freeze_reason FROM provider_budget_policy')).toEqual({
    enabled:false,freeze_reason:'provider_usage_contradiction',
  });
  // Simply switching enabled back on cannot bypass the explicit freeze marker.
  await db.pg.exec('UPDATE provider_budget_policy SET enabled=true');
  expect(await reserve(await operation((await paidUser()).userId))).toEqual(denied('disabled'));
  expect(await db.rows('SELECT state FROM provider_reply_attempts')).toEqual([{state:'uncertain'}]);
});
test('settlement may happen after release; known released expense accumulates across fresh credit reservations', async () => {
  await policy({account:11_000_000});
  const user=await paidUser(), op=await operation(user.userId);
  expect((await reserve(op)).dispatchAllowed).toBe(true);
  await releaseCredits(db.sql,op.operationId);
  expect(await reserve(anotherAttempt(op))).toEqual(denied('not_entitled'));
  expect(await store.settle(op,answer())).toEqual({status:'settled',settledNanoUsd:HOLD});
  const retry=await operation(user.userId);
  expect(await reserve(retry)).toEqual(denied('budget_exhausted'));
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits); // failed retry not charged
});

test('global exposure blocks fresh accounts and remains after a crashed/deleted operation', async () => {
  await policy({exposure:11_000_000});
  const user=await paidUser(), op=await operation(user.userId);
  await reserve(op);
  await releaseCredits(db.sql,op.operationId);
  await db.pg.query('DELETE FROM ai_operations WHERE operation_id=$1',[op.operationId]);
  const other=await paidUser();
  expect(await reserve(await operation(other.userId))).toEqual(denied('budget_exhausted'));
  expect(await db.rows('SELECT state FROM provider_reply_attempts')).toEqual([{state:'held'}]);
  // Even after deletion, authenticated late settlement can reconcile provider spend.
  expect(await store.settle(op,answer(0,0))).toEqual({status:'settled',settledNanoUsd:0});
});

test('delivered paid reply frees known exposure but all-time spend cap still limits actual expenses', async () => {
  await policy({account:11_000_000,exposure:11_000_000,total:17_000_000});
  const user=await paidUser(), op=await operation(user.userId);
  await reserve(op);
  await store.settle(op,answer());
  const next=await operation(user.userId);
  expect(await reserve(next)).toEqual(denied('budget_exhausted'));
  // Only existing credit finalization can establish finished paid delivery.
  await finalizeCredits(db.sql,op.operationId);
  expect(await reserve(next)).toMatchObject({dispatchAllowed:true});
  await store.settle(next,answer());
  await finalizeCredits(db.sql,next.operationId);
  expect(await reserve(await operation(user.userId))).toEqual(denied('budget_exhausted'));
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits-2);
});

test('a legitimately remaining credit in a partially refunded paid lot may authorize; fully refunded delivery re-enters exposure', async () => {
  await policy({account:11_000_000,exposure:11_000_000});
  const user=await paidUser(), op=await operation(user.userId);
  // Synthetic fixture: partial-refund financial state, remaining reserved credit.
  // The actual refund policy/credit revocation subsystem is not altered here.
  await db.pg.query('UPDATE payments SET refunded_amount=100 WHERE id=$1',[user.paymentId]);
  expect(await reserve(op)).toMatchObject({dispatchAllowed:true});
  await store.settle(op,answer());
  await finalizeCredits(db.sql,op.operationId);
  // Provider cost survives a later full refund or chargeback of paid delivery.
  await db.pg.query('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[user.paymentId]);
  const other=await paidUser();
  expect(await reserve(await operation(other.userId))).toEqual(denied('budget_exhausted'));
});

test('lost acknowledgment or unknown result does not grant authority to another worker', async () => {
  await policy();
  const user=await paidUser(), op=await operation(user.userId);
  const lost=createProviderBudgetStore({unsafe:async (query,params)=>{
    await db.sql.unsafe(query,params);
    throw new Error('synthetic response lost after SQL commit');
  }});
  await expect(lost.authorize(op,1000,512)).rejects.toThrow(/response lost/);
  expect(await reserve(op)).toEqual(denied('duplicate_attempt'));
  expect(await reserve(anotherAttempt(op))).toEqual(denied('pending'));
  expect(await db.rows('SELECT state FROM provider_reply_attempts')).toEqual([{state:'held'}]);
});

test('multi-account concurrent admission reserves under the same global policy lock', async () => {
  await policy({total:11_000_000});
  const a=await paidUser(),b=await paidUser();
  const first=await operation(a.userId),second=await operation(b.userId);
  const results=await Promise.all([reserve(first),reserve(second)]);
  expect(results.filter(x=>x.dispatchAllowed)).toHaveLength(1);
  expect(results.filter(x=>!x.dispatchAllowed)).toEqual([denied('budget_exhausted')]);
});

test('browser roles cannot access ledger, mutate policy, or call budget SQL functions', async () => {
  await policy();
  const user=await paidUser(), op=await operation(user.userId);
  await db.asClient(user.userId, async () => {
    await expect(db.rows('SELECT * FROM provider_reply_attempts')).rejects.toThrow(/permission denied/);
    await expect(db.pg.exec('UPDATE provider_budget_policy SET enabled=true')).rejects.toThrow(/permission denied/);
    await expect(reserve(op)).rejects.toThrow(/permission denied/);
    await expect(store.open(op)).rejects.toThrow(/permission denied/);
    await expect(store.close(op)).rejects.toThrow(/permission denied/);
  });
});

test('adapter refuses missing or malformed confirmation / SQL failure (never positive authorization)', async () => {
  for (const rows of [[], [{status:'held',output_limit:512,reserved_nano_usd:null}],
    [{status:'held',output_limit:512,reserved_nano_usd:1}], [{status:'unexpected'}]]) {
    const bad=createProviderBudgetStore({unsafe:async()=>rows});
    await expect(bad.authorize({userId:randomUUID(),operationId:randomUUID(),runId:randomUUID(),attemptId:randomUUID()},1000,512)).rejects.toThrow();
  }
});

test('first text finalizes the actual credit, then same active run can settle and generate a tool continuation; terminal close cannot reopen', async () => {
  await policy();
  const user=await paidUser(), first=await operation(user.userId);
  expect(await reserve(first)).toMatchObject({dispatchAllowed:true});
  expect(await finalizeCredits(db.sql,first.operationId)).toMatchObject({status:'applied'});
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits-1);
  expect(await reserve(anotherAttempt(first))).toEqual(denied('not_entitled')); // first response not terminal yet
  expect(await store.settle(first,answer())).toEqual({status:'settled',settledNanoUsd:HOLD});
  const second=anotherAttempt(first);
  expect(await reserve(second)).toMatchObject({dispatchAllowed:true});
  expect(await store.settle(second,answer())).toEqual({status:'settled',settledNanoUsd:HOLD});
  expect(await finalizeCredits(db.sql,first.operationId)).toMatchObject({status:'replayed'});
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits-1);
  expect(await store.close(first)).toBe('closed');
  expect(await store.close(first)).toBe('closed');
  expect(await reserve(anotherAttempt(first))).toEqual(denied('inactive_run'));
  expect(await store.open({...first,runId:randomUUID()})).toBe('not_entitled');
  expect(await db.rows('SELECT kind,delta FROM credit_transactions WHERE reference=$1',[first.operationId]))
    .toEqual([{kind:'ai_usage',delta:-1}]);
});

test('only one opaque run can open; duplicate open, wrong UUID, cross-operation and cross-owner replay denied', async () => {
  await policy();
  const user=await paidUser(), first=await operation(user.userId), second=await operation(user.userId);
  expect(await store.open(first)).toBe('duplicate_run');
  expect(await store.open({...first,runId:randomUUID()})).toBe('duplicate_run');
  expect(await reserve({...first,runId:second.runId})).toEqual(denied('unknown_run'));
  expect(await store.close({...first,runId:second.runId})).toBe('unknown_run');
  expect(await store.close({...first,userId:await db.newUser()})).toBe('unknown_run');
  expect(await reserve(first)).toMatchObject({dispatchAllowed:true});
  expect(await store.settle({...first,runId:second.runId},answer())).toEqual({status:'unknown_attempt'});
  expect(await store.uncertain({...first,runId:second.runId})).toBe('unknown_attempt');
  expect(await db.rows('SELECT state FROM provider_reply_attempts WHERE operation_id=$1',[first.operationId])).toEqual([{state:'held'}]);
  expect(await reserve({...second,runId:first.runId})).toEqual(denied('unknown_run'));
});

test('closed or expired runs do not renew or reopen across service restarts, including a held uncertain expense', async () => {
  await policy();
  const user=await paidUser(), first=await operation(user.userId);
  await reserve(first);
  await db.pg.query("UPDATE provider_reply_budgets SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE operation_id=$1",[first.operationId]);
  const restarted=createProviderBudgetStore(db.sql);
  expect(await restarted.open(first)).toBe('duplicate_run');
  expect(await restarted.open({...first,runId:randomUUID()})).toBe('duplicate_run');
  expect(await restarted.authorize(anotherAttempt(first),1000,512)).toEqual(denied('inactive_run'));
  expect(await restarted.close(first)).toBe('closed');
  expect(await restarted.uncertain(first)).toBe('uncertain');
  expect(await db.rows('SELECT state FROM provider_reply_attempts')).toEqual([{state:'uncertain'}]);
  expect(await restarted.settle(first,answer())).toEqual({status:'settled',settledNanoUsd:HOLD});
  expect(await restarted.authorize(anotherAttempt(first),1000,512)).toEqual(denied('inactive_run'));
});

test('cannot use early finalize as a gateway without a completed first provider response', async () => {
  await policy();
  const user=await paidUser(), first=await operation(user.userId);
  await finalizeCredits(db.sql,first.operationId);
  expect(await reserve(first)).toEqual(denied('not_entitled'));
  expect(await store.open({...first,runId:randomUUID()})).toBe('not_entitled');
  expect(await db.rows('SELECT * FROM provider_reply_attempts')).toEqual([]);
});

test('delivered continuation requires real matched credit transaction, allocation and live payment backing (refund ordering)', async () => {
  await policy();
  const user=await paidUser(), first=await operation(user.userId);
  await reserve(first);
  await finalizeCredits(db.sql,first.operationId);
  await store.settle(first,answer());
  // Wrong transaction cannot authorize despite delivered marker.
  const actual=await db.one<{usage_transaction_id:number}>('SELECT usage_transaction_id FROM ai_operations WHERE operation_id=$1',[first.operationId]);
  const wrong=await db.one<{id:number}>('SELECT grant_transaction_id AS id FROM credit_lots WHERE id=$1',[user.lotId]);
  await db.pg.query('UPDATE ai_operations SET usage_transaction_id=$2 WHERE operation_id=$1',[first.operationId,wrong.id]);
  expect(await reserve(anotherAttempt(first))).toEqual(denied('not_entitled'));
  await db.pg.query('UPDATE ai_operations SET usage_transaction_id=$2 WHERE operation_id=$1',[first.operationId,actual.usage_transaction_id]);
  await db.pg.query('DELETE FROM credit_allocations WHERE transaction_id=$1',[actual.usage_transaction_id]);
  expect(await reserve(anotherAttempt(first))).toEqual(denied('not_entitled'));
  await db.pg.query('INSERT INTO credit_allocations(transaction_id,lot_id,amount) VALUES($1,$2,-1)',[actual.usage_transaction_id,user.lotId]);
  await db.pg.query("UPDATE payments SET dispute_state='warning' WHERE id=$1",[user.paymentId]);
  expect(await reserve(anotherAttempt(first))).toEqual(denied('not_entitled'));
  await db.pg.query("UPDATE payments SET dispute_state='none',refunded_amount=100 WHERE id=$1",[user.paymentId]);
  const next=anotherAttempt(first);
  expect(await reserve(next)).toMatchObject({dispatchAllowed:true}); // legitimate remaining paid balance
  // Reversal after a committed hold cannot undo that expense. Block future sends, retain/reconcile current hold.
  await db.pg.query('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[user.paymentId]);
  expect(await reserve(anotherAttempt(first))).toEqual(denied('not_entitled'));
  expect(await store.uncertain(next)).toBe('uncertain');
  expect(await store.settle(next,answer())).toEqual({status:'settled',settledNanoUsd:HOLD});
  expect(await reserve(anotherAttempt(first))).toEqual(denied('not_entitled'));
  expect(await getCreditBalance(db.sql,user.userId)).toBe(user.credits-1); // did not change refund policy
});

test('lost open acknowledgment cannot recover authority by opening a second run', async () => {
  await policy();
  const user=await paidUser(), operationId=randomUUID(), id={userId:user.userId,operationId,runId:randomUUID(),attemptId:randomUUID()};
  await reserveCredits(db.sql,{userId:user.userId,operationId,credits:1,endpoint:'conversation',provider:'openai',model:'gpt-6-sol'});
  const lost=createProviderBudgetStore({unsafe:async(query,params)=>{
    await db.sql.unsafe(query,params);
    throw new Error('synthetic response lost after SQL commit');
  }});
  await expect(lost.open(id)).rejects.toThrow(/response lost/);
  expect(await store.open(id)).toBe('duplicate_run');
  expect(await store.open({...id,runId:randomUUID()})).toBe('duplicate_run');
  // Only a caller that observed the first open's positive ack may use its ID.
  expect(await db.rows('SELECT * FROM provider_reply_attempts')).toEqual([]);
});
