/** Integration counterexample using only the existing production SQL in isolated PGlite. */
import { applyCreditTransaction, reserveCredits, releaseCredits, finalizeCredits, getCreditBalance, lotSummary } from '../../api/ai/credits';
import { createBillingDb, ALL_BILLING, type BillingDb } from './helpers/billing_db';
import { createDraftQuote, DRAFT_TIER_POLICY, type DraftGrant } from '../../api/billing/tier_quote_draft';

let db: BillingDb;
beforeAll(async () => { db = await createBillingDb(ALL_BILLING); }, 60_000);
afterAll(async () => { await db?.pg.close(); });

test('legacy reservation can split the quoted amount across the WRONG lots; do not mount draft over it', async () => {
  const user = await db.newUser();
  // Existing ledger rights remain ordinary purchased credits. The hypothetical
  // projection below is synthetic future grant evidence, NOT extracted rights.
  await applyCreditTransaction(db.sql, {userId:user,delta:1,kind:'purchase',reference:'legacy-small'});
  // Distinct creation order for the old FIFO allocation, not a customer action.
  await db.pg.query("UPDATE credit_lots SET created_at = '2020-01-01' WHERE user_id=$1",[user]);
  await applyCreditTransaction(db.sql, {userId:user,delta:4,kind:'purchase',reference:'legacy-larger'});
  const lots = await lotSummary(db.sql,user);
  expect(lots.map(l=>l.granted)).toEqual([1,4]);
  const grant: DraftGrant = {
    lotId:lots[1].lotId,paymentId:'synthetic-future-payment',ownerId:user,linkedPaymentOwnerId:user,
    linkedPaymentLotId:lots[1].lotId,rightsVersion:DRAFT_TIER_POLICY,packageId:'credits_medium',
    tier:'semester',sourceClass:'purchased',environment:'production',paidAndEligible:true,availableCredits:4,
  };
  const selection={verifiedOwnerId:user,endpoint:'conversation',requestedMode:'semester_plan',requestDigest:'a'.repeat(64)};
  const quote = createDraftQuote(selection,[grant],'q',1);
  expect(quote).toMatchObject({ok:true,value:{lotId:lots[1].lotId,credits:2}});
  const reserve = await reserveCredits(db.sql,{userId:user,operationId:'draft-boundary',credits:2,endpoint:'conversation'});
  expect(reserve.status).toBe('applied');
  const allocation=await db.rows<any>('SELECT lot_id,amount FROM ai_operation_lots WHERE operation_id=$1 ORDER BY lot_id',['draft-boundary']);
  expect(allocation).toHaveLength(2);
  expect(allocation.map(x=>Number(x.amount))).toEqual([1,1]);
  expect(new Set(allocation.map(x=>String(x.lot_id)))).toEqual(new Set(lots.map(x=>x.lotId)));
  // Old replay checks owner, not quote/mode/amount/lot binding; do not turn
  // 'replayed' into a permission or new provider attempt.
  const replay=await reserveCredits(db.sql,{userId:user,operationId:'draft-boundary',credits:4,endpoint:'course-planner'});
  expect(replay.status).toBe('replayed');
  expect((await db.rows<any>('SELECT credits,endpoint FROM ai_operations WHERE operation_id=$1',['draft-boundary']))[0])
    .toMatchObject({credits:2,endpoint:'conversation'});
  await releaseCredits(db.sql,'draft-boundary');
  await releaseCredits(db.sql,'draft-boundary');
  expect(await finalizeCredits(db.sql,'draft-boundary')).toMatchObject({status:'released'});
  expect(await getCreditBalance(db.sql,user)).toBe(5);
  expect((await lotSummary(db.sql,user)).map(l=>[l.granted,l.unused,l.reserved,l.consumed])).toEqual([[1,1,0,0],[4,4,0,0]]);
});
