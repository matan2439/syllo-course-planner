/** Run ONLY with exact pinned #270 checkout (or exact hashed files).
 * Uses disposable in-memory Postgres, genuine #270 revenue ingestion/evaluator
 * on fake Paddle response, and #344 and #270 ledgers. No network/hosted DB. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createBillingDb,ALL_BILLING} from '../../tests/api/helpers/billing_db';
import {applyCreditTransaction,reserveCredits,lotSummary,type BillingSql,type CreditsSql} from '../../api/ai/credits';
import {createDraftQuote,DRAFT_ACTIONS,DRAFT_TIERS,DRAFT_TIER_POLICY,type Action,type DraftGrant,type ServerSelection} from '../../api/billing/tier_quote_draft';
import {reserveBoundQuoteDraft,settleBoundQuoteDraft} from '../../api/billing/tier_quote_atomic_adapter_draft';
import {reserveFutureEarnedDraft} from '../../api/billing/future_tier_earned_draft';

import {prepareFutureEarnedFixture} from './future_tier_earned_fixture';
const deps=process.argv[2];
if(!deps)throw Error('Supply isolated exact #270 checkout');
async function main(){
 const db=await createBillingDb(ALL_BILLING);
 try{
 const {fixture,cash,quote,run,opCount,held,digest,rehearseEarnedBacking,provider,model,tier,readCurrentRevenue}=await prepareFutureEarnedFixture(db,deps);
 const a=await fixture(),q=await quote(a);
 assert.deepEqual(await run(q),{state:'refused',reason:'UNKNOWN_SETTLED_CASH'});
 assert.equal(await opCount(a),0);assert.equal(await held(a),'0');
 assert.equal((await lotSummary(db.sql,a.user))[0].reserved,0);
 console.log('PASS real #270 known earned but unknown cash rolls back exact #344 reservation');

 const transfer=await cash(a);
 assert.deepEqual(await run(q),{state:'recorded_accounting_only'});
 assert.equal(await held(a),'500000000');
 assert.equal((await lotSummary(db.sql,a.user))[0].reserved,2);
 const x=await db.one<any>('SELECT quote_id,cap::text,burn,lot_id::text,payment_id::text FROM revenue_evidence_private.future_earned_bindings WHERE operation_id=$1',[q.operationId]);
 assert.deepEqual(x,{quote_id:q.quote.id,cap:'500000000',burn:2,lot_id:a.grant.lotId,payment_id:a.grant.paymentId});
 assert.equal((await run(q)).state,'refused');
 assert.equal((await run({...q,operationId:randomUUID()})).state,'refused');
 assert.equal(await held(a),'500000000');
 console.log('PASS exact multi-credit binding and replay denial with original #270 exposure tables');

 const competing=await quote(a);
 assert.deepEqual(await run(competing),{state:'refused',reason:'EXPOSURE_EXHAUSTED'});
 assert.equal(await opCount(a),1);
 assert.equal(await settleBoundQuoteDraft(db.sql,q.quote,q.selection,q.operationId,false),'released');
 assert.equal((await lotSummary(db.sql,a.user))[0].reserved,0);
 assert.equal(await held(a),'500000000');
 assert.equal((await run(competing)).state,'refused');
 console.log('PASS finite settlement coverage, no free retry or re-release of exposure after failed delivery');

 const b=await fixture();
 await assert.rejects(()=>cash(b,'1250000000',transfer),/unique|duplicate/i);
 assert.equal((await run(await quote(b))).state,'refused');
 await cash(b,'1250000000');
 const forged=await quote(b);
 assert.deepEqual(await run({...forged,quote:{...forged.quote,lotId:a.grant.lotId}}),{state:'refused',reason:'BINDING_MISMATCH'});
 assert.equal(await opCount(b),0);
 await db.pg.query('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[b.grant.paymentId]);
 assert.equal((await run(forged)).state,'refused');assert.equal(await opCount(b),0);assert.equal(await held(b),'0');
 console.log('PASS duplicate transfer, wrong lot and invalidated settled evidence deny');

 const c=await fixture();await cash(c,'3000000000',digest(randomUUID()),true);
 assert.deepEqual(await run(await quote(c)),{state:'refused',reason:'UNKNOWN_SETTLED_CASH'});
 assert.equal(await opCount(c),0);
 const d=await fixture();await cash(d,'3000000000');
 await db.pg.query("UPDATE payments SET refunded_amount=100 WHERE id=$1",[d.grant.paymentId]);
 assert.equal((await run(await quote(d))).state,'refused');assert.equal(await opCount(d),0);
 console.log('PASS stale cash evidence and payment refund deny');

 const old=await fixture(true);
 const oldOp=randomUUID();
 assert.equal((await reserveCredits(db.sql,{userId:old.user,operationId:oldOp,credits:1,endpoint:'conversation'})).status,'applied');
 assert.deepEqual(await rehearseEarnedBacking(db.sql,{userId:old.user,operationId:oldOp,worstCaseNanoUsd:'250000000'}),{state:'recorded'});
 assert.equal(await held(old),'250000000');
 const future=await fixture(),basic=await quote(future,'course_advice');
 // Direct legacy #270 attempt (one-credit future mode) cannot create a
 // separate payout-only hold. Legitimate legacy v2 remains unaffected.
 assert.equal(await reserveBoundQuoteDraft(db.sql,basic.quote,basic.selection,basic.operationId,provider,model,tier),'reserved_accounting_only');
 assert.equal((await rehearseEarnedBacking(db.sql,{userId:future.user,operationId:basic.operationId,worstCaseNanoUsd:'250000000'})).state,'refused');
 assert.equal(await held(future),'0');
 console.log('PASS original #270 v2 one-unit preserved, future one-unit payout-only direct path blocked');

 const race=await fixture();await cash(race);
 const qs=await Promise.all([quote(race),quote(race)]);
 const result=await Promise.all(qs.map(q=>run(q)));
 assert.equal(result.filter(r=>r.state==='recorded_accounting_only').length,1);
 assert.equal(await held(race),'500000000');assert.equal(await opCount(race),1);
 console.log('PASS competing operations serialize within PGlite single connection; independent PG sessions still required');
 const failure=await fixture();await cash(failure);const failureQuote=await quote(failure);
 const failSql:BillingSql={unsafe:db.sql.unsafe,begin:fn=>db.sql.begin(tx=>fn({
  unsafe:async (sql,params)=>{
   const rows=await tx.unsafe(sql,params);
   if(sql.startsWith('INSERT INTO revenue_evidence_private.exposure_rehearsal_holds'))throw Error('forced post-insert rollback');
   return rows;
  },
 }))};
 assert.deepEqual(await reserveFutureEarnedDraft(failSql,failureQuote,readCurrentRevenue),{state:'refused',reason:'DATABASE_OR_ACK_UNCERTAIN'});
 assert.equal(await opCount(failure),0);assert.equal(await held(failure),'0');
 assert.equal((await lotSummary(db.sql,failure.user))[0].reserved,0);
 assert.equal((await db.rows('SELECT operation_id FROM revenue_evidence_private.future_earned_bindings WHERE operation_id=$1',[failureQuote.operationId])).length,0);
 const uncertain=await fixture();await cash(uncertain);const uncertainQuote=await quote(uncertain);
 const lostAck:BillingSql={unsafe:db.sql.unsafe,async begin<T>(fn:(tx:CreditsSql)=>Promise<T>):Promise<T>{
  await db.sql.begin(fn);throw Error('lost commit acknowledgment');
 }};
 assert.deepEqual(await reserveFutureEarnedDraft(lostAck,uncertainQuote,readCurrentRevenue),{state:'refused',reason:'DATABASE_OR_ACK_UNCERTAIN'});
 assert.equal(await opCount(uncertain),1);assert.equal(await held(uncertain),'500000000');
 assert.equal((await lotSummary(db.sql,uncertain.user))[0].reserved,2);
 console.log('PASS forced insertion rollback and committed-but-unacknowledged exposure retained (requires reconciliation)');
 console.log('8/8 actual ledger integration scenarios passed; no provider dispatch or real cash evidence');
 }finally{await db.pg.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
