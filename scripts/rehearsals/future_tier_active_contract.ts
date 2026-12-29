/** Synthetic terminal delivery candidate. Real #344/#348/#351 ledgers and
 * original #265 exact count/send wire fixture; no real SDK/HTTP positive path. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createBillingDb,ALL_BILLING} from '../../tests/api/helpers/billing_db';
import {prepareFutureWireFixture} from './future_tier_wire_fixture';
import {advanceFutureActiveDraft} from '../../api/billing/future_tier_active_draft';
import {settleBoundQuoteDraft} from '../../api/billing/tier_quote_atomic_adapter_draft';
import {lotSummary,reserveCredits,finalizeCredits,type CreditsSql} from '../../api/ai/credits';
const [earned,wire]=process.argv.slice(2);
assert.ok(earned&&wire,'exact #270 and #265 checkout only');
const sourceFiles={
 'api/ai/conversation.ts':'cc89356bb746f7f9f563f27dcc8617a95db02a2b',
 'api/ai/course-planner.ts':'e9c08d8fee18bbffc2e3f77c5799197f255c840a',
 'api/ai/agent/durable_responses_transport.ts':'e288c6016436c3f649d5efec85265861024b8055',
 'tests/api/paid_ai_routes_budget.test.ts':'492f4b0b618bbfb38dc338d919610d830755d533',
};
for(const [file,sha] of Object.entries(sourceFiles)){
 const data=fs.readFileSync(path.resolve(wire,file));
 assert.equal(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'),sha,file);
}
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
async function main(){
 const db=await createBillingDb(ALL_BILLING);
 try{
 const {fixture,funded,session,send,payload,stats}=await prepareFutureWireFixture(db,earned,wire);
 const ddl=fs.readFileSync('scripts/rehearsals/future_tier_active_draft.sql','utf8');await db.pg.exec(ddl);await db.pg.exec(ddl);
 type Id=Awaited<ReturnType<typeof funded>>;
 const advance=(id:Id,action:'open'|'ready'|'deliver'|'abort',hash?:string)=>advanceFutureActiveDraft(db.sql,id,action,hash);
 const counts=async(id:Id,reserved:number,consumed:number,state:string)=>{
  const lot=(await lotSummary(db.sql,id.quote.ownerId))[0];assert.equal(lot.reserved,reserved);assert.equal(lot.consumed,consumed);
  const run=await db.one<any>('SELECT state,settlement_open FROM revenue_evidence_private.future_active_runs WHERE operation_id=$1',[id.operationId]);
  assert.deepEqual(run,{state,settlement_open:false});
 };
 const expense=async(id:Id)=>Number((await db.one<any>('SELECT COALESCE(sum(COALESCE(settled_nano_usd,reserved_nano_usd)),0)::text AS cost FROM public.provider_reply_attempts WHERE operation_id=$1',[id.operationId])).cost);
 const firstText='Synthetic first answer';const secondText='Synthetic verified completion';
 // Fake actual provider response format: first round has text + function
 // call; second includes exact synthetic tool result in original count/body.
 async function stage(id:Id,part:1|2){
  const text=part===1?firstText:secondText;
  const response=await send(session(id,{syntheticGenerate:async b=>{
   stats.sends++;
   return {model:'gpt-6-sol',service_tier:'default',status:'completed',output:[
    {type:'message',content:[{type:'output_text',text}]},...(part===1?[{type:'function_call',name:'course_lookup',call_id:'fixture-call',arguments:'{}'}]:[])],
    usage:{input_tokens:80000,output_tokens:b.max_output_tokens,input_tokens_details:{cached_tokens:0}}};
  }}),payload(part===1?'Initial request':'Tool course_lookup fixture-call result; '+firstText));
  const value=await response.json();assert.equal(value.status,'completed');
  assert.equal(value.output[0].content[0].text,text);return {text,tool:value.output[1]};
 }
 // Actual application-level answer stream is buffered until terminal-ready.
 // This is a mock consumer, not a persistent live delivery/retrieval proof.
 async function sink(text:string,partial=false){
  const delivered:string[]=[];
  const reader=new ReadableStream<string>({start(c){c.enqueue(text.slice(0,8));c.enqueue(text.slice(8));c.close();}}).getReader();
  for(;;){const next=await reader.read();if(next.done)break;delivered.push(next.value);if(partial){await reader.cancel('mock disconnect');break;}}
  return delivered.join('');
 }
 const f=await funded();
 // #351 raw claim without lifecycle must fail. No fake send or provider hold.
 const before=stats.sends;
 await assert.rejects(()=>send(session(f),payload('unopened future run')));
 assert.equal(stats.sends,before);assert.equal(await advance(f,'open'),'opened_accounting_only');
 assert.equal(await advance({...f,runId:randomUUID()},'open'),'denied');
 // Direct old settlement cannot charge on first text / bypass lifecycle.
 await assert.rejects(()=>settleBoundQuoteDraft(db.sql,f.quote,f.selection,f.operationId,true),/active lifecycle settlement/);
 await assert.rejects(()=>settleBoundQuoteDraft(db.sql,f.quote,f.selection,f.operationId,false),/active lifecycle settlement/);
 const visible:string[]=[],progress=['Checking course context'];
 const a=await stage(f,1);assert.equal(a.tool.name,'course_lookup');assert.equal(visible.length,0);
 await counts(f,2,0,'open');
 assert.equal(await advance({...f,runId:randomUUID()},'open'),'denied');
 progress.push('Checking tool result');const b=await stage({...f,attemptId:randomUUID()},2);
 const answer=a.text+'\n'+b.text,hash=digest(answer);
 await counts(f,2,0,'open');assert.equal(visible.length,0);assert.deepEqual(progress,['Checking course context','Checking tool result']);
 assert.equal(await expense(f),485056000);
 assert.equal(await advance(f,'ready',hash),'ready_no_debit');await counts(f,2,0,'ready');
 assert.ok((await db.one<any>('SELECT closed_at FROM provider_reply_budgets WHERE operation_id=$1',[f.operationId])).closed_at);
 // No further actual physical claim after close before consumer delivery.
 await assert.rejects(()=>send(session({...f,attemptId:randomUUID()}),payload('after close')));
 assert.equal(stats.sends,before+2);
 const received=await sink(answer);visible.push(received);assert.equal(digest(received),hash);
 assert.equal(await advance(f,'deliver',digest(received)),'delivered');await counts(f,0,2,'delivered');
 assert.equal(await advance(f,'deliver',hash),'already_delivered');assert.equal(await advance(f,'deliver',digest('different')),'denied');
 assert.equal(await advance(f,'abort'),'denied');assert.equal(await advance({...f,runId:randomUUID()},'open'),'denied');
 assert.equal((await db.rows("SELECT 1 FROM credit_transactions WHERE reference=$1 AND kind='ai_usage'",[f.operationId])).length,1);
 console.log('PASS original fake wire first text buffered → tool → second physical send → terminal close → one exact two-unit debit; replay/restart denied');

 // Verified unstarted, no physical claim and no potential output. Monetary
 // accounting exposure is retained even though prepaid rights returned.
 const unstarted=await funded();assert.equal(await advance(unstarted,'open'),'opened_accounting_only');
 assert.equal(await advance(unstarted,'abort'),'released');await counts(unstarted,0,0,'released');
 assert.equal(await expense(unstarted),0);
 assert.equal((await db.one<any>('SELECT reserved_nano_usd::text AS amount FROM revenue_evidence_private.exposure_rehearsal_holds WHERE operation_id=$1',[unstarted.operationId])).amount,'500000000');
 assert.equal(await advance({...unstarted,runId:randomUUID()},'open'),'denied');
 console.log('PASS verified unstarted release only: rights returned, original exposure ledger intact, no restart');

 // Known-cost failure during second stage; first text never visible.
 const failed=await funded();assert.equal(await advance(failed,'open'),'opened_accounting_only');
 await stage(failed,1);
 const response=await send(session({...failed,attemptId:randomUUID()},{syntheticGenerate:async x=>{
   stats.sends++;return {model:'gpt-6-sol',service_tier:'default',status:'failed',
    usage:{input_tokens:80000,output_tokens:x.max_output_tokens,input_tokens_details:{cached_tokens:0}}};
 }}),payload('known terminal failure'));
 assert.equal((await response.json()).status,'failed');assert.equal(await advance(failed,'ready',digest('not complete')),'denied');
 assert.equal(await advance(failed,'abort'),'released');await counts(failed,0,0,'released');assert.equal(await expense(failed),485056000);
 console.log('PASS known terminal failure before any answer delivery: no debit, two actual settled expenses retained');

 // Missing provider usage: unknown attempt must preserve both reservation
 // and exact physical hold, even without visible output.
 const uncertain=await funded();assert.equal(await advance(uncertain,'open'),'opened_accounting_only');
 await stage(uncertain,1);
 await assert.rejects(()=>send(session({...uncertain,attemptId:randomUUID()},{syntheticGenerate:async()=>{stats.sends++;return {model:'gpt-6-sol',service_tier:'default',status:'completed'};}}),payload('missing usage')));
 assert.equal(await advance(uncertain,'abort'),'reconcile');await counts(uncertain,2,0,'reconcile');assert.equal(await expense(uncertain),485056000);
 assert.equal(await advance(uncertain,'deliver',digest('unknown')),'denied');assert.equal(await advance({...uncertain,runId:randomUUID()},'open'),'denied');
 console.log('PASS unknown native usage retains exact full hold and reserved rights for reconciliation');

 // After terminal-ready, possible partial consumer visibility is ambiguous;
 // do not charge or auto-release, even if model costs are known.
 const disconnected=await funded();assert.equal(await advance(disconnected,'open'),'opened_accounting_only');
 await stage(disconnected,1);await stage({...disconnected,attemptId:randomUUID()},2);
 assert.equal(await advance(disconnected,'ready',hash),'ready_no_debit');
 assert.notEqual(await sink(answer,true),answer);
 assert.equal(await advance(disconnected,'abort'),'reconcile');await counts(disconnected,2,0,'reconcile');
 assert.equal(await advance(disconnected,'deliver',hash),'denied');
 assert.equal(await expense(disconnected),485056000);
 console.log('PASS disconnect after potential partial terminal visibility retains reservation; no automatic charge or release');

 // Lost ready ack: server never emits answer, but cannot assume preparation
 // failed before commit. No re-open, ambiguous delivery retained.
 const readyLost=await funded();assert.equal(await advance(readyLost,'open'),'opened_accounting_only');
 await stage(readyLost,1);await stage({...readyLost,attemptId:randomUUID()},2);
 const lostAck:CreditsSql={unsafe:async(sql,p)=>{await db.sql.unsafe(sql,p);throw Error('lost acknowledgment');}};
 assert.equal(await advanceFutureActiveDraft(lostAck,readyLost,'ready',hash),'unknown_ack');
 await counts(readyLost,2,0,'ready');
 assert.equal(await advance(readyLost,'abort'),'reconcile');await counts(readyLost,2,0,'reconcile');
 console.log('PASS lost ready acknowledgement leaves closed run and retained rights for reconciliation');

 // Lost debit acknowledgement after complete mock consumer receipt: actual
 // single DB debit persisted; replay returns already-delivered, never charges twice.
 const debitLost=await funded();assert.equal(await advance(debitLost,'open'),'opened_accounting_only');
 await stage(debitLost,1);await stage({...debitLost,attemptId:randomUUID()},2);
 assert.equal(await advance(debitLost,'ready',hash),'ready_no_debit');
 assert.equal(await sink(answer),answer);
 assert.equal(await advanceFutureActiveDraft(lostAck,debitLost,'deliver',hash),'unknown_ack');
 await counts(debitLost,0,2,'delivered');assert.equal(await advance(debitLost,'deliver',hash),'already_delivered');
 assert.equal((await db.rows("SELECT 1 FROM credit_transactions WHERE reference=$1 AND kind='ai_usage'",[debitLost.operationId])).length,1);
 console.log('PASS lost terminal debit acknowledgement retains single exact debit; no duplicate or release');

 const old=await fixture(true),oldOp=randomUUID(),oldRun=randomUUID();
 assert.equal((await reserveCredits(db.sql,{userId:old.user,operationId:oldOp,credits:1,endpoint:'conversation',provider:'openai',model:'gpt-6-sol'})).status,'applied');
 assert.equal((await db.one<any>('SELECT public.open_provider_reply_run($1,$2,$3) AS status',[old.user,oldOp,oldRun])).status,'opened');
 assert.equal((await finalizeCredits(db.sql,oldOp)).status,'applied');
 assert.equal((await lotSummary(db.sql,old.user))[0].consumed,1);
 console.log('PASS legacy v2 direct one-unit reserve, original provider open and delivery still unchanged');
 console.log('8/8 isolated active-run terminal lifecycle cases; actual original fake wire, no live endpoint or customer delivery proof');
 }finally{await db.pg.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
