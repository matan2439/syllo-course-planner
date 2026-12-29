/** Shared exact pinned #270 synthetic fixtures for PGlite and private PostgreSQL.
 * No real settlement evidence, network or hosted database. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {applyCreditTransaction,type BillingSql,type CreditsSql} from '../../api/ai/credits';
import {createDraftQuote,DRAFT_ACTIONS,DRAFT_TIERS,DRAFT_TIER_POLICY,type Action,type DraftGrant,type ServerSelection} from '../../api/billing/tier_quote_draft';
import {reserveFutureEarnedDraft} from '../../api/billing/future_tier_earned_draft';

export interface EarnedFixtureDb {
 sql: BillingSql;
 pg: {exec(q:string):Promise<unknown>;query(q:string,p?:unknown[]):Promise<unknown>};
 newUser():Promise<string>;
 one<T>(q:string,p?:unknown[]):Promise<T>;
 rows<T=Record<string,unknown>>(q:string,p?:unknown[]):Promise<T[]>;
}
export async function prepareFutureEarnedFixture(db:EarnedFixtureDb,deps:string){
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
 async function cash(f:Awaited<ReturnType<typeof fixture>>,net='1250000000',transfer=digest(randomUUID()),stale=false,target:CreditsSql=db.sql){
  // Only synthetic fixture inserts. No bank/Paddle receipt ingestion exists.
  await target.unsafe(`INSERT INTO revenue_evidence_private.future_cash_receipts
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
 const run=(q:Awaited<ReturnType<typeof quote>>,sql:BillingSql=db.sql)=>reserveFutureEarnedDraft(sql,q,readCurrentRevenue);
 const opCount=async(f:Awaited<ReturnType<typeof fixture>>)=>
  (await db.rows('SELECT operation_id FROM ai_operations WHERE user_id=$1',[f.user])).length;
 const held=async(f:Awaited<ReturnType<typeof fixture>>)=>
  (await db.one<any>('SELECT reserved_nano_usd::text AS held FROM revenue_evidence_private.exposure_rehearsal_budgets WHERE payment_id=$1',[f.grant.paymentId])).held;
 return {fixture,cash,quote,run,opCount,held,digest,rehearseEarnedBacking,provider,model,tier,readCurrentRevenue};
}
