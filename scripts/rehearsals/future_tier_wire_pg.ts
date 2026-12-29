/** Independent private Unix-socket PostgreSQL connections. No DSN accepted;
 * #348 exact implementation and shared genuine #270 synthetic fixtures. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import type {BillingSql,CreditsSql} from '../../api/ai/credits';
import {lotSummary} from '../../api/ai/credits';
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
  const {funded,session,send,payload,stats}=await prepareFutureWireFixture(db,earned,wire);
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

  async function check(id:Id,n:number,total:number,state?:string){
   const rows=await inspect.unsafe(`SELECT a.attempt_id,a.state,a.reserved_nano_usd::text AS held,a.settled_nano_usd::text AS settled,
    c.attempt_id::text AS claim FROM public.provider_reply_attempts a
    LEFT JOIN revenue_evidence_private.future_wire_claims c USING(attempt_id) WHERE a.operation_id=$1`,[id.operationId]);
   assert.equal(rows.length,n);assert.equal(rows.reduce((sum,x)=>sum+Number(x.settled??x.held),0),total);
   assert.ok(rows.every(x=>x.claim===x.attempt_id));
   if(state)assert.ok(rows.every(x=>x.state===state));
   assert.equal((await inspect.unsafe('SELECT 1 FROM revenue_evidence_private.future_wire_claims WHERE operation_id=$1',[id.operationId])).length,n);
  }
  {
   const f=await funded();await sendOn(f,ctl,'initial');const g=gate(),before=stats.sends;
   const first=sendOn({...f,attemptId:randomUUID()},g.sql,'second candidate');await g.entered;
   const second=fail(sendOn({...f,attemptId:randomUUID()},b,'competing candidate'));
   try{await blocked('same quote/run remaining cap');}finally{g.resume();}
   assert.equal((await first).status,200);assert.equal(await second,true);assert.equal(stats.sends,before+1);
   await check(f,2,2*cost,'settled');
   assert.equal(await fail(sendOn({...f,attemptId:randomUUID()},b,'post-settlement cap')),true);
   console.log('PASS same run physical claims: waiting candidate denied; cumulative quote cap cannot overdraw');
  }
  {
   const f=await funded(),g=gate(),before=stats.sends;
   const first=sendOn(f,g.sql,'same bytes');await g.entered;const second=fail(sendOn(f,b,'same bytes'));
   try{await blocked('same attempt/body replay');}finally{g.resume();}
   assert.equal((await first).status,200);assert.equal(await second,true);
   assert.equal(await fail(sendOn({...f,attemptId:randomUUID()},b,'same bytes')),true);
   assert.equal(stats.sends,before+1);await check(f,1,cost,'settled');
   console.log('PASS competing same attempt/body and new-ID replay: exactly one synthetic send');
  }
  {
   const f=await funded(),other=await funded(),g=gate(),before=stats.sends;
   const [prior]=await inspect.unsafe('SELECT COALESCE(sum(COALESCE(settled_nano_usd,reserved_nano_usd)),0)::text AS total FROM public.provider_reply_attempts');
   await ctl.unsafe('UPDATE public.provider_budget_policy SET global_total_limit_nano_usd=$1 WHERE singleton',[Number(prior.total)+cost]);
   const first=sendOn(f,g.sql,'global winner');await g.entered;const second=fail(sendOn(other,b,'global waiter'));
   try{await blocked('cross-quote global policy cap');}finally{g.resume();}
   assert.equal((await first).status,200);assert.equal(await second,true);assert.equal(stats.sends,before+1);
   await check(f,1,cost,'settled');await check(other,0,0);
   await ctl.unsafe('UPDATE public.provider_budget_policy SET global_total_limit_nano_usd=10000000000 WHERE singleton');
   console.log('PASS separate payment/quote claims: shared global cap denies over-cap waiter');
  }
  {
   const f=await funded(),g=gate(),before=stats.sends;
   const first=g.hold(tx=>tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.quote.paymentId]));
   await g.entered;const second=fail(sendOn(f,b,'invalidated payment'));
   try{await blocked('cash invalidation before claim');}finally{g.resume();}
   await first;assert.equal(await second,true);assert.equal(stats.sends,before);await check(f,0,0);
   console.log('PASS invalidation first denies waiting physical claim and fake send');
  }
  {
   const f=await funded(),g=gate(),before=stats.sends;
   const first=sendOn(f,g.sql,'claim preceding refund');await g.entered;
   const second=b.begin(async tx=>{
    await tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.quote.paymentId]);
    await tx.unsafe('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[f.quote.paymentId]);
    await tx.unsafe("SELECT * FROM revoke_lot_credits($1,NULL,'refund','wire-fixture-refund',true,'{}')",[f.quote.lotId]);
   });
   try{await blocked('late refund after claim');}finally{g.resume();}
   await second;assert.equal((await first).status,200);
   assert.equal(await fail(sendOn({...f,attemptId:randomUUID()},b,'post-refund')),true);
   assert.equal(stats.sends,before+1);await check(f,1,cost,'settled');
   assert.equal(await settleBoundQuoteDraft(a,f.quote,f.selection,f.operationId,false),'released');await check(f,1,cost,'settled');
   console.log('PASS late refund/invalidation preserves claimed expense despite credit release; no new fake send');
  }
  {
   const f=await funded();await sendOn(f,ctl,'lease initial');const before=stats.sends,g=gate();
   const first=g.hold(async tx=>{
    await tx.unsafe('UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton');
    await tx.unsafe("UPDATE public.provider_reply_budgets SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE operation_id=$1",[f.operationId]);
   });await g.entered;const second=fail(sendOn({...f,attemptId:randomUUID()},b,'expired run'));
   try{await blocked('lease expiry before claim');}finally{g.resume();}
   await first;assert.equal(await second,true);assert.equal(stats.sends,before);await check(f,1,cost,'settled');
   console.log('PASS waiting attempt cannot reuse expired run lease');
  }
  {
   const f=await funded();await sendOn(f,ctl,'before first text');const before=stats.sends,g=gate();
   const first=g.hold(tx=>settleBoundQuoteDraft(tx,f.quote,f.selection,f.operationId,true));await g.entered;
   const second=fail(sendOn({...f,attemptId:randomUUID()},b,'post-finalization tool'));
   try{await blocked('first-text finalization before claim');}finally{g.resume();}
   assert.equal(await first,'delivered');assert.equal(await second,true);assert.equal(stats.sends,before);await check(f,1,cost,'settled');
   console.log('PASS exact bound finalization before claim: waiting continuation fails closed');
  }
  {
   const f=await funded(),before=stats.sends,g=gate(true);
   const first=fail(sendOn(f,g.sql,'rollback same body'));await g.entered;
   const second=sendOn(f,b,'rollback same body');
   try{await blocked('wire claim atomic rollback');}finally{g.resume();}
   assert.equal(await first,true);assert.equal((await second).status,200);assert.equal(stats.sends,before+1);
   await check(f,1,cost,'settled');console.log('PASS rollback removes claim/run/attempt; waiting same identity records once');
  }
  {
   const f=await funded(),before=stats.sends,g=gate();
   const lost:BillingSql={unsafe:a.unsafe,async begin<T>(fn:(tx:CreditsSql)=>Promise<T>):Promise<T>{await g.hold(fn);throw Error('lost commit ack');}};
   const first=fail(sendOn(f,lost,'lost acknowledgement'));await g.entered;
   const second=fail(sendOn(f,b,'lost acknowledgement'));
   try{await blocked('lost wire claim acknowledgement');}finally{g.resume();}
   assert.equal(await first,true);assert.equal(await second,true);assert.equal(stats.sends,before);await check(f,1,cost,'held');
   assert.equal(await fail(sendOn({...f,attemptId:randomUUID()},b,'fresh retry')),true);await check(f,1,cost,'held');
   console.log('PASS lost acknowledgment retains exact native hold and claim; no fake generation/retry');
  }
  console.log('9/9 independent PostgreSQL actual synthetic-wire/ledger races; no real provider or cash');
 }finally{await Promise.all(clients.map(c=>c.end({timeout:2})));}
}
async function main(){
 const [bin,earned,wire]=process.argv.slice(2);
 if(process.argv.length!==5||!bin||!path.isAbsolute(bin)||!earned||!wire)throw Error('Supply absolute PostgreSQL bin directory + exact pinned #270 checkout. No DSN.');
 for(const n of ['initdb','pg_ctl','postgres'])fs.accessSync(path.join(bin,n),fs.constants.X_OK);
 const root=fs.mkdtempSync('/tmp/syllo-future-wire-pg-'),data=path.join(root,'data'),socket=path.join(root,'socket');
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
