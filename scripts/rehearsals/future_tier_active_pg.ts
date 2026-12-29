/** Test-only independent private PostgreSQL exact #353 active lifecycle. No DSN/provider. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import type {BillingSql,CreditsSql} from '../../api/ai/credits';
import {lotSummary,reserveCredits,finalizeCredits} from '../../api/ai/credits';
import {createHash} from 'node:crypto';
import {advanceFutureActiveDraft} from '../../api/billing/future_tier_active_draft';
import {settleBoundQuoteDraft} from '../../api/billing/tier_quote_atomic_adapter_draft';
import {prepareFutureWireFixture} from './future_tier_wire_fixture';
import type {EarnedFixtureDb} from './future_tier_earned_fixture';
import {ALL_BILLING,migration} from '../../tests/api/helpers/billing_db';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
type Connection=ReturnType<typeof postgres>;
function adapter(c:Connection):BillingSql{
 return {unsafe:async(q,p)=>Array.from(await c.unsafe(q,[...(p??[])] as any[])),
  begin:<T>(fn:(tx:CreditsSql)=>Promise<T>)=>c.begin(tx=>fn({unsafe:async(q,p)=>Array.from(await tx.unsafe(q,[...(p??[])] as any[]))})) as unknown as Promise<T>};
}
async function run(socket:string,port:number,earned:string,wire:string){
 const open=()=>postgres({host:socket,path:path.join(socket,'.s.PGSQL.'+port),port,database:'postgres',username:'syllo_rehearsal',
  password:'',ssl:false,max:1,prepare:false,connect_timeout:5,connection:{statement_timeout:15000},onnotice:()=>{}});
 const clients=Array.from({length:4},open);
 const [ctl,a,b,inspect]=clients.map(adapter);
 try{
  const pids=await Promise.all(clients.map(async c=>{
   const [r]=await c.unsafe('SELECT pg_backend_pid() pid,inet_server_addr() IS NULL unix_socket');
   assert.equal(r.unix_socket,true);return Number(r.pid);
  }));
  assert.equal(new Set(pids).size,4);
  console.log('Distinct private connection PIDs:',pids);
  await ctl.unsafe(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE SCHEMA auth;
   CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   GRANT USAGE ON SCHEMA auth,public TO anon,authenticated;`);
  await ctl.unsafe(migration('auth/001_profiles.sql'));
  for(const f of ALL_BILLING){await ctl.unsafe(migration(f));await ctl.unsafe(migration(f));}
  const db:EarnedFixtureDb={
   sql:ctl,pg:{exec:q=>ctl.unsafe(q),query:(q,p)=>ctl.unsafe(q,p)},
   async newUser(){const id=randomUUID();await ctl.unsafe('INSERT INTO auth.users(id,email) VALUES($1,$2)',[id,id+'@test.invalid']);return id;},
   one:async<T>(q:string,p?:unknown[])=>{const rows=await ctl.unsafe(q,p);assert.equal(rows.length,1);return rows[0] as T;},
   rows:async<T>(q:string,p?:unknown[])=>(await ctl.unsafe(q,p)) as T[],
  };
  const {fixture,funded,session,send,payload,stats}=await prepareFutureWireFixture(db,earned,wire);
  const ddl=fs.readFileSync('scripts/rehearsals/future_tier_active_draft.sql','utf8');await ctl.unsafe(ddl);await ctl.unsafe(ddl);
  type Id=Awaited<ReturnType<typeof funded>>;
  const sendOn=(id:Id,sql:BillingSql,text:string)=>send(session(id,{sql}),payload(text));
  const fail=(p:Promise<Response>)=>p.then(()=>false,()=>true);
  const cost=242528000;
  function gate(rollback=false){
   let ready!:()=>void,resume!:()=>void;
   const entered=new Promise<void>(r=>ready=r),release=new Promise<void>(r=>resume=r);
   const hold=async<T>(fn:(tx:CreditsSql)=>Promise<T>)=>a.begin(async tx=>{
    try{const result=await fn(tx);ready();await release;if(rollback)throw Error('fixture rollback');return result;}
    catch(error){ready();throw error;}
   });
   // Uses real bridge transaction, paused immediately before commit. No
   // independent nested transaction, no fabricated successful return.
   const sql:BillingSql={unsafe:a.unsafe,begin:hold};
   return {entered,resume,hold,sql};
  }
  async function blocked(label:string){
   const until=Date.now()+5000;
   while(Date.now()<until){
    const [r]=await inspect.unsafe('SELECT pg_blocking_pids($1::integer) pids',[pids[2]]);
    if((r.pids as number[]).map(Number).includes(pids[1])){
     console.log('Observed real lock wait:',label,pids[2],'blocked by',pids[1]);return;
    }
    await wait(25);
   }
   throw Error('no real blocking backend: '+label);
  }


  const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
  const advance=(sql:CreditsSql,id:Id,action:'open'|'ready'|'deliver'|'abort',digest?:string)=>advanceFutureActiveDraft(sql,id,action,digest);
  async function check(id:Id,state:string,reserved:number,consumed:number,cashCost:number){
   const lot=(await lotSummary(inspect,id.quote.ownerId))[0];
   assert.equal(lot.reserved,reserved);assert.equal(lot.consumed,consumed);
   const [r]=await inspect.unsafe('SELECT state,settlement_open FROM revenue_evidence_private.future_active_runs WHERE operation_id=$1',[id.operationId]);
   assert.deepEqual(r,{state,settlement_open:false});
   const [money]=await inspect.unsafe('SELECT COALESCE(sum(COALESCE(settled_nano_usd,reserved_nano_usd)),0)::text AS total FROM public.provider_reply_attempts WHERE operation_id=$1',[id.operationId]);
   assert.equal(Number(money.total),cashCost);
   const debits=await inspect.unsafe("SELECT delta FROM credit_transactions WHERE kind='ai_usage' AND reference=$1",[id.operationId]);
   assert.equal(debits.length,consumed?1:0);if(consumed)assert.equal(Number(debits[0].delta),-consumed);
  }
  async function opened(){const f=await funded();assert.equal(await advance(ctl,f,'open'),'opened_accounting_only');return f;}
  async function stage(f:Id,part:1|2,sql:BillingSql=ctl){
   const text=part===1?'First buffered answer':'Final buffered answer';
   const response=await send(session(f,{sql,syntheticGenerate:async b=>{
    stats.sends++;
    return {model:'gpt-6-sol',service_tier:'default',status:'completed',output:[
      {type:'message',content:[{type:'output_text',text}]},...(part===1?[{type:'function_call',name:'course_lookup',call_id:'fixture-tool',arguments:'{}'}]:[])],
      usage:{input_tokens:80000,output_tokens:b.max_output_tokens,input_tokens_details:{cached_tokens:0}}};
   }}),payload(part===1?'first round':'tool response fixture-tool result'));
   const raw=await response.json();assert.equal(raw.output[0].content[0].text,text);
   return text;
  }
  async function complete(f:Id){const first=await stage(f,1),second=await stage({...f,attemptId:randomUUID()},2);return hash(first+'\n'+second);}
  async function ready(){const f=await opened(),h=await complete(f);assert.equal(await advance(ctl,f,'ready',h),'ready_no_debit');return {f,h};}

  // A complete mock terminal receipt has exactly once debit even with two
  // independently authenticated duplicate readers/receipts.
  {
   const {f,h}=await ready(),g=gate();
   const first=g.hold(tx=>advance(tx,f,'deliver',h));await g.entered;
   const second=advance(b,f,'deliver',h);
   try{await blocked('duplicate verified terminal receipt');}finally{g.resume();}
   assert.equal(await first,'delivered');assert.equal(await second,'already_delivered');
   await check(f,'delivered',0,2,2*cost);
   assert.equal(await advance(b,f,'deliver',hash('forged')),'denied');
   console.log('PASS competing duplicate terminal receipts record one exact two-unit debit');
  }
  // Open first while old direct settle waits. No premature debit/release.
  {
   const f=await funded(),g=gate(),before=stats.sends;
   const first=g.hold(tx=>advance(tx,f,'open'));await g.entered;
   const second=settleBoundQuoteDraft(b,f.quote,f.selection,f.operationId,true).then(()=>false,e=>/active lifecycle settlement/.test(String(e)));
   try{await blocked('direct premature settlement after open');}finally{g.resume();}
   assert.equal(await first,'opened_accounting_only');assert.equal(await second,true);
   assert.equal(await advance(b,f,'ready',hash('premature')),'denied');assert.equal(await advance(b,f,'deliver',hash('premature')),'denied');
   assert.equal(stats.sends,before);await check(f,'open',2,0,0);
   assert.equal(await advance(ctl,f,'abort'),'released');
   console.log('PASS direct premature debit waits for open then denied; ready/deliver before any physical attempt denied');
  }
  // An in-flight actual fake generation cannot be prematurely marked ready
  // or closed for answer delivery. No proof of application-level pending
  // tool after provider terminal; real runner completion must be supplied.
  {
   const f=await opened(),g=gate();let generationReady!:()=>void,resumeGeneration!:()=>void;
   const entered=new Promise<void>(r=>generationReady=r),resume=new Promise<void>(r=>resumeGeneration=r);
   const first=send(session(f,{sql:g.sql,syntheticGenerate:async p=>{
    stats.sends++;generationReady();await resume;
    return {model:'gpt-6-sol',service_tier:'default',status:'completed',usage:{input_tokens:80000,output_tokens:p.max_output_tokens,input_tokens_details:{cached_tokens:0}}};
   }}),payload('premature-ready held physical attempt'));
   await g.entered;const second=advance(b,f,'ready',hash('premature'));
   try{await blocked('ready while physical claim in flight');}finally{g.resume();}
   try{await entered;assert.equal(await second,'denied');await check(f,'open',2,0,cost);}
   finally{resumeGeneration();}
   assert.equal((await first).status,200);
   assert.equal(await advance(ctl,f,'abort'),'released');
   await check(f,'released',0,0,cost);
   console.log('PASS in-flight physical hold denies premature ready; verified buffered abort releases without debit');
  }
  // Verified unstarted abort wins before a physical send. No fake output.
  {
   const f=await opened(),g=gate(),before=stats.sends;
   const first=g.hold(tx=>advance(tx,f,'abort'));await g.entered;
   const second=fail(sendOn(f,b,'unstarted release race'));
   try{await blocked('unstarted abort before claim');}finally{g.resume();}
   assert.equal(await first,'released');assert.equal(await second,true);assert.equal(stats.sends,before);
   await check(f,'released',0,0,0);
   console.log('PASS verified unstarted release first blocks waiting wire and returns prepaid rights');
  }
  // Lost physical claim ack commits native hold but no fake generation; a
  // waiting abort must retain rights and full exposure, not release.
  {
   const f=await opened(),g=gate(),before=stats.sends;
   const lost:BillingSql={unsafe:a.unsafe,async begin<T>(fn:(tx:CreditsSql)=>Promise<T>):Promise<T>{await g.hold(fn);throw Error('lost ack');}};
   const first=fail(sendOn(f,lost,'unacknowledged claim'));await g.entered;
   const second=advance(b,f,'abort');
   try{await blocked('unknown claim versus abort');}finally{g.resume();}
   assert.equal(await first,true);assert.equal(await second,'reconcile');assert.equal(stats.sends,before);
   await check(f,'reconcile',2,0,cost);
   console.log('PASS unknown physical claim acknowledgement wins; waiting abort retains rights and expense');
  }
  // A ready result could have been partly visible. Abort before receipt
  // retains in reconciliation, neither charge nor release.
  {
   const {f,h}=await ready(),g=gate();
   const first=g.hold(tx=>advance(tx,f,'abort'));await g.entered;
   const second=advance(b,f,'deliver',h);
   try{await blocked('potential output disconnect versus receipt');}finally{g.resume();}
   assert.equal(await first,'reconcile');assert.equal(await second,'denied');await check(f,'reconcile',2,0,2*cost);
   console.log('PASS possible terminal visibility disconnect first blocks competing receipt; holds retained');
  }
  // Refund/invalidation wins payment lock before ready. Expected fail-closed
  // NEW future-tier semantics: no output visible, no new debit; verified
  // buffered abort invokes original revoke-pending release, costs retained.
  {
   const f=await opened(),h=await complete(f),g=gate();
   const first=g.hold(async tx=>{
    await tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.quote.paymentId]);
    await tx.unsafe('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[f.quote.paymentId]);
    await tx.unsafe("SELECT * FROM revoke_lot_credits($1,NULL,'refund','active-before-ready-refund',true,'{}')",[f.quote.lotId]);
   });await g.entered;const second=advance(b,f,'ready',h);
   try{await blocked('refund before terminal ready');}finally{g.resume();}
   await first;assert.equal(await second,'denied','refund/invalidation before terminal ready must deny preparation');
   assert.equal(await advance(ctl,f,'abort'),'released');await check(f,'released',0,0,2*cost);
   assert.equal((await lotSummary(inspect,f.quote.ownerId))[0].revoked,15);
   console.log('PASS refund before ready denies preparation, verified buffered abort revokes unused rights without debit');
  }
  // Invalidation after ready: potential result exposure, no automatic debit.
  {
   const {f,h}=await ready(),g=gate();
   const first=g.hold(tx=>tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.quote.paymentId]));
   await g.entered;const second=advance(b,f,'deliver',h);
   try{await blocked('invalidation before terminal receipt');}finally{g.resume();}
   await first;assert.equal(await second,'reconcile','cash invalidation before receipt must retain ambiguous rights/expense, not debit');
   await check(f,'reconcile',2,0,2*cost);
   console.log('PASS invalidation before receipt preserves possibly visible result and exact reserved rights; no debit');
  }
  // Receipt wins before refund: exact completed debit already exists,
  // subsequent revocation does not erase consumed rights or provider costs.
  {
   const {f,h}=await ready(),g=gate();
   const first=g.hold(tx=>advance(tx,f,'deliver',h));await g.entered;
   const second=b.begin(async tx=>{
    await tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.quote.paymentId]);
    await tx.unsafe('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[f.quote.paymentId]);
    await tx.unsafe("SELECT * FROM revoke_lot_credits($1,NULL,'refund','active-after-delivery-refund',true,'{}')",[f.quote.lotId]);
   });
   try{await blocked('terminal receipt before late refund');}finally{g.resume();}
   assert.equal(await first,'delivered');await second;await check(f,'delivered',0,2,2*cost);
   assert.equal(await advance(b,f,'abort'),'denied');
   console.log('PASS receipt-first exact delivered debit persists despite subsequent refund/revocation');
  }
  // Full terminal debit rollback restores ready state and reserved credits,
  // waiting independent receipt records exactly once.
  {
   const {f,h}=await ready(),g=gate(true);
   const first=g.hold(tx=>advance(tx,f,'deliver',h)).then(()=>false,e=>/fixture rollback/.test(String(e)));await g.entered;
   const second=advance(b,f,'deliver',h);
   try{await blocked('terminal debit rollback');}finally{g.resume();}
   assert.equal(await first,true);assert.equal(await second,'delivered');await check(f,'delivered',0,2,2*cost);
   console.log('PASS rolled-back terminal debit has no orphan; waiting receipt records once');
  }
  // Lost post-commit debit acknowledgement. Waiting exact receipt sees
  // idempotent delivered outcome, not a second charge or automatic refund.
  {
   const {f,h}=await ready(),g=gate();
   const first=g.hold(tx=>advance(tx,f,'deliver',h)).then(()=>{throw Error('lost terminal acknowledgement');}).catch(()=>true);
   await g.entered;const second=advance(b,f,'deliver',h);
   try{await blocked('lost terminal debit acknowledgment');}finally{g.resume();}
   assert.equal(await first,true);assert.equal(await second,'already_delivered');
   await check(f,'delivered',0,2,2*cost);
   console.log('PASS lost terminal debit acknowledgement retains exactly one delivery debit; receipt replay safe');
  }
  {
   const old=await fixture(true),op=randomUUID(),run=randomUUID();
   assert.equal((await reserveCredits(a,{userId:old.user,operationId:op,credits:1,endpoint:'conversation',provider:'openai',model:'gpt-6-sol'})).status,'applied');
   assert.equal((await db.one<any>('SELECT public.open_provider_reply_run($1,$2,$3) AS status',[old.user,op,run])).status,'opened');
   assert.equal((await finalizeCredits(b,op)).status,'applied');
   assert.equal((await lotSummary(inspect,old.user))[0].consumed,1);
   console.log('PASS original legacy v2 one-credit open and finalize unchanged on independent sessions');
  }
  console.log('12/12 private PostgreSQL lifecycle scenarios, eleven actual wait checks, no real client/provider/cash');
 }finally{await Promise.all(clients.map(c=>c.end({timeout:2})));}
}
async function main(){
 const [bin,earned,wire]=process.argv.slice(2);
 if(process.argv.length!==5||!bin||!path.isAbsolute(bin)||!earned||!wire)throw Error('Supply absolute PostgreSQL bin directory + exact pinned #270 checkout. No DSN.');
 for(const n of ['initdb','pg_ctl','postgres'])fs.accessSync(path.join(bin,n),fs.constants.X_OK);
 const root=fs.mkdtempSync('/tmp/syllo-future-active-pg-'),data=path.join(root,'data'),socket=path.join(root,'socket');
 fs.mkdirSync(socket,{mode:0o700});
 const env={PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C',LC_ALL:'C',HOME:root,LD_LIBRARY_PATH:path.resolve(bin,'..','lib')};
 const cmd=(name:string,args:string[])=>execFileSync(path.join(bin,name),args,{env,timeout:30000,stdio:'pipe'});
 let started=false;
 try{
  cmd('initdb',['-D',data,'--username=syllo_rehearsal','--auth=trust','--locale=C','--encoding=UTF8']);
  const port=55439;
  cmd('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-h '' -k '${socket}' -p ${port} -c unix_socket_permissions=0700`,'-w','start']);
  started=true;await run(socket,port,earned,wire);
 }finally{
  try{if(started||fs.existsSync(path.join(data,'postmaster.pid')))cmd('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}
  finally{fs.rmSync(root,{recursive:true,force:true});}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
