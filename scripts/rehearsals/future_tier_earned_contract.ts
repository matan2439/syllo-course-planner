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

const deps=process.argv[2];
if(!deps)throw Error('Supply isolated exact #270 checkout ed06ae8; no remote requests by this script');
const pinned:Record<string,string>={
 'scripts/migrations/revenue_evidence/001_draft.sql':'feec25a095a78ff447415a70e0521ccc12463be6',
 'scripts/migrations/revenue_evidence/002_exposure_rehearsal_draft.sql':'74a250e654e1750c96a73d3faa526e61e668832a',
 'api/billing/earned_backing_rehearsal.ts':'955032369ebe83ed03d315c9db197e9fa4dd5e19',
 'api/billing/durable_revenue_evidence.ts':'61b98849d1a2141bd948fe21f2286b1311b46833',
 'api/billing/adjustment_history.ts':'a0ea601fd2808505ea3ece285e14d944928d11e7',
 'api/billing/revenue_snapshot.ts':'fa318dacbb1d815917bd796fa55c4419635e623c',
 'api/billing/stable_revenue_read.ts':'f6e7f8c8dea6206b222d801b8397a40259b4e763',
};
const root=path.resolve(deps);
for(const [file,hash] of Object.entries(pinned)){
 const bytes=fs.readFileSync(path.join(root,file));
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),hash,file);
}
// Dynamic loading of the exact existing module, not a replacement/mocked reader.
const {DurableRevenueEvidenceStore,readCurrentRevenue}=require(path.join(root,'api/billing/durable_revenue_evidence.ts'));
const {collectAdjustmentHistory}=require(path.join(root,'api/billing/adjustment_history.ts'));
const {rehearseEarnedBacking}=require(path.join(root,'api/billing/earned_backing_rehearsal.ts'));

