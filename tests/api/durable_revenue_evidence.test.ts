import fs from 'node:fs';
import path from 'node:path';
import { rehearseEarnedBacking } from '../../api/billing/earned_backing_rehearsal';
import { applyCreditTransaction } from '../../api/ai/credits';
import { DurableRevenueEvidenceStore } from '../../api/billing/durable_revenue_evidence';
import { collectAdjustmentHistory } from '../../api/billing/adjustment_history';
import { ALL_BILLING,createBillingDb,type BillingDb } from './helpers/billing_db';
const txn='txn_'+'1'.padStart(26,'0'),adj='adj_'+'1'.padStart(26,'0'),priceId='pri_'+'2'.padStart(26,'0');
const config={environment:'production' as const,apiBase:'https://api.paddle.com',apiKey:'pdl_live_synthetic_only'};
let db:BillingDb,store:DurableRevenueEvidenceStore,paymentId:string;
const source=new Date(Date.now()-10_000).toISOString();
function tx(version=source) {
  return {id:txn,status:'completed',currency_code:'ILS',updated_at:version,custom_data:{syllo_payment_id:paymentId},items:[{price:{id:priceId},quantity:1}],
    details:{totals:{currency_code:'ILS',subtotal:'5000',discount:'1000',tax:'500',total:'4500',grand_total:'4500',grand_total_tax:'500',credit:'0',credit_to_balance:'0',balance:'0'},
      payout_totals:{currency_code:'USD',subtotal:'1500',discount:'300',tax:'150',total:'1350',grand_total:'1350',grand_total_tax:'150',credit:'0',credit_to_balance:'0',balance:'0',fee:'90',earnings:'1110'},
      adjusted_totals:null as any,adjusted_payout_totals:null as any}};
}
const adjustment=(version:string)=>({id:adj,transaction_id:txn,action:'refund',status:'approved',currency_code:'ILS',created_at:version,updated_at:version,
  totals:{currency_code:'ILS',total:'1000'},payout_totals:{currency_code:'USD',total:'300',retained_fee:'0'},reason:'private reason not persisted'});
