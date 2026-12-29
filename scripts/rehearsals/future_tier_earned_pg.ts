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
import {prepareFutureEarnedFixture,type EarnedFixtureDb} from './future_tier_earned_fixture';
import {ALL_BILLING,migration} from '../../tests/api/helpers/billing_db';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
type Connection=ReturnType<typeof postgres>;
function adapter(c:Connection):BillingSql{
 return {unsafe:async(q,p)=>Array.from(await c.unsafe(q,[...(p??[])] as any[])),
  begin:<T>(fn:(tx:CreditsSql)=>Promise<T>)=>c.begin(tx=>fn({unsafe:async(q,p)=>Array.from(await tx.unsafe(q,[...(p??[])] as any[]))})) as unknown as Promise<T>};
}
async function run(socket:string,port:number,deps:string){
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
  const {fixture,cash,quote,run,opCount,held,digest}=await prepareFutureEarnedFixture(db,deps);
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
  async function state(f:Awaited<ReturnType<typeof fixture>>,expected:number,exposure:string,count:number){
   assert.equal((await lotSummary(inspect,f.user))[0].reserved,expected);
   assert.equal(await held(f),exposure);
   assert.equal(await opCount(f),count);
   const r=await inspect.unsafe('SELECT COALESCE(sum(reserved_nano_usd),0)::text AS sum FROM revenue_evidence_private.exposure_rehearsal_holds WHERE payment_id=$1',[f.grant.paymentId]);
   assert.equal(r[0].sum,exposure);
  }
  // Both distinct quotes have sufficient prepaid credits. The exact same
  // payment's remaining CASH, not the credit quantity, denies the waiter.
  {
   const f=await fixture();await cash(f);
   const q1=await quote(f),q2=await quote(f),g=gate();
   const first=run(q1,g.sql);await g.entered;
   const second=run(q2,b);
   try{await blocked('competing cash remainder');}finally{g.resume();}
   assert.deepEqual(await first,{state:'recorded_accounting_only'});
   assert.deepEqual(await second,{state:'refused',reason:'EXPOSURE_EXHAUSTED'});
   await state(f,2,'500000000',1);
   assert.equal((await inspect.unsafe('SELECT 1 FROM tier_quote_rehearsal.bindings WHERE quote_id=$1',[q2.quote.id])).length,0);
   console.log('PASS same-lot cash remainder: waiting distinct quote rolls back without consuming credits');
  }
  // Distinct payment/lot receipt allocations race on the unique transfer
  // identity. Reusing identical bank transfer across users is not pooling.
  {
   const f=await fixture(),other=await fixture(),g=gate(),transfer=digest(randomUUID());
   const first=g.hold(tx=>cash(f,'1250000000',transfer,false,tx));await g.entered;
   const second=b.begin(tx=>cash(other,'1250000000',transfer,false,tx)).then(()=>false,e=>/unique|duplicate/i.test(String(e)));
   try{await blocked('duplicate cash transfer');}finally{g.resume();}
   await first;assert.equal(await second,true);
   assert.equal((await inspect.unsafe('SELECT payment_id FROM revenue_evidence_private.future_cash_receipts WHERE transfer_digest=$1',[transfer])).length,1);
   assert.equal((await run(await quote(f),a)).state,'recorded_accounting_only');
   assert.deepEqual(await run(await quote(other),b),{state:'refused',reason:'UNKNOWN_SETTLED_CASH'});
   await state(f,2,'500000000',1);await state(other,0,'0',0);
   console.log('PASS distinct payment/lot duplicate settlement identity cannot authorize second allocation');
  }
  // Pause exact shared transaction after reservation and exposure insertion;
  // rollback first, then another independent backend may reserve same quote.
  {
   const f=await fixture();await cash(f);const q=await quote(f),g=gate(true);
   const first=run(q,g.sql);await g.entered;
   const second=run({...q,operationId:randomUUID()},b);
   try{await blocked('full atomic rollback');}finally{g.resume();}
   assert.deepEqual(await first,{state:'refused',reason:'DATABASE_OR_ACK_UNCERTAIN'});
   assert.deepEqual(await second,{state:'recorded_accounting_only'});
   await state(f,2,'500000000',1);
   assert.equal((await inspect.unsafe('SELECT 1 FROM ai_operations WHERE operation_id=$1',[q.operationId])).length,0);
   assert.equal((await inspect.unsafe('SELECT 1 FROM revenue_evidence_private.future_earned_bindings WHERE operation_id=$1',[q.operationId])).length,0);
   console.log('PASS rollback removes entire reservation/exposure pair; waiting independent backend records once');
  }
  // Cash invalidation acquires payment lock without modifying payment row.
  // Fresh READ COMMITTED statements after wait must observe the invalidation.
  {
   const f=await fixture();await cash(f);const q=await quote(f),g=gate();
   const first=g.hold(tx=>tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.grant.paymentId]));
   await g.entered;const second=run(q,b);
   try{await blocked('cash invalidation first');}finally{g.resume();}
   await first;assert.deepEqual(await second,{state:'refused',reason:'UNKNOWN_SETTLED_CASH'});
   await state(f,0,'0',0);
   console.log('PASS lock-only cash invalidation first; waiting operation sees fresh evidence and rolls back');
  }
  // Ordinary refund ordering, before reserve.
  {
   const f=await fixture();await cash(f);const q=await quote(f),g=gate();
   const first=g.hold(async tx=>{
    await tx.unsafe('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[f.grant.paymentId]);
    await tx.unsafe("SELECT * FROM revoke_lot_credits($1,NULL,'refund','fixture-first-refund',true,'{}')",[f.grant.lotId]);
   });await g.entered;
   const second=run(q,b);
   try{await blocked('refund first');}finally{g.resume();}
   await first;assert.equal((await second).state,'refused');await state(f,0,'0',0);
   console.log('PASS refund first denies both credit and exposure reservation');
  }
  // Admission first then waiting invalidation/refund: after commit the old
  // accounting hold must persist even after release/revocation, new quotes deny.
  {
   const f=await fixture();await cash(f);const q=await quote(f),later=await quote(f),g=gate();
   const first=run(q,g.sql);await g.entered;
   const second=b.begin(async tx=>{
    await tx.unsafe('INSERT INTO revenue_evidence_private.future_cash_invalidations(payment_id) VALUES($1)',[f.grant.paymentId]);
    await tx.unsafe('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[f.grant.paymentId]);
    await tx.unsafe("SELECT * FROM revoke_lot_credits($1,NULL,'refund','fixture-late-refund',true,'{}')",[f.grant.lotId]);
   });
   try{await blocked('late invalidation/refund');}finally{g.resume();}
   assert.deepEqual(await first,{state:'recorded_accounting_only'});await second;
   await state(f,2,'500000000',1);
   assert.equal((await run(later,b)).state,'refused');
   assert.equal(await settleBoundQuoteDraft(a,q.quote,q.selection,q.operationId,false),'released');
   await state(f,0,'500000000',1);
   assert.equal((await lotSummary(inspect,f.user))[0].revoked,15);
   console.log('PASS late invalidation/refund preserves old exposure despite credit release and blocks new claims');
  }
  // Lost commit acknowledgment: retain both domains; waiting same quote
  // cannot acquire a second accounting hold. No provider authority exists.
  {
   const f=await fixture();await cash(f);const q=await quote(f),g=gate();
   const lost:BillingSql={unsafe:a.unsafe,async begin<T>(fn:(tx:CreditsSql)=>Promise<T>):Promise<T>{
    await g.hold(fn);throw Error('lost commit acknowledgment');
   }};
   const first=run(q,lost);await g.entered;
   const second=run({...q,operationId:randomUUID()},b);
   try{await blocked('lost commit acknowledgement');}finally{g.resume();}
   assert.deepEqual(await first,{state:'refused',reason:'DATABASE_OR_ACK_UNCERTAIN'});
   assert.equal((await second).state,'refused');
   await state(f,2,'500000000',1);
   assert.equal((await inspect.unsafe('SELECT 1 FROM revenue_evidence_private.future_earned_bindings WHERE operation_id=$1',[q.operationId])).length,1);
   console.log('PASS lost commit acknowledgment retains exact hold and denies replay');
  }
  console.log('7/7 independent private PostgreSQL combined-ledger races; no real settlement, provider or hosted database');
 }finally{await Promise.all(clients.map(c=>c.end({timeout:2})));}
}
async function main(){
 const bin=process.argv[2],deps=process.argv[3];
 if(process.argv.length!==4||!bin||!path.isAbsolute(bin)||!deps)throw Error('Supply absolute PostgreSQL bin directory + exact pinned #270 checkout. No DSN.');
 for(const n of ['initdb','pg_ctl','postgres'])fs.accessSync(path.join(bin,n),fs.constants.X_OK);
 const root=fs.mkdtempSync('/tmp/syllo-future-earned-pg-'),data=path.join(root,'data'),socket=path.join(root,'socket');
 fs.mkdirSync(socket,{mode:0o700});
 const env={PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C',LC_ALL:'C',HOME:root,LD_LIBRARY_PATH:path.resolve(bin,'..','lib')};
 const cmd=(name:string,args:string[])=>execFileSync(path.join(bin,name),args,{env,timeout:30000,stdio:'pipe'});
 let started=false;
 try{
  cmd('initdb',['-D',data,'--username=syllo_rehearsal','--auth=trust','--locale=C','--encoding=UTF8']);
  const port=55439;
  cmd('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-h '' -k '${socket}' -p ${port} -c unix_socket_permissions=0700`,'-w','start']);
  started=true;await run(socket,port,deps);
 }finally{
  try{if(started||fs.existsSync(path.join(data,'postmaster.pid')))cmd('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}
  finally{fs.rmSync(root,{recursive:true,force:true});}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
