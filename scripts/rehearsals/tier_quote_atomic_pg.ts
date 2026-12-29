/** Opt-in private Unix-socket cluster only. No DSN or provider configuration accepted. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { applyCreditTransaction, type BillingSql, type CreditsSql } from '../../api/ai/credits';
import { createDraftQuote, DRAFT_TIER_POLICY, type DraftGrant, type ServerSelection } from '../../api/billing/tier_quote_draft';
import { reserveBoundQuoteDraft } from '../../api/billing/tier_quote_atomic_adapter_draft';
const version=DRAFT_TIER_POLICY, provider='openai', model='gpt-6-sol', tier='default';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const migration=(name:string)=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
type Connection=ReturnType<typeof postgres>;
function adapter(c:Connection):BillingSql{
 return {unsafe:async(q,p)=>Array.from(await c.unsafe(q,[...(p??[])] as any[])),
  begin:<T>(fn:(tx:CreditsSql)=>Promise<T>)=>c.begin(tx=>fn({unsafe:async(q,p)=>Array.from(await tx.unsafe(q,[...(p??[])] as any[]))})) as unknown as Promise<T>};
}
async function run(socket:string,port:number) {
 const open=()=>postgres({host:socket,path:path.join(socket,'.s.PGSQL.'+port),port,database:'postgres',username:'syllo_rehearsal',
  password:'',ssl:false,max:1,prepare:false,connect_timeout:5,connection:{statement_timeout:15000},onnotice:()=>{}});
 const clients=Array.from({length:4},open);
 const [ctl,a,b,inspect]=clients.map(adapter);
 try{
  const pids=await Promise.all(clients.map(async c=>{
   const [r]=await c.unsafe('SELECT pg_backend_pid() pid,inet_server_addr() IS NULL unix_socket');assert.equal(r.unix_socket,true);return Number(r.pid);
  }));
  assert.equal(new Set(pids).size,4);console.log('Distinct private backend PIDs:',pids);
  await ctl.unsafe(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE SCHEMA auth;
   CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   GRANT USAGE ON SCHEMA auth,public TO anon,authenticated;`);
  await ctl.unsafe(migration('auth/001_profiles.sql'));
  for(const f of ['billing/001_credits.sql','billing/002_credit_lots.sql','billing/003_payments.sql','billing/004_billing_ops.sql','billing/005_billing_closeout.sql']){
   await ctl.unsafe(migration(f));await ctl.unsafe(migration(f));
  }
  const draft=fs.readFileSync(path.join(__dirname,'tier_quote_atomic_draft.sql'),'utf8');
  await ctl.unsafe(draft);await ctl.unsafe(draft);
  await ctl.unsafe('INSERT INTO tier_quote_rehearsal.policies VALUES($1,true,$2,$3,$4,250000000,300)',[version,provider,model,tier]);
  // Deliberately small synthetic allowance (not a commercial product).
  await ctl.unsafe("INSERT INTO tier_quote_rehearsal.packages VALUES($1,'credits_medium',3,2,2)",[version]);
  await ctl.unsafe("INSERT INTO tier_quote_rehearsal.actions VALUES($1,'semester_plan','conversation',2,2)",[version]);
  async function fixture(){
   const owner=randomUUID();
   await ctl.unsafe('INSERT INTO auth.users(id,email) VALUES($1,$2)',[owner,owner+'@test.invalid']);
   const grantTx=await applyCreditTransaction(ctl,{userId:owner,kind:'purchase',delta:2,reference:randomUUID()});
   const [lot]=await ctl.unsafe('SELECT id::text FROM credit_lots WHERE grant_transaction_id=$1',[grantTx.transactionId]);
   const [pay]=await ctl.unsafe(`INSERT INTO payments(environment,user_id,package_id,package_version,credits_purchased,paddle_price_id,
     paddle_transaction_id,currency,amount_total,checkout_state,lot_id,terms)
     VALUES('production',$1,'credits_medium',3,2,'fixture',$2,'USD',999,'completed',$3,'{}') RETURNING id::text`,[owner,randomUUID(),lot.id]);
   await ctl.unsafe('UPDATE credit_lots SET payment_id=$1 WHERE id=$2',[pay.id,lot.id]);
   await ctl.unsafe("INSERT INTO tier_quote_rehearsal.grants VALUES($1,$2,$3,$4,'credits_medium',3)",[lot.id,pay.id,owner,version]);
   const grant:DraftGrant={ownerId:owner,linkedPaymentOwnerId:owner,lotId:String(lot.id),linkedPaymentLotId:String(lot.id),paymentId:String(pay.id),
    tier:'semester',packageId:'credits_medium',rightsVersion:version,environment:'production',sourceClass:'purchased',paidAndEligible:true,availableCredits:2};
   const selection:ServerSelection={verifiedOwnerId:owner,endpoint:'conversation',requestedMode:'semester_plan',requestDigest:'a'.repeat(64)};
   const quote=async()=>{
    const q=createDraftQuote(selection,[grant],randomUUID(),Date.now());if(!q.ok)throw Error(q.reason);
    const x=q.value;
    await ctl.unsafe(`INSERT INTO tier_quote_rehearsal.quotes(quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,digest,provider,model,service_tier,burn,cap,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp()+interval '4 minutes')`,
     [x.id,x.ownerId,x.lotId,x.paymentId,x.policy,x.mode,x.endpoint,x.requestDigest,provider,model,tier,x.credits,x.maxProviderNanoUsd]);
    return x;
   };
   return {owner,selection,quote,lot:lot.id,payment:pay.id};
  }
  function gate(rollback=false){
   let ready!:()=>void,resume!:()=>void;
   const entered=new Promise<void>(r=>ready=r),release=new Promise<void>(r=>resume=r);
   const hold=async<T>(fn:(tx:CreditsSql)=>Promise<T>)=>a.begin(async tx=>{
    try{const result=await fn(tx);ready();await release;if(rollback)throw Error('fixture rollback');return result;}
    catch(error){ready();throw error;}
   });
   return {entered,resume,hold};
  }
  async function blocked(){
   const until=Date.now()+5000;
   while(Date.now()<until){
    const [r]=await inspect.unsafe('SELECT pg_blocking_pids($1::integer) pids',[pids[2]]);
    if((r.pids as number[]).map(Number).includes(pids[1]))return;
    await wait(25);
   }
   throw Error('no real blocking backend');
  }
  // Competing same-owner quotes: second backend waits and sees committed balance.
  {
   const f=await fixture(),q1=await f.quote(),q2=await f.quote(),g=gate();
   const first=g.hold(tx=>reserveBoundQuoteDraft(tx,q1,f.selection,'commit-first',provider,model,tier));
   await g.entered;
   const second=reserveBoundQuoteDraft(b,q2,f.selection,'commit-second',provider,model,tier);
   try{await blocked();}finally{g.resume();}
   assert.equal(await first,'reserved_accounting_only');assert.equal(await second,'insufficient');
   assert.equal(Number((await inspect.unsafe('SELECT credits_reserved FROM credit_lots WHERE id=$1',[f.lot]))[0].credits_reserved),2);
   console.log('PASS first commits: waiting second quote cannot overdraw');
  }
  // First rolls back; same quote usable by waiting second; no orphan binding.
  {
   const f=await fixture(),q=await f.quote(),g=gate(true);
   const first=g.hold(tx=>reserveBoundQuoteDraft(tx,q,f.selection,'rollback-first',provider,model,tier)).catch(e=>String(e));
   await g.entered;
   const second=reserveBoundQuoteDraft(b,q,f.selection,'rollback-second',provider,model,tier);
   try{await blocked();}finally{g.resume();}
   assert.match(String(await first),/fixture rollback/);assert.equal(await second,'reserved_accounting_only');
   assert.deepEqual(await inspect.unsafe('SELECT operation_id FROM tier_quote_rehearsal.bindings WHERE quote_id=$1',[q.id]),[{operation_id:'rollback-second'}]);
   assert.deepEqual(await inspect.unsafe("SELECT operation_id FROM ai_operations WHERE operation_id='rollback-first'"),[]);
   console.log('PASS rollback: waiting same quote succeeds exactly once, no orphan operation');
  }
  // Same quote with different operation IDs: fresh exact binding is single-use.
  {
   const f=await fixture(),q=await f.quote(),g=gate();
   const first=g.hold(tx=>reserveBoundQuoteDraft(tx,q,f.selection,'same-first',provider,model,tier));
   await g.entered;
   const second=reserveBoundQuoteDraft(b,q,f.selection,'same-second',provider,model,tier);
   try{await blocked();}finally{g.resume();}
   assert.equal(await first,'reserved_accounting_only');assert.equal(await second,'denied');
   console.log('PASS same quote: competing operation cannot reuse it');
  }
  // Refund state first commits while quote waits on payment lock.
  {
   const f=await fixture(),q=await f.quote(),g=gate();
   const refund=g.hold(async tx=>{await tx.unsafe('UPDATE payments SET refunded_amount=amount_total WHERE id=$1',[f.payment]);
    await tx.unsafe("SELECT * FROM revoke_lot_credits($1,NULL,'refund','pg-test-refund',true,'{}')",[f.lot]);});
   await g.entered;
   const second=reserveBoundQuoteDraft(b,q,f.selection,'refund-denied',provider,model,tier);
   try{await blocked();}finally{g.resume();}
   await refund;assert.equal(await second,'denied');
   assert.equal(Number((await inspect.unsafe('SELECT credits_revoked FROM credit_lots WHERE id=$1',[f.lot]))[0].credits_revoked),2);
   console.log('PASS refund first: waiting quote sees revoked funding and refuses');
  }
  console.log('4/4 real independent PostgreSQL reservation/race scenarios; no network or hosted DB.');
 }finally{await Promise.all(clients.map(c=>c.end({timeout:2})));}
}
async function main(){
 const bin=process.argv[2];
 if(process.argv.length!==3||!bin||!path.isAbsolute(bin))throw Error('Supply absolute PostgreSQL bin directory only; no DSN.');
 for(const n of ['initdb','pg_ctl','postgres'])fs.accessSync(path.join(bin,n),fs.constants.X_OK);
 const root=fs.mkdtempSync('/tmp/syllo-tier-pg-'),data=path.join(root,'data'),socket=path.join(root,'socket');
 fs.mkdirSync(socket,{mode:0o700});
 const env={PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C',LC_ALL:'C',HOME:root,LD_LIBRARY_PATH:path.resolve(bin,'..','lib')};
 const cmd=(name:string,args:string[])=>execFileSync(path.join(bin,name),args,{env,timeout:30000,stdio:'pipe'});
 let started=false;
 try{
  cmd('initdb',['-D',data,'--username=syllo_rehearsal','--auth=trust','--locale=C','--encoding=UTF8']);
  const port=55439;
  cmd('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-h '' -k '${socket}' -p ${port} -c unix_socket_permissions=0700`,'-w','start']);
  started=true;await run(socket,port);
 }finally{
  try{if(started||fs.existsSync(path.join(data,'postmaster.pid')))cmd('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}
  finally{fs.rmSync(root,{recursive:true,force:true});}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