async function history(rows:unknown[]=[], fail=false){
  const f=jest.fn(async()=>fail?new Response('error',{status:503}):new Response(JSON.stringify({
    data:rows,meta:{pagination:{per_page:50,next:config.apiBase+'/adjustments',has_more:false,estimated_total:rows.length}},
  }),{status:200}));
  return collectAdjustmentHistory(config,txn,f as unknown as typeof fetch);
}
async function currentRow(){return db.one<any>('SELECT * FROM revenue_evidence_private.observations WHERE payment_id=$1 ORDER BY id DESC LIMIT 1',[paymentId]);}
async function ingest(transaction=tx(),adjustments:unknown[]=[],fail=false){
  const context=await store.loadPayment(paymentId);if(!context)throw new Error('missing context');
  return store.ingest(context,transaction,await history(adjustments,fail));
}
beforeAll(async()=>{
  db=await createBillingDb(ALL_BILLING);
  await db.pg.exec('CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const migration=fs.readFileSync(path.resolve(__dirname,'../../scripts/migrations/revenue_evidence/001_draft.sql'),'utf8');
  await db.pg.exec(migration);await db.pg.exec(migration);
  const exposure=fs.readFileSync(path.resolve(__dirname,'../../scripts/migrations/revenue_evidence/002_exposure_rehearsal_draft.sql'),'utf8');
  await db.pg.exec(exposure);await db.pg.exec(exposure);
  store=new DurableRevenueEvidenceStore(db.sql);
});
beforeEach(async()=>{
  const user=await db.newUser();
  const [row]=await db.pg.query<{id:string}>(`INSERT INTO payments(user_id,environment,package_id,package_version,credits_purchased,
    paddle_price_id,paddle_transaction_id,currency,amount_total,refunded_amount,checkout_state,terms)
    VALUES($1,'production','credits_small',2,10,$3,$2,'ILS',4500,0,'completed','{}') RETURNING id::text`,[user,txn,priceId]).then(r=>r.rows);
  paymentId=row.id;
});
afterEach(async()=>{await db.pg.query('UPDATE payments SET paddle_transaction_id=NULL WHERE id=$1',[paymentId]);});
afterAll(async()=>db.pg.close());

test('genuine complete history stores minimized earnings projection; copied proof and failed scan invalidate current',async()=>{
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'NO_OBSERVATION'});
  const r=await ingest();
  expect(r).toMatchObject({state:'known',originalUsdEarningsCents:'1110',adjustedUsdEarningsCents:'1110'});
  expect(await store.current(paymentId)).toEqual(r);
  const row=await currentRow();
  expect(Object.keys(row).sort()).toEqual(['id','payment_id','environment','local_fingerprint','source_updated_at','source_digest','capture_started_at','recorded_at','status','reason','adjustments_complete','original_earnings_usd_cents','adjusted_earnings_usd_cents'].sort());
  expect(row.local_fingerprint).toMatch(/^[0-9a-f]{64}$/);expect(row.source_digest).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(row)).not.toContain(txn);expect(JSON.stringify(row)).not.toContain(priceId);
  const context=(await store.loadPayment(paymentId))!,h=await history();
  expect(await store.ingest(context,tx(),JSON.parse(JSON.stringify(h)))).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});expect((await currentRow()).original_earnings_usd_cents).toBeNull();
  expect(await ingest()).toMatchObject({state:'known'});
  expect(await ingest(tx(),[],true)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
});
test('local refund invalidates old capture; freshly verified adjusted evidence remains accounting-only and dispute blocks',async()=>{
  expect(await ingest()).toMatchObject({state:'known'});const old=(await store.loadPayment(paymentId))!;
  await db.pg.query('UPDATE payments SET refunded_amount=1000,updated_at=clock_timestamp() WHERE id=$1',[paymentId]);
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'LOCAL_CHANGED'});
  expect(await store.ingest(old,tx(),await history())).toEqual({state:'unknown',reason:'LOCAL_CHANGED'});
  const revision=new Date(Date.now()-1000).toISOString(),updated=tx(revision);
  updated.details.adjusted_totals={currency_code:'ILS',grand_total:'3500'};
  updated.details.adjusted_payout_totals={currency_code:'USD',total:'1050',tax:'120',fee:'90',retained_fee:'0',chargeback_fee:{amount:'0'},earnings:'840'};
  expect(await ingest(updated,[adjustment(revision)])).toMatchObject({state:'known',originalUsdEarningsCents:'1110',adjustedUsdEarningsCents:'840'});
  expect(JSON.stringify(await currentRow())).not.toContain('private reason');
  await db.pg.query("UPDATE payments SET dispute_state='warning' WHERE id=$1",[paymentId]);
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'INELIGIBLE_LOCAL_PAYMENT'});
  expect(await ingest(updated,[adjustment(revision)])).toEqual({state:'unknown',reason:'INELIGIBLE_LOCAL_PAYMENT'});
});
test('same revision conflict persists until newer source; older capture cannot restore positive evidence',async()=>{
  expect(await ingest()).toMatchObject({state:'known'});
  const altered=tx();altered.details.payout_totals.fee='100';altered.details.payout_totals.earnings='1100';
  expect(await ingest(altered)).toEqual({state:'unknown',reason:'SOURCE_CONFLICT'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'SOURCE_CONFLICT'});
  expect(await ingest()).toEqual({state:'unknown',reason:'SOURCE_CONFLICT'});
  const fresh=tx(new Date(Date.now()-1000).toISOString());
  expect(await ingest(fresh)).toMatchObject({state:'known'});
  expect(await ingest()).toEqual({state:'unknown',reason:'STALE_SOURCE'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'STALE_SOURCE'});
  expect(await ingest(fresh)).toMatchObject({state:'known'});
});
test('missing revision and genuine unknown warning clear evidence',async()=>{
  expect(await ingest()).toMatchObject({state:'known'});
  const missing=tx();delete (missing as any).updated_at;
  expect(await ingest(missing)).toEqual({state:'unknown',reason:'UNVERIFIED_SOURCE_REVISION'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'UNVERIFIED_SOURCE_REVISION'});
  const version=new Date(Date.now()-1000).toISOString();
  expect(await ingest(tx(version),[{...adjustment(version),action:'chargeback_warning',status:'pending_approval'}])).toEqual({state:'unknown',reason:'ADJUSTMENT_REVIEW_REQUIRED'});
  expect((await currentRow()).adjusted_earnings_usd_cents).toBeNull();
});
test('stale context rejected; current read expires even known persisted observation',async()=>{
  const clock=jest.spyOn(Date,'now').mockReturnValue(Date.now()-120_000);
  let context,h;
  try{context=await store.loadPayment(paymentId);h=await history();}finally{clock.mockRestore();}
  expect(await store.ingest(context!,tx(new Date(Date.now()-121_000).toISOString()),h!)).toEqual({state:'unknown',reason:'STALE_CAPTURE'});
  expect(await ingest()).toMatchObject({state:'known'});
  const row=await currentRow();
  await db.pg.query(`INSERT INTO revenue_evidence_private.observations(payment_id,environment,local_fingerprint,source_updated_at,source_digest,
    capture_started_at,status,adjustments_complete,original_earnings_usd_cents,adjusted_earnings_usd_cents)
    VALUES($1,'production',$2,$3,$4,clock_timestamp()-interval '2 minutes','known',true,1110,1110)`,[paymentId,row.local_fingerprint,row.source_updated_at,row.source_digest]);
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'STALE_CAPTURE'});
});
test('concurrent observations serialize, records immutable, private role denied and DB outage fails closed',async()=>{
  const a=(await store.loadPayment(paymentId))!,b=(await store.loadPayment(paymentId))!;
  const [h1,h2]=await Promise.all([history(),history()]);
  const rs=await Promise.all([store.ingest(a,tx(),h1),store.ingest(b,tx(),h2)]);expect(rs.every(r=>r.state==='known')).toBe(true);
  expect((await db.one<any>('SELECT COUNT(*)::int AS n FROM revenue_evidence_private.observations WHERE payment_id=$1',[paymentId])).n).toBe(2);
  await expect(db.pg.query("UPDATE revenue_evidence_private.observations SET status='unknown' WHERE payment_id=$1",[paymentId])).rejects.toThrow(/append-only/);
  await expect(db.pg.query('DELETE FROM revenue_evidence_private.observations WHERE payment_id=$1',[paymentId])).rejects.toThrow(/append-only/);
  for(const role of ['anon','authenticated','service_role']){await db.pg.exec('SET ROLE '+role);
    try{await expect(db.pg.query('SELECT * FROM revenue_evidence_private.observations')).rejects.toThrow(/permission denied/);}
    finally{await db.pg.exec('RESET ROLE');}}
  const broken=new DurableRevenueEvidenceStore({unsafe:async()=>{throw new Error('private DSN');},begin:async()=>{throw new Error('private DSN');}});
  expect(await broken.loadPayment(paymentId)).toBeNull();expect(await broken.current(paymentId)).toEqual({state:'unknown',reason:'DATABASE_UNAVAILABLE'});
  expect(await broken.ingest(a,tx(),h1)).toEqual({state:'unknown',reason:'DATABASE_UNAVAILABLE'});
});

