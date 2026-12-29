/** Exact-main controller recovery integration and #354 private ledgers.
 * No real auth session, provider call, live database or customer result. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createBillingDb,ALL_BILLING} from '../../tests/api/helpers/billing_db';
import {createConversationHandler} from '../../api/ai/conversation';
import {createCoursePlannerHandler,coursePlannerRequestSchema} from '../../api/ai/course-planner';
import {conversationRequestSchema} from '../../shared/planner/conversation-wire';
import {lotSummary,type BillingSql,type CreditsSql} from '../../api/ai/credits';
import {registerFutureResultDraft,prepareFutureResultDraft,PostgresTerminalResultDraftReader,resultDigest,
 type TerminalResult,type LookupInput,type ResultAccess} from '../../api/ai/durable_terminal_result_draft';
const earned=path.resolve(process.argv[2]),wire=path.resolve(process.argv[3]),future=path.resolve(process.argv[4]);
const cwd=process.cwd();
const pin=(root:string,files:Record<string,string>)=>{
 for(const [file,sha] of Object.entries(files)){const b=fs.readFileSync(path.join(root,file));
  assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),sha,file);
 }
};
pin(wire,{'scripts/migrations/billing/006_provider_budget_draft.sql':'c756f8d843e17577ecb537d280445e7d1779fb51',
 'api/ai/agent/openai_wire_deps.ts':'0129e7177844e5eaa885d9ae774b4e57f0302688','api/ai/agent/response_budget.ts':'368d10cebf29d45e98e8b468903921b6d644d3d7'});
pin(future,{'scripts/rehearsals/future_tier_active_draft.sql':'c7de1edbf629283b68797a178f8b27c2eb115528'});
const {prepareFutureEarnedFixture}=require(path.join(future,'scripts/rehearsals/future_tier_earned_fixture.ts'));
const {reserveFutureEarnedDraft}=require(path.join(future,'api/billing/future_tier_earned_draft.ts'));
const {advanceFutureActiveDraft}=require(path.join(future,'api/billing/future_tier_active_draft.ts'));
const {createSyntheticFutureWire}=require(path.join(future,'api/billing/future_tier_wire_draft.ts'));
const {createOpenAIResponsesWireDeps}=require(path.join(wire,'api/ai/agent/openai_wire_deps.ts'));
const {tokenCountPayload}=require(path.join(wire,'api/ai/agent/response_budget.ts'));

function reply(){
 return {statusCode:200,value:undefined as any,bytes:'',headers:{} as Record<string,unknown>,
  setHeader(k:string,v:unknown){this.headers[k.toLowerCase()]=v;},status(code:number){this.statusCode=code;return this;},
  json(body:unknown){this.value=body;return this;},end(body?:string){this.bytes=body??'';return this;},write(){throw Error('unexpected stream on recovery');}
 };
}
const program='mechanical_engineering_2027',session=randomUUID();
const conversationBody={program_id:program,session_token:session,board_version:null,academic_status_digest:'as_4',
 preference_digest:'pref_4',transcript:[{role:'user',text:'Synthetic planning request'}]};
const courseBody={program_id:program,session_token:session,message:'Synthetic course question',plan_context:{semesters:[]}};
const jsonAnswer:TerminalResult={contentType:'application/json; charset=utf-8',body:JSON.stringify({outcome:'conversation',
 message_he:'תשובה סינתטית מלאה',events:[]})};
const textAnswer:TerminalResult={contentType:'text/plain; charset=utf-8',body:'תשובת קורס מלאה\nSynthetic terminal answer'};
async function main(){
 const db=await createBillingDb(ALL_BILLING);
 try{
 // Exact original #354 fixture reads its own relative rehearsal SQL paths.
 // Current main actual controllers remain imported from the donor checkout.
 let fxt:any;try{process.chdir(future);fxt=await prepareFutureEarnedFixture(db,earned);}finally{process.chdir(cwd);}
 const {fixture,cash,quote,readCurrentRevenue}=fxt;
 await db.pg.exec(fs.readFileSync(path.join(wire,'scripts/migrations/billing/006_provider_budget_draft.sql'),'utf8'));
 await db.pg.exec(fs.readFileSync(path.join(future,'scripts/rehearsals/future_tier_wire_draft.sql'),'utf8'));
 await db.pg.exec(fs.readFileSync(path.join(future,'scripts/rehearsals/future_tier_active_draft.sql'),'utf8'));
 const ddl=fs.readFileSync('scripts/rehearsals/future_terminal_result_draft.sql','utf8');await db.pg.exec(ddl);await db.pg.exec(ddl);
 await db.pg.query(`INSERT INTO public.provider_budget_policy(singleton,enabled,payment_environment,operation_limit_nano_usd,
 account_exposure_limit_nano_usd,global_exposure_limit_nano_usd,global_total_limit_nano_usd)
 VALUES(true,true,'production',300000000,5000000000,10000000000,10000000000)`);
 const store=new PostgresTerminalResultDraftReader(db.sql);
 let lookups=0,modelCalls=0,meterCalls=0,sends=0;
 const reader={lookup:async(i:LookupInput)=>{lookups++;return store.lookup(i);}};
 const access=(owner:string|null):ResultAccess=>({verifyUser:async()=>owner,reader});
 const conversation=(owner:string|null,enabled=true)=>createConversationHandler({
  ...(enabled?{futureResultAccess:access(owner)}:{}),
  resolveOwner:async()=>({ownerId:'auth:'+owner,issued:false}),sessionStore:null,
  resolveModel:()=>{modelCalls++;return {model:'fixture',name:'fixture'};},
  openMeter:async()=>{meterCalls++;return {refused:'unavailable'};}
 });
 const course=(owner:string|null,enabled=true)=>createCoursePlannerHandler(enabled?{futureResultAccess:access(owner)}:{});
 async function request(kind:'conversation'|'course-planner',owner:string|null,method:'GET'|'POST',id?:string,body?:unknown,pid=program,enabled=true){
  const req={method,query:method==='GET'?{program_id:pid,...(id?{result_request_id:id}:{})}:{},
   headers:method==='POST'&&id?{'x-syllo-result-request-id':id}:{},body};
  const res=reply();await (kind==='conversation'?conversation(owner,enabled):course(owner,enabled))(req as any,res as any);return res;
 }
 const cbody=conversationRequestSchema.parse(conversationBody),tbody=coursePlannerRequestSchema.parse(courseBody);
 async function newFixture(mode:'semester_plan'|'course_advice',net='3000000000'){
  const f=await fixture();await cash(f,net);const q=await quote(f,mode);return {f,q,id:{...q,runId:randomUUID(),attemptId:randomUUID()},key:randomUUID()};
 }
 function reserveFor(q:any){return (tx:CreditsSql)=>reserveFutureEarnedDraft({unsafe:tx.unsafe,begin:(fn:(t:CreditsSql)=>Promise<unknown>)=>fn(tx)},q,readCurrentRevenue);}
 async function register(f:any,body:any,key=f.key,q=f.q){
  return registerFutureResultDraft(db.sql,q,key,program,body,reserveFor(q));
 }
 async function advance(id:any,action:string,digest?:string,tx:CreditsSql=db.sql){return advanceFutureActiveDraft(tx,id,action,digest);}
 async function terminal(id:any){
  const p={model:'gpt-6-sol',input:'Synthetic completed terminal task',service_tier:'default',max_output_tokens:512};
  const s=createSyntheticFutureWire({sql:db.sql,id,readRevenue:readCurrentRevenue,
   originalFactory:createOpenAIResponsesWireDeps,countProjection:tokenCountPayload,rateVersion:'sol-standard-2026-12-27-cushion-v1',
   syntheticCount:()=>100,syntheticGenerate:async()=>{sends++;return {model:'gpt-6-sol',service_tier:'default',status:'completed',
    output:[{type:'message',content:[{type:'output_text',text:'synthetic terminal only'}]}],
    usage:{input_tokens:100,output_tokens:512,input_tokens_details:{cached_tokens:0}}};}});
  await s.count(tokenCountPayload(p));const response=await s.send('https://api.openai.com/v1/responses',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(p)});
  assert.equal((await response.json()).status,'completed');
 }
 async function prepare(f:any,answer:TerminalResult){
  return prepareFutureResultDraft(db.sql,f.q,f.id.runId,answer,(tx,d)=>advance(f.id,'ready',d,tx));
 }
 async function consumed(f:any){return (await lotSummary(db.sql,f.q.quote.ownerId))[0].consumed;}
 const f=await newFixture('semester_plan');
 assert.deepEqual(await register(f,cbody),{state:'registered_accounting_only'});
 const retryQ=await quote(f.f,'semester_plan');
 assert.deepEqual(await register(f,{...cbody,transcript:[{role:'user',text:'another request'}]},f.key,retryQ),{state:'refused_unknown_or_conflict'});
 const oldOps=await db.rows('SELECT operation_id FROM ai_operations WHERE user_id=$1',[f.q.quote.ownerId]);assert.equal(oldOps.length,1);
 const holds=await db.rows('SELECT operation_id FROM revenue_evidence_private.exposure_rehearsal_holds WHERE payment_id=$1',[f.q.quote.paymentId]);assert.equal(holds.length,1);
 const pending=await request('conversation',f.q.quote.ownerId,'POST',f.key,conversationBody);assert.equal(pending.statusCode,409);assert.equal(pending.value.code,'FUTURE_RESULT_PENDING');
 const conflict=await request('conversation',f.q.quote.ownerId,'POST',f.key,{...conversationBody,transcript:[{role:'user',text:'changed request'}]});
 assert.equal(conflict.statusCode,409);assert.equal(conflict.value.code,'FUTURE_REQUEST_CONFLICT');
 assert.equal(modelCalls,0);assert.equal(meterCalls,0);
 console.log('PASS atomic duplicate-key admission rolls back second quote and exposure; actual controller retry pending/conflict refuses before meter/model');

 assert.equal(await advance(f.id,'open'),'opened_accounting_only');await terminal(f.id);
 // Direct old ready is denied without immutable result. A bad result cannot
 // create an unrecoverable future debit, even with valid provider settlement.
 assert.equal(await advance(f.id,'ready',resultDigest(jsonAnswer.body)),'unknown_ack');
 assert.equal(await advance(f.id,'deliver',resultDigest(jsonAnswer.body)),'denied');assert.equal(await consumed(f),0);
 assert.deepEqual(await prepare(f,{...jsonAnswer,body:'{"outcome":"assistant_unavailable"}'}),{state:'refused_unknown_or_conflict'});
 assert.deepEqual(await prepare(f,jsonAnswer),{state:'recoverable_ready_no_debit'});
 assert.equal(await consumed(f),0);
 const ready=await request('conversation',f.q.quote.ownerId,'GET',f.key);assert.equal(ready.value.code,'FUTURE_RESULT_PENDING');assert.equal(ready.bytes,'');
 // Synthetic trusted complete terminal receipt only; GET never charges.
 assert.equal(await advance(f.id,'deliver',resultDigest(jsonAnswer.body)),'delivered');assert.equal(await consumed(f),2);
 const liveSends=sends;
 for(const method of ['GET','POST'] as const){
  const recovered=await request('conversation',f.q.quote.ownerId,method,f.key,conversationBody);
  assert.equal(recovered.statusCode,200);assert.equal(recovered.bytes,jsonAnswer.body);
  assert.equal(recovered.headers['content-type'],jsonAnswer.contentType);assert.equal(recovered.headers['cache-control'],'private, no-store');
 }
 assert.equal(await consumed(f),2);assert.equal(sends,liveSends);assert.equal(modelCalls,0);assert.equal(meterCalls,0);
 await assert.rejects(()=>db.pg.query('UPDATE revenue_evidence_private.future_terminal_results SET body=$1 WHERE operation_id=$2',['tamper',f.q.operationId]));
 console.log('PASS actual conversation GET/retry recover exact immutable bytes after committed debit; no extra meter or model');

 for(const [kind,owner,pid] of [['conversation',randomUUID(),program],['conversation',f.q.quote.ownerId,'different_program'],['course-planner',f.q.quote.ownerId,program]] as const){
  const other=await request(kind,owner,'GET',f.key,undefined,pid);assert.equal(other.statusCode,404);assert.equal(other.bytes,'');
 }
 assert.equal((await request('conversation',null,'GET',f.key)).statusCode,401);
 assert.equal((await request('conversation',f.q.quote.ownerId,'GET',f.key,undefined,program,false)).statusCode,503);
 assert.equal((await request('course-planner',f.q.quote.ownerId,'POST',randomUUID(),courseBody,program,false)).statusCode,503);
 console.log('PASS verified account/route/program isolation, explicit disabled key never falls through');

 const g=await newFixture('course_advice');assert.equal((await register(g,tbody)).state,'registered_accounting_only');
 assert.equal(await advance(g.id,'open'),'opened_accounting_only');await terminal(g.id);
 assert.equal((await prepare(g,textAnswer)).state,'recoverable_ready_no_debit');
 assert.equal(await advance(g.id,'deliver',resultDigest(textAnswer.body)),'delivered');
 for(const method of ['GET','POST'] as const){const recovered=await request('course-planner',g.q.quote.ownerId,method,g.key,courseBody);
  assert.equal(recovered.statusCode,200);assert.equal(recovered.bytes,textAnswer.body);assert.equal(recovered.headers['content-type'],textAnswer.contentType);}
 assert.equal(await consumed(g),1);assert.equal(modelCalls,0);assert.equal(meterCalls,0);
 console.log('PASS actual course-planner GET and POST retry return exact UTF-8 plain text, no further paid operation');

 const h=await newFixture('semester_plan');assert.equal((await register(h,cbody)).state,'registered_accounting_only');
 assert.equal(await advance(h.id,'open'),'opened_accounting_only');await terminal(h.id);
 assert.equal((await prepare(h,jsonAnswer)).state,'recoverable_ready_no_debit');
 assert.equal(await advance(h.id,'abort'),'reconcile');
 const ambiguous=await request('conversation',h.q.quote.ownerId,'GET',h.key);
 assert.equal(ambiguous.value.code,'FUTURE_RESULT_RECONCILE');assert.equal(ambiguous.bytes,'');assert.equal(await consumed(h),0);
 const notVisible=await newFixture('course_advice');assert.equal((await register(notVisible,tbody)).state,'registered_accounting_only');
 assert.equal(await advance(notVisible.id,'open'),'opened_accounting_only');await terminal(notVisible.id);
 assert.equal((await prepare(notVisible,{...textAnswer,body:''})).state,'refused_unknown_or_conflict');
 assert.equal(await advance(notVisible.id,'abort'),'released');assert.equal(await consumed(notVisible),0);
 console.log('PASS uncertain and definitely no-result states do not expose bytes or debit; verified buffered failure returns rights');

 // No route lookup for ordinary legacy request/session. Explicit marker
 // absent: original API semantics (including old meter refusal) unchanged.
 const beforeLookups=lookups;
 const ordinaryGet=await request('conversation',f.q.quote.ownerId,'GET');
 assert.equal(ordinaryGet.statusCode,200);assert.equal(ordinaryGet.value.enabled,false);
 assert.equal((await request('course-planner',f.q.quote.ownerId,'GET')).statusCode,405);
 await request('conversation',f.q.quote.ownerId,'POST',undefined,conversationBody);
 assert.equal(modelCalls,1);assert.equal(meterCalls,1);assert.equal(lookups,beforeLookups);
 console.log('PASS ordinary v2 GET/POST with no future marker uses original session and meter behavior');
 console.log('6/6 actual controller/recoverable-result scenarios passed, no real provider or live customer response');
 }finally{await db.pg.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
