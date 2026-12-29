/** Actual #265 wire ticket and provider DB, #348 ledger, #344 exact quote.
 * PGlite, fake count/generation only. No network/hosted DB or real cash. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createBillingDb,ALL_BILLING} from '../../tests/api/helpers/billing_db';
import {prepareFutureEarnedFixture} from './future_tier_earned_fixture';
import {createSyntheticFutureWire,type SyntheticWireDeps} from '../../api/billing/future_tier_wire_draft';
import {reserveCredits,type BillingSql,type CreditsSql} from '../../api/ai/credits';
import {settleBoundQuoteDraft} from '../../api/billing/tier_quote_atomic_adapter_draft';
const [earned,wire]=process.argv.slice(2);
assert.ok(earned&&wire,'local exact pinned #270 and #265 directories only');
const pinned={
 'scripts/migrations/billing/006_provider_budget_draft.sql':'c756f8d843e17577ecb537d280445e7d1779fb51',
 'api/ai/agent/openai_wire_deps.ts':'0129e7177844e5eaa885d9ae774b4e57f0302688',
 'api/ai/agent/response_budget.ts':'368d10cebf29d45e98e8b468903921b6d644d3d7',
};
for(const [f,sha] of Object.entries(pinned)){
 const b=fs.readFileSync(path.resolve(wire,f));
 assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),sha,f);
}
const {createOpenAIResponsesWireDeps}=require(path.resolve(wire,'api/ai/agent/openai_wire_deps.ts'));
const {tokenCountPayload}=require(path.resolve(wire,'api/ai/agent/response_budget.ts'));
const rate='sol-standard-2026-12-27-cushion-v1',url='https://api.openai.com/v1/responses';
const payload=(text='Synthetic query',output=2048)=>({model:'gpt-6-sol',input:text,instructions:'Synthetic system',service_tier:'default',max_output_tokens:output});
async function main(){
 const db=await createBillingDb(ALL_BILLING);
 try{
  const {fixture,cash,quote,run,readCurrentRevenue}=await prepareFutureEarnedFixture(db,earned);
  await db.pg.exec(fs.readFileSync(path.resolve(wire,'scripts/migrations/billing/006_provider_budget_draft.sql'),'utf8'));
  const sql=fs.readFileSync('scripts/rehearsals/future_tier_wire_draft.sql','utf8');await db.pg.exec(sql);await db.pg.exec(sql);
  await db.pg.query(`INSERT INTO public.provider_budget_policy(singleton,enabled,payment_environment,operation_limit_nano_usd,
    account_exposure_limit_nano_usd,global_exposure_limit_nano_usd,global_total_limit_nano_usd)
    VALUES(true,true,'production',300000000,5000000000,10000000000,10000000000)`);
  async function funded(mode:'semester_plan'|'course_advice'='semester_plan'){
   const f=await fixture();await cash(f);const q=await quote(f,mode);
   assert.equal((await run(q)).state,'recorded_accounting_only');
   return {...q,runId:randomUUID(),attemptId:randomUUID()};
  }
  type Id=Awaited<ReturnType<typeof funded>>;
  const results:unknown[]=[];let sends=0;
  function session(id:Id,overrides:Partial<SyntheticWireDeps>={},tokens=80000){
   return createSyntheticFutureWire({sql:db.sql,id,readRevenue:readCurrentRevenue,originalFactory:createOpenAIResponsesWireDeps,
    countProjection:tokenCountPayload,rateVersion:rate,syntheticCount:()=>tokens,onClaim:r=>results.push(r),
    syntheticGenerate:async b=>{sends++;return {model:'gpt-6-sol',service_tier:'default',status:'completed',
      usage:{input_tokens:tokens,output_tokens:b.max_output_tokens,input_tokens_details:{cached_tokens:0}}};},...overrides});
  }
  async function send(s:ReturnType<typeof session>,body:ReturnType<typeof payload>,countBody=body){
   await s.count(tokenCountPayload(countBody));
   return s.send(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  }
  const f=await funded();const first=payload(),s=session(f);
  assert.equal((await send(s,first)).status,200);assert.equal(sends,1);
  const recorded=await db.one<any>('SELECT wire_digest,count_digest,counted_input,output_limit,held_nano_usd::text AS held FROM revenue_evidence_private.future_wire_claims WHERE attempt_id=$1',[f.attemptId]);
  const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
  assert.deepEqual(recorded,{wire_digest:digest(first),count_digest:digest(tokenCountPayload(first)),counted_input:80000,output_limit:2048,held:'242528000'});
  await assert.rejects(()=>s.send(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(first)}));
  await assert.rejects(()=>send(session(f),first));assert.equal(sends,1);
  await assert.rejects(()=>send(session({...f,attemptId:randomUUID()}),first));assert.equal(sends,1);
  console.log('PASS exact original #265 serialized wire and full count proof; replay/duplicate-body durable deny');
  const second={...f,attemptId:randomUUID()};
  assert.equal((await send(session(second),payload('Tool continuation'))).status,200);assert.equal(sends,2);
  const total=await db.one<any>('SELECT sum(settled_nano_usd)::text AS total FROM public.provider_reply_attempts WHERE operation_id=$1',[f.operationId]);
  assert.equal(total.total,'485056000'); // exceeds old 300m whole-operation ceiling, below exact two-unit 500m quote
  await assert.rejects(()=>send(session({...f,attemptId:randomUUID()}, {},10000),payload('Next tool')));
  assert.equal(sends,2);
  console.log('PASS two physical sends ≤300m each; multi-unit cumulative quote cap denies third');
  const bad=await funded();
  await assert.rejects(()=>send(session(bad),payload('changed'),payload('counted')));
  await assert.rejects(()=>send(session(bad,{rateVersion:'unverified'}),payload()));
  await assert.rejects(()=>send(session(bad),{...payload(),model:'unknown'}));
  await assert.rejects(()=>send(session(bad,{syntheticCount:()=>null}),payload()));
  await assert.rejects(()=>send(session(bad,{},272000),payload())); // physical cap
  await assert.rejects(()=>send(session({...bad,selection:{...bad.selection,requestedMode:'degree_plan'}}),payload()));
  assert.equal(sends,2);
  assert.equal((await db.rows('SELECT 1 FROM public.provider_reply_attempts WHERE operation_id=$1',[bad.operationId])).length,0);
  console.log('PASS changed count body, unknown model/rate/count, physical cap and wrong mode never send');
  const revoked=await funded();
  await db.pg.query('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[revoked.quote.paymentId]);
  await assert.rejects(()=>send(session(revoked),payload()));
  const refunded=await funded();
  await db.pg.query('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[refunded.quote.paymentId]);
  await assert.rejects(()=>send(session(refunded),payload()));
  assert.equal(sends,2);
  console.log('PASS current refund/invalidation denies physical wire after prior accounting reserve');
  const noUsage=await funded();
  await assert.rejects(()=>send(session(noUsage,{syntheticGenerate:async()=>{sends++;return {model:'gpt-6-sol',service_tier:'default',status:'completed'};}}),payload()));
  assert.equal(sends,3);
  assert.equal((await db.one<any>('SELECT state FROM public.provider_reply_attempts WHERE attempt_id=$1',[noUsage.attemptId])).state,'uncertain');
  await assert.rejects(()=>send(session({...noUsage,attemptId:randomUUID()}),payload('retry')));
  assert.equal(sends,3);
  const lost=await funded();const badAck:BillingSql={unsafe:db.sql.unsafe,async begin<T>(fn:(t:CreditsSql)=>Promise<T>):Promise<T>{await db.sql.begin(fn);throw Error('lost ack');}};
  await assert.rejects(()=>send(session(lost,{sql:badAck}),payload()));
  assert.equal(sends,3);
  assert.equal((await db.one<any>('SELECT state FROM public.provider_reply_attempts WHERE attempt_id=$1',[lost.attemptId])).state,'held');
  await assert.rejects(()=>send(session({...lost,attemptId:randomUUID()}),payload('retry')));
  assert.equal(sends,3);
  console.log('PASS missing usage and post-commit acknowledgment uncertainty retain full hold, no retry');
  const basic=await funded('course_advice');
  const direct=await db.one<any>('SELECT public.open_provider_reply_run($1,$2,$3) AS status',[basic.quote.ownerId,basic.operationId,randomUUID()]);
  assert.notEqual(direct.status,'opened');
  const old=await fixture(true),oldOp=randomUUID(),oldRun=randomUUID();
  assert.equal((await reserveCredits(db.sql,{userId:old.user,operationId:oldOp,credits:1,endpoint:'conversation',model:'gpt-6-sol',provider:'openai'})).status,'applied');
  assert.equal((await db.one<any>('SELECT public.open_provider_reply_run($1,$2,$3) AS status',[old.user,oldOp,oldRun])).status,'opened');
  assert.equal((await db.one<any>('SELECT status FROM public.reserve_provider_reply_attempt($1,$2,$3,$4,100,512)',[old.user,oldOp,oldRun,randomUUID()])).status,'held');
  console.log('PASS original legacy v2 one-credit run/hold unchanged; future Basic direct old authorization denied');
  const concurrent=await funded();let ready!:()=>void,resume!:()=>void;
  const entered=new Promise<void>(r=>ready=r),release=new Promise<void>(r=>resume=r);
  const firstPending=send(session(concurrent,{syntheticGenerate:async b=>{
    sends++;ready();await release;
    return {model:'gpt-6-sol',service_tier:'default',status:'completed',usage:{input_tokens:80000,output_tokens:b.max_output_tokens,input_tokens_details:{cached_tokens:0}}};
  }}),payload('concurrent first'));
  await entered;
  try{await assert.rejects(()=>send(session({...concurrent,attemptId:randomUUID()}),payload('concurrent second')));}
  finally{resume();}
  assert.equal((await firstPending).status,200);assert.equal(sends,4);
  await db.pg.query("UPDATE provider_reply_budgets SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE operation_id=$1",[concurrent.operationId]);
  await assert.rejects(()=>send(session({...concurrent,attemptId:randomUUID()}),payload('expired lease')));
  assert.equal(sends,4);
  const delivered=await funded();
  assert.equal((await send(session(delivered),payload('before delivery'))).status,200);assert.equal(sends,5);
  assert.equal(await settleBoundQuoteDraft(db.sql,delivered.quote,delivered.selection,delivered.operationId,true),'delivered');
  await assert.rejects(()=>send(session({...delivered,attemptId:randomUUID()}),payload('after first-text delivery')));
  assert.equal(sends,5);
  console.log('PASS competing pending send, expired run lease and first-text finalized continuation deny');
  const global=await funded();
  await db.pg.query('UPDATE provider_budget_policy SET global_total_limit_nano_usd=1 WHERE singleton');
  await assert.rejects(()=>send(session(global),payload()));
  assert.equal(sends,5);
  console.log('PASS actual shared global provider cap blocks future send');
  console.log('8/8 actual synthetic original-wire/ledger scenarios passed');
 }finally{await db.pg.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