async function main(){
 const db=await createBillingDb(ALL_BILLING);
 try{
 await db.pg.exec('CREATE ROLE service_role NOLOGIN BYPASSRLS');
 for(const p of ['scripts/migrations/revenue_evidence/001_draft.sql','scripts/migrations/revenue_evidence/002_exposure_rehearsal_draft.sql'])
   await db.pg.exec(fs.readFileSync(path.join(root,p),'utf8'));
 await db.pg.exec(fs.readFileSync(path.resolve('scripts/rehearsals/tier_quote_atomic_draft.sql'),'utf8'));
 const extension=fs.readFileSync(path.resolve('scripts/rehearsals/future_tier_earned_draft.sql'),'utf8');
 await db.pg.exec(extension);await db.pg.exec(extension);
 const v=DRAFT_TIER_POLICY,provider='openai',model='gpt-6-sol',tier='default';
 await db.pg.query('INSERT INTO tier_quote_rehearsal.policies(version,enabled,provider,model,service_tier,cap_per_credit,max_quote_age) VALUES($1,true,$2,$3,$4,250000000,300)',[v,provider,model,tier]);
 for(const t of Object.values(DRAFT_TIERS))await db.pg.query('INSERT INTO tier_quote_rehearsal.packages VALUES($1,$2,3,$3,$4)',[v,t.packageId,t.rank,t.balance]);
 for(const [mode,a] of Object.entries(DRAFT_ACTIONS))await db.pg.query('INSERT INTO tier_quote_rehearsal.actions VALUES($1,$2,$3,$4,$5)',[v,mode,a.endpoint,DRAFT_TIERS[a.tier].rank,a.credits]);
 const store=new DurableRevenueEvidenceStore(db.sql);
 const cfg={environment:'production',apiBase:'https://api.paddle.com',apiKey:'pdl_live_synthetic_only'};
 let idx=0;
 async function fixture(legacy=false){
  const user=await db.newUser(),t=DRAFT_TIERS.semester,txn='txn_'+String(++idx).padStart(26,'0'),price='pri_'+'2'.padStart(26,'0');
  const tr=await applyCreditTransaction(db.sql,{userId:user,kind:'purchase',delta:t.balance,reference:randomUUID()});
  const lot=await db.one<any>('SELECT id::text AS id FROM credit_lots WHERE grant_transaction_id=$1',[tr.transactionId]);
  const pay=await db.one<any>(`INSERT INTO payments(environment,user_id,package_id,package_version,credits_purchased,paddle_price_id,
   paddle_transaction_id,currency,amount_total,checkout_state,lot_id,terms) VALUES('production',$1,$2,$3,$4,$5,$6,'ILS',4500,'completed',$7,'{}') RETURNING id::text`,
   [user,t.packageId,legacy?2:3,t.balance,price,txn,lot.id]);
  await db.pg.query('UPDATE credit_lots SET payment_id=$1 WHERE id=$2',[pay.id,lot.id]);
  if(!legacy)await db.pg.query('INSERT INTO tier_quote_rehearsal.grants VALUES($1,$2,$3,$4,$5,3)',[lot.id,pay.id,user,v,t.packageId]);
  const grant:DraftGrant={lotId:lot.id,paymentId:pay.id,ownerId:user,linkedPaymentOwnerId:user,linkedPaymentLotId:lot.id,
    rightsVersion:v,packageId:t.packageId,tier:'semester',sourceClass:'purchased',environment:'production',paidAndEligible:true,availableCredits:t.balance};
  // Genuine #270 proof construction from a fake complete adjustment response.
  const ctx=await store.loadPayment(pay.id);assert.ok(ctx);
  const history=await collectAdjustmentHistory(cfg,txn,async()=>new Response(JSON.stringify({data:[],meta:{
    pagination:{per_page:50,next:cfg.apiBase+'/adjustments',has_more:false,estimated_total:0}}}),{status:200}));
  const transaction={id:txn,status:'completed',currency_code:'ILS',updated_at:new Date(Date.now()-10000).toISOString(),
   custom_data:{syllo_payment_id:pay.id},items:[{price:{id:price},quantity:1}],details:{
   totals:{currency_code:'ILS',subtotal:'5000',discount:'1000',tax:'500',total:'4500',grand_total:'4500',grand_total_tax:'500',credit:'0',credit_to_balance:'0',balance:'0'},
   payout_totals:{currency_code:'USD',subtotal:'1500',discount:'300',tax:'150',total:'1350',grand_total:'1350',grand_total_tax:'150',credit:'0',credit_to_balance:'0',balance:'0',fee:'90',earnings:'1110'},
   adjusted_totals:null,adjusted_payout_totals:null}};
  assert.equal((await store.ingest(ctx,transaction,history)).state,'known');
  await db.pg.query('INSERT INTO revenue_evidence_private.exposure_rehearsal_budgets(payment_id,max_total_nano_usd,max_operation_nano_usd,minimum_remainder_nano_usd) VALUES($1,1000000000,750000000,500000000)',[pay.id]);
  return {user,grant};
 }
 const digest=(x:string)=>createHash('sha256').update(x).digest('hex');
 async function cash(f:Awaited<ReturnType<typeof fixture>>,net='1250000000',transfer=digest(randomUUID()),stale=false){
  // Only synthetic fixture inserts. No bank/Paddle receipt ingestion exists.
  await db.pg.query(`INSERT INTO revenue_evidence_private.future_cash_receipts
    (payment_id,transfer_digest,payout_digest,evidence_digest,local_fingerprint,source_digest,settled_at,reconciled_at,settled_net_nano_usd)
    SELECT payment_id,$2,$3,$4,local_fingerprint,source_digest,clock_timestamp()-interval '2 minutes',
      clock_timestamp()-make_interval(secs=>$6),$5::bigint
    FROM revenue_evidence_private.observations WHERE payment_id=$1 ORDER BY id DESC LIMIT 1`,
    [f.grant.paymentId,transfer,digest(randomUUID()),digest(randomUUID()),net,stale?90:0]);
  return transfer;
 }
 async function quote(f:Awaited<ReturnType<typeof fixture>>,mode:Action='semester_plan'){
  const selection:ServerSelection={verifiedOwnerId:f.user,endpoint:DRAFT_ACTIONS[mode].endpoint,requestedMode:mode,requestDigest:digest('synthetic-request')};
  const made=createDraftQuote(selection,[f.grant],randomUUID(),Date.now());assert.ok(made.ok);
  const q=made.value;
  await db.pg.query(`INSERT INTO tier_quote_rehearsal.quotes(quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,digest,
    provider,model,service_tier,burn,cap,issued_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp()-interval '1 second',clock_timestamp()+interval '240 seconds')`,
    [q.id,q.ownerId,q.lotId,q.paymentId,q.policy,q.mode,q.endpoint,q.requestDigest,provider,model,tier,q.credits,q.maxProviderNanoUsd]);
  return {quote:q,selection,operationId:randomUUID()};
 }
 const run=(q:Awaited<ReturnType<typeof quote>>)=>reserveFutureEarnedDraft(db.sql,q,readCurrentRevenue);
 const opCount=async(f:Awaited<ReturnType<typeof fixture>>)=>
  (await db.rows('SELECT operation_id FROM ai_operations WHERE user_id=$1',[f.user])).length;
 const held=async(f:Awaited<ReturnType<typeof fixture>>)=>
  (await db.one<any>('SELECT reserved_nano_usd::text AS held FROM revenue_evidence_private.exposure_rehearsal_budgets WHERE payment_id=$1',[f.grant.paymentId])).held;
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
 const result=await Promise.all(qs.map(run));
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