test('full refund and changed package entitlement cannot silently reuse a prior financial identity',async()=>{
  expect(await ingest()).toMatchObject({state:'known'});
  await db.pg.query('UPDATE payments SET credits_purchased=20 WHERE id=$1',[paymentId]);
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'LOCAL_CHANGED'});
  expect(await ingest()).toEqual({state:'unknown',reason:'SOURCE_CONFLICT'});
  await db.pg.query('UPDATE payments SET refunded_amount=4500 WHERE id=$1',[paymentId]);
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'INELIGIBLE_LOCAL_PAYMENT'});
});

test('preferred observe path uses two actual synthetic transaction GETs and a complete scan, changed or failed source invalidates previous evidence',async()=>{
  const response=(v:unknown)=>new Response(JSON.stringify({data:v}),{status:200});
  const empty=()=>new Response(JSON.stringify({data:[],meta:{pagination:{per_page:50,next:config.apiBase+'/adjustments',has_more:false,estimated_total:0}}}),{status:200});
  const transport=(responses:Response[])=>{
    const mock=jest.fn(async(_url:string)=>{const r=responses.shift();if(!r)throw new Error('unexpected request');return r;});
    return {mock,fetch:mock as unknown as typeof fetch};
  };
  const good=transport([response(tx()),empty(),response(tx())]);
  expect(await store.observe(paymentId,config,good.fetch)).toMatchObject({state:'known',originalUsdEarningsCents:'1110',adjustedUsdEarningsCents:'1110'});
  expect(good.mock.mock.calls.map(c=>new URL(c[0]).pathname)).toEqual(['/transactions/'+txn,'/adjustments','/transactions/'+txn]);
  expect(await store.current(paymentId)).toMatchObject({state:'known'});
  const changed=tx();changed.details.payout_totals.fee='100';changed.details.payout_totals.earnings='1100';
  const unstable=transport([response(tx()),empty(),response(changed)]);
  expect(await store.observe(paymentId,config,unstable.fetch)).toEqual({state:'unknown',reason:'UNVERIFIED_SOURCE_REVISION'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'UNVERIFIED_SOURCE_REVISION'});
  expect((await currentRow()).adjusted_earnings_usd_cents).toBeNull();
  const again=transport([response(tx()),empty(),response(tx())]);
  expect(await store.observe(paymentId,config,again.fetch)).toMatchObject({state:'known'});
  const failed=transport([response(tx()),new Response('failed',{status:503})]);
  expect(await store.observe(paymentId,config,failed.fetch)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  expect(await store.current(paymentId)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  expect(failed.mock).toHaveBeenCalledTimes(2);
});


// Rehearsal only: the test explicitly seeds a hypothetical payment ceiling,
// minimum risk remainder and per-operation exposure. These are NOT prices or
// launch settings. Existing metering reservation functions are exercised.
async function backingFixture({observe=true,policy=true,source='purchased'}={}){
  const {user_id:userId}=await db.one<{user_id:string}>('SELECT user_id FROM payments WHERE id=$1',[paymentId]);
  const grant=await applyCreditTransaction(db.sql,{userId,delta:10,kind:source==='purchased'?'purchase':'promo_grant',reference:'synthetic:'+paymentId});
  const {id:lotId}=await db.one<{id:string}>('SELECT id::text FROM credit_lots WHERE grant_transaction_id=$1',[grant.transactionId]);
  await db.pg.query('UPDATE credit_lots SET payment_id=$2 WHERE id=$1',[lotId,paymentId]);
  await db.pg.query('UPDATE payments SET lot_id=$2 WHERE id=$1',[paymentId,lotId]);
  if(policy)await db.pg.query(`INSERT INTO revenue_evidence_private.exposure_rehearsal_budgets
    (payment_id,max_total_nano_usd,max_operation_nano_usd,minimum_remainder_nano_usd) VALUES($1,500000000,300000000,8000000000)`,[paymentId]);
  if(observe)expect(await ingest()).toMatchObject({state:'known'});
  const op=async(label:string)=>{
    const operationId='rehearsal:'+paymentId+':'+label;
    const result=await db.one<{status:string}>(`SELECT status FROM reserve_ai_credits($1,$2,1,'conversation','synthetic','synthetic')`,[userId,operationId]);
    expect(result.status).toBe('applied');
    return {userId,operationId,worstCaseNanoUsd:'300000000'};
  };
  const snapshot=()=>db.one<{reserved:string;holds:string}>(`SELECT b.reserved_nano_usd::text AS reserved,
    COALESCE((SELECT SUM(h.reserved_nano_usd) FROM revenue_evidence_private.exposure_rehearsal_holds h WHERE h.payment_id=b.payment_id),0)::text AS holds
    FROM revenue_evidence_private.exposure_rehearsal_budgets b WHERE b.payment_id=$1`,[paymentId]);
  return {userId,lotId,op,snapshot};
}

test('competing reserved paid operations share one payment cap; one wins, replay never wins or increments',async()=>{
  const f=await backingFixture();
  const a=await f.op('a'),b=await f.op('b');
  const results=await Promise.all([rehearseEarnedBacking(db.sql,a),rehearseEarnedBacking(db.sql,b)]);
  expect(results.filter(r=>r.state==='recorded')).toHaveLength(1);
  expect(results).toContainEqual({state:'refused',reason:'EXPOSURE_EXHAUSTED'});
  const winner=results[0].state==='recorded'?a:b;
  expect(await rehearseEarnedBacking(db.sql,winner)).toEqual({state:'refused',reason:'DUPLICATE'});
  expect(await f.snapshot()).toEqual({reserved:'300000000',holds:'300000000'});
  // Releasing a credit operation does not imply no provider cost; hold remains.
  await db.pg.query("UPDATE ai_operations SET state='released' WHERE operation_id=$1",[winner.operationId]);
  const later=await f.op('later');
  expect(await rehearseEarnedBacking(db.sql,later)).toEqual({state:'refused',reason:'EXPOSURE_EXHAUSTED'});
  expect(await f.snapshot()).toEqual({reserved:'300000000',holds:'300000000'});
});

test('fresh payment refund invalidates backing; even new adjusted earnings below risk remainder + retained hold refuse',async()=>{
  const f=await backingFixture();
  const a=await f.op('before'),b=await f.op('after');
  expect(await rehearseEarnedBacking(db.sql,a)).toEqual({state:'recorded'});
  await db.pg.query('UPDATE payments SET refunded_amount=1000,updated_at=clock_timestamp() WHERE id=$1',[paymentId]);
  expect(await rehearseEarnedBacking(db.sql,b)).toEqual({state:'refused',reason:'UNKNOWN_BACKING'});
  const revision=new Date(Date.now()-1000).toISOString(),updated=tx(revision);
  updated.details.adjusted_totals={currency_code:'ILS',grand_total:'3500'};
  updated.details.adjusted_payout_totals={currency_code:'USD',total:'1050',tax:'120',fee:'90',retained_fee:'0',chargeback_fee:{amount:'0'},earnings:'840'};
  expect(await ingest(updated,[adjustment(revision)])).toMatchObject({state:'known',adjustedUsdEarningsCents:'840'});
  expect(await rehearseEarnedBacking(db.sql,{...b,worstCaseNanoUsd:'200000000'})).toEqual({state:'refused',reason:'EXPOSURE_EXHAUSTED'});
  await db.pg.query("UPDATE payments SET dispute_state='chargeback' WHERE id=$1",[paymentId]);
  expect(await rehearseEarnedBacking(db.sql,{...b,worstCaseNanoUsd:'1'})).toEqual({state:'refused',reason:'UNKNOWN_BACKING'});
  expect(await f.snapshot()).toEqual({reserved:'300000000',holds:'300000000'});
});

test('missing or stale evidence, missing policy, wrong user and noncash lots cannot record exposure',async()=>{
  const f=await backingFixture({observe:false});
  const op=await f.op('unknown');
  expect(await rehearseEarnedBacking(db.sql,op)).toEqual({state:'refused',reason:'UNKNOWN_BACKING'});
  expect(await rehearseEarnedBacking(db.sql,{...op,userId:await db.newUser()})).toEqual({state:'refused',reason:'NOT_PAID_RESERVATION'});
  expect(await ingest()).toMatchObject({state:'known'});
  const row=await currentRow();
  await db.pg.query(`INSERT INTO revenue_evidence_private.observations(payment_id,environment,local_fingerprint,source_updated_at,source_digest,
    capture_started_at,status,adjustments_complete,original_earnings_usd_cents,adjusted_earnings_usd_cents)
    VALUES($1,'production',$2,$3,$4,clock_timestamp()-interval '2 minutes','known',true,1110,1110)`,[paymentId,row.local_fingerprint,row.source_updated_at,row.source_digest]);
  expect(await rehearseEarnedBacking(db.sql,op)).toEqual({state:'refused',reason:'UNKNOWN_BACKING'});
  await db.pg.query("UPDATE credit_lots SET source_class='promotional' WHERE id=$1",[f.lotId]);
  expect(await rehearseEarnedBacking(db.sql,op)).toEqual({state:'refused',reason:'NOT_PAID_RESERVATION'});
  expect(await f.snapshot()).toEqual({reserved:'0',holds:'0'});
});
test('no synthetic policy means no reservation, even with complete current revenue',async()=>{
  const f=await backingFixture({policy:false});
  expect(await rehearseEarnedBacking(db.sql,await f.op('no-policy'))).toEqual({state:'refused',reason:'MISSING_POLICY'});
});

test('old finished operation with no accounting hold blocks new test exposure, including released requests',async()=>{
  const f=await backingFixture();
  const old=await f.op('unaccounted');
  await db.pg.query("UPDATE ai_operations SET state='released' WHERE operation_id=$1",[old.operationId]);
  expect(await rehearseEarnedBacking(db.sql,await f.op('new'))).toEqual({state:'refused',reason:'UNACCOUNTED_HISTORY'});
  expect(await f.snapshot()).toEqual({reserved:'0',holds:'0'});
});
test('counter and hold are atomic; insertion failure rolls back increment; private tables are unavailable to client roles',async()=>{
  const f=await backingFixture(),op=await f.op('atomic');
  const failing={unsafe:db.sql.unsafe,begin:<T>(fn:(tx:import('../../api/ai/credits').CreditsSql)=>Promise<T>)=>db.sql.begin(tx=>fn({
    unsafe:async(q,p)=>{if(q.includes('INSERT INTO revenue_evidence_private.exposure_rehearsal_holds'))throw new Error('synthetic insert failure');return tx.unsafe(q,p);}
  }))};
  expect(await rehearseEarnedBacking(failing,op)).toEqual({state:'refused',reason:'DATABASE_UNAVAILABLE'});
  expect(await f.snapshot()).toEqual({reserved:'0',holds:'0'});
  expect(await rehearseEarnedBacking(db.sql,op)).toEqual({state:'recorded'});
  expect(await f.snapshot()).toEqual({reserved:'300000000',holds:'300000000'});
  await expect(db.pg.query('DELETE FROM revenue_evidence_private.exposure_rehearsal_holds WHERE operation_id=$1',[op.operationId])).rejects.toThrow(/append-only/);
  for(const role of ['anon','authenticated','service_role']){
    await db.pg.exec('SET ROLE '+role);
    try{await expect(db.pg.query('SELECT * FROM revenue_evidence_private.exposure_rehearsal_budgets')).rejects.toThrow(/permission denied/);}
    finally{await db.pg.exec('RESET ROLE');}
  }
});

test('legacy direct debit and inconsistent rehearsal counter never assume a zero historical provider cost',async()=>{
  const f=await backingFixture(),op=await f.op('legacy');
  await applyCreditTransaction(db.sql,{userId:f.userId,delta:-1,kind:'ai_usage',reference:'legacy:'+paymentId});
  expect(await rehearseEarnedBacking(db.sql,op)).toEqual({state:'refused',reason:'UNACCOUNTED_HISTORY'});
  // A fresh synthetically consistent lot but corrupt counter must also refuse.
  await db.pg.query('UPDATE credit_lots SET credits_consumed=0 WHERE id=$1',[f.lotId]);
  await db.pg.query('UPDATE revenue_evidence_private.exposure_rehearsal_budgets SET reserved_nano_usd=1 WHERE payment_id=$1',[paymentId]);
  expect(await rehearseEarnedBacking(db.sql,op)).toEqual({state:'refused',reason:'UNKNOWN_BACKING'});
});
