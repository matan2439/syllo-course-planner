/** Opt-in real PostgreSQL rehearsal of the unmounted exposure draft.
 * Creates a fresh temporary database, private Unix socket only. No DSN,
 * production data, real Paddle or provider transport is accepted.
 * Run: node --import tsx scripts/rehearsals/payment-exposure-pg.ts /absolute/path/to/PG/bin
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { applyCreditTransaction, reserveCredits, type BillingSql, type CreditsSql } from '../../api/ai/credits';
import { DurableRevenueEvidenceStore } from '../../api/billing/durable_revenue_evidence';
import { rehearseEarnedBacking } from '../../api/billing/earned_backing_rehearsal';
import { processPaddleEvent } from '../../api/billing/process_event';

const COST = '300000000', CAP = '500000000', PRICE = 'pri_' + '2'.padStart(26, '0');
const migration = (name: string) => fs.readFileSync(path.resolve(__dirname, '..', 'migrations', name), 'utf8');
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Connection = ReturnType<typeof postgres>;
function adapter(connection: Connection): BillingSql {
  return {
    unsafe: async (q, p) => Array.from(await connection.unsafe(q, [...(p ?? [])] as any[])),
    begin: <T>(fn: (tx: CreditsSql) => Promise<T>) => connection.begin(tx => fn({
      unsafe: async (q, p) => Array.from(await tx.unsafe(q, [...(p ?? [])] as any[])),
    })) as unknown as Promise<T>,
  };
}
// Pause after a REAL transaction callback runs but before COMMIT.
function pauseCommit(sql: BillingSql) {
  let ready!: () => void, resume!: () => void;
  const entered = new Promise<void>(r => { ready = r; });
  const release = new Promise<void>(r => { resume = r; });
  const gated: BillingSql = {
    unsafe: sql.unsafe,
    begin: fn => sql.begin(async tx => {
      try { const value = await fn(tx); ready(); await release; return value; }
      catch (e) { ready(); throw e; }
    }),
  };
  return { gated, entered, resume };
}

async function run(socket: string, port: number) {
  const open = () => postgres({ host: socket, path: path.join(socket, '.s.PGSQL.' + port), port,
    database: 'postgres', username: 'syllo_rehearsal', password: '', ssl: false, max: 1, prepare: false,
    connect_timeout: 5, connection: { statement_timeout: 15000, application_name: 'syllo-offline' }, onnotice: () => {} });
  const clients = Array.from({ length: 4 }, open);
  const [ctl, a, b, inspect] = clients.map(adapter);
  try {
    const [version] = await ctl.unsafe('SELECT version(), inet_server_addr() IS NULL AS unix_socket');
    assert.equal(version.unix_socket, true); console.log(version.version);
    const pids = await Promise.all(clients.map(async c => Number((await c.unsafe('SELECT pg_backend_pid() AS pid'))[0].pid)));
    assert.equal(new Set(pids).size, 4); console.log('Distinct backend PIDs:', pids.join(', '));
    await ctl.unsafe(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      GRANT USAGE ON SCHEMA auth,public TO anon,authenticated;`);
    await ctl.unsafe(migration('auth/001_profiles.sql'));
    for (const name of ['billing/001_credits.sql','billing/002_credit_lots.sql','billing/003_payments.sql',
      'billing/004_billing_ops.sql','billing/005_billing_closeout.sql','revenue_evidence/001_draft.sql',
      'revenue_evidence/002_exposure_rehearsal_draft.sql']) {
      await ctl.unsafe(migration(name)); await ctl.unsafe(migration(name));
    }
    let serial = 0;
    async function fixture() {
      const userId = randomUUID(), n = ++serial, txn = 'txn_' + String(n).padStart(26, '0');
      await ctl.unsafe('INSERT INTO auth.users(id,email) VALUES($1,$2)', [userId, userId + '@test.invalid']);
      const [row] = await ctl.unsafe(`INSERT INTO payments(user_id,environment,package_id,package_version,
        credits_purchased,paddle_price_id,paddle_transaction_id,currency,amount_total,refunded_amount,checkout_state,terms)
        VALUES($1,'production','credits_small',2,10,$2,$3,'ILS',4500,0,'completed','{}') RETURNING id::text`, [userId,PRICE,txn]);
      const paymentId = String(row.id);
      const grant = await applyCreditTransaction(ctl, { userId, delta: 10, kind: 'purchase', reference: 'offline:' + paymentId });
      const [lot] = await ctl.unsafe('SELECT id::text FROM credit_lots WHERE grant_transaction_id=$1',[grant.transactionId]);
      assert.ok(lot);
      await ctl.unsafe('UPDATE credit_lots SET payment_id=$2 WHERE id=$1',[lot.id,paymentId]);
      await ctl.unsafe('UPDATE payments SET lot_id=$2 WHERE id=$1',[paymentId,lot.id]);
      await ctl.unsafe(`INSERT INTO revenue_evidence_private.exposure_rehearsal_budgets
        (payment_id,max_total_nano_usd,max_operation_nano_usd,minimum_remainder_nano_usd)
        VALUES($1,$2,$3,8000000000)`,[paymentId,CAP,COST]);
      const config = { environment:'production' as const,apiBase:'https://api.paddle.com',apiKey:'pdl_live_synthetic_only' };
      const transaction = { id:txn,status:'completed',currency_code:'ILS',updated_at:new Date(Date.now()-1000).toISOString(),
        custom_data:{syllo_payment_id:paymentId},items:[{price:{id:PRICE},quantity:1}],
        details:{totals:{currency_code:'ILS',subtotal:'5000',discount:'1000',tax:'500',total:'4500',grand_total:'4500',
          grand_total_tax:'500',credit:'0',credit_to_balance:'0',balance:'0'},
          payout_totals:{currency_code:'USD',subtotal:'1500',discount:'300',tax:'150',total:'1350',grand_total:'1350',
          grand_total_tax:'150',credit:'0',credit_to_balance:'0',balance:'0',fee:'90',earnings:'1110'},
          adjusted_totals:null,adjusted_payout_totals:null}};
      const observe = (sql:BillingSql, failed=false) => new DurableRevenueEvidenceStore(sql).observe(paymentId,config,
        (async (url:string) => {
          const pathname=new URL(url).pathname; assert.ok(pathname==='/transactions/'+txn||pathname==='/adjustments');
          if(failed&&pathname==='/adjustments') return new Response('synthetic error',{status:503});
          return new Response(JSON.stringify(pathname==='/adjustments'?
            {data:[],meta:{pagination:{per_page:50,next:config.apiBase+'/adjustments',has_more:false,estimated_total:0}}}:
            {data:transaction}),{status:200});
        }) as unknown as typeof fetch);
      assert.equal((await observe(ctl)).state,'known');
      const op=async (label:string)=>{
        const operationId='offline:'+paymentId+':'+label;
        assert.equal((await reserveCredits(ctl,{userId,operationId,credits:1,endpoint:'conversation'})).status,'applied');
        return {userId,operationId,worstCaseNanoUsd:COST};
      };
      const totals=async()=> (await inspect.unsafe(`SELECT b.reserved_nano_usd::text AS reserved,
        COALESCE((SELECT sum(h.reserved_nano_usd) FROM revenue_evidence_private.exposure_rehearsal_holds h
          WHERE h.payment_id=b.payment_id),0)::text AS holds,
        (SELECT count(*) FROM revenue_evidence_private.exposure_rehearsal_holds h WHERE h.payment_id=b.payment_id)::text AS count
        FROM revenue_evidence_private.exposure_rehearsal_budgets b WHERE b.payment_id=$1`,[paymentId]))[0];
      const refund=(sql:BillingSql)=>processPaddleEvent({sql,environment:'production',source:'webhook'},{
        event_id:'evt_offline_'+paymentId,event_type:'adjustment.created',occurred_at:new Date().toISOString(),
        data:{id:'adj_'+String(n).padStart(26,'0'),action:'refund',type:'full',status:'approved',
          transaction_id:txn,currency_code:'ILS',totals:{total:'4500',currency_code:'ILS'}}});
      return {paymentId,op,totals,observe,refund};
    }
    async function blocked(i:number, allowed:number[]) {
      const until=Date.now()+6000;
      while(Date.now()<until) {
        const [r]=await inspect.unsafe('SELECT pg_blocking_pids($1::integer) AS pids',[pids[i]]);
        if((r.pids as number[]).map(Number).some(pid=>allowed.includes(pid))) return;
        await wait(25);
      }
      throw new Error('No actual lock wait for backend '+pids[i]);
    }
    const one={reserved:COST,holds:COST,count:'1'}, zero={reserved:'0',holds:'0',count:'0'};
    const deny=(reason:string)=>({state:'refused',reason});
    // Cap contenders genuinely queued behind a third backend.
    {
      const f=await fixture(), x=await f.op('a'), y=await f.op('b'), g=pauseCommit(ctl);
      const holder=g.gated.begin(tx=>tx.unsafe('SELECT id FROM payments WHERE id=$1 FOR UPDATE',[f.paymentId]));
      await g.entered;
      const attempts=[rehearseEarnedBacking(a,x),rehearseEarnedBacking(b,y)];
      try { await blocked(1,[pids[0],pids[2]]); await blocked(2,[pids[0],pids[1]]); } finally { g.resume(); }
      await holder;
      const result=await Promise.all(attempts);
      assert.equal(result.filter(r=>r.state==='recorded').length,1); assert.ok(result.some(r=>r.state==='refused'&&r.reason==='EXPOSURE_EXHAUSTED'));
      assert.deepEqual(await f.totals(),one); console.log('PASS: actual competing backends, one cap winner');
    }
    {
      const f=await fixture(), op=await f.op('same'), g=pauseCommit(a), first=rehearseEarnedBacking(g.gated,op);
      await g.entered;
      const second=rehearseEarnedBacking(b,op);
      try { await blocked(2,[pids[1]]); } finally { g.resume(); }
      assert.deepEqual(await first,{state:'recorded'}); assert.deepEqual(await second,deny('DUPLICATE'));
      assert.deepEqual(await f.totals(),one); console.log('PASS: concurrent duplicate exactly once');
    }
    {
      const f=await fixture(), op=await f.op('unknown'), g=pauseCommit(a);
      await b.unsafe("SET default_transaction_isolation='repeatable read'");
      const writer=f.observe(g.gated,true); await g.entered;
      const candidate=rehearseEarnedBacking(b,op);
      try { await blocked(2,[pids[1]]); } finally { g.resume(); }
      assert.equal((await writer).state,'unknown'); assert.deepEqual(await candidate,deny('UNKNOWN_BACKING'));
      await b.unsafe('RESET default_transaction_isolation'); assert.deepEqual(await f.totals(),zero);
      console.log('PASS: fresh snapshot sees lock-only writer commit invalidating prior revenue');
    }
    {
      const f=await fixture(), op=await f.op('refund-first'), g=pauseCommit(a), refund=f.refund(g.gated);
      await g.entered; const candidate=rehearseEarnedBacking(b,op);
      try { await blocked(2,[pids[1]]); } finally { g.resume(); }
      assert.equal(await refund,'processed'); assert.equal((await candidate).state,'refused'); assert.deepEqual(await f.totals(),zero);
      console.log('PASS: real adjustment processor refund first denies waiting backing');
    }
    {
      const f=await fixture(), op=await f.op('hold-first'), g=pauseCommit(a), candidate=rehearseEarnedBacking(g.gated,op);
      await g.entered; const refund=f.refund(b);
      try { await blocked(2,[pids[1]]); } finally { g.resume(); }
      assert.deepEqual(await candidate,{state:'recorded'}); assert.equal(await refund,'processed');
      assert.equal((await new DurableRevenueEvidenceStore(inspect).current(f.paymentId)).state,'unknown');
      assert.deepEqual(await f.totals(),one); console.log('PASS: backing first leaves immutable exposure after real refund');
    }
    {
      const f=await fixture(), op=await f.op('rollback');
      await ctl.unsafe('ALTER TABLE revenue_evidence_private.exposure_rehearsal_holds ADD CONSTRAINT forced_offline_insert_failure CHECK(false) NOT VALID');
      try { assert.deepEqual(await rehearseEarnedBacking(a,op),deny('DATABASE_UNAVAILABLE')); assert.deepEqual(await f.totals(),zero); }
      finally { await ctl.unsafe('ALTER TABLE revenue_evidence_private.exposure_rehearsal_holds DROP CONSTRAINT forced_offline_insert_failure'); }
      assert.deepEqual(await rehearseEarnedBacking(b,op),{state:'recorded'}); assert.deepEqual(await f.totals(),one);
      console.log('PASS: real SQL hold constraint failure rolls back counter');
    }
    {
      const f=await fixture(), op=await f.op('lost-ack'), later=await f.op('later');
      const lostAck:BillingSql={unsafe:a.unsafe,begin:async fn=>{await a.begin(fn);throw new Error('synthetic post-commit response loss');}};
      assert.deepEqual(await rehearseEarnedBacking(lostAck,op),deny('DATABASE_UNAVAILABLE'));
      assert.deepEqual(await f.totals(),one); assert.deepEqual(await rehearseEarnedBacking(b,op),deny('DUPLICATE'));
      assert.deepEqual(await rehearseEarnedBacking(b,later),deny('EXPOSURE_EXHAUSTED')); assert.deepEqual(await f.totals(),one);
      console.log('PASS: real committed hold survives simulated lost acknowledgement');
    }
    console.log('7/7 real PostgreSQL independent-session scenarios passed. No external calls.');
  } finally { await Promise.all(clients.map(c=>c.end({timeout:2}))); }
}

async function main() {
  const bin=process.argv[2];
  if(process.argv.length!==3||!bin||!path.isAbsolute(bin))throw new Error('Pass exactly one absolute PostgreSQL bin directory; no DSN accepted.');
  for(const name of ['initdb','pg_ctl','postgres'])fs.accessSync(path.join(bin,name),fs.constants.X_OK);
  const root=fs.mkdtempSync('/tmp/syllo-exposure-pg-'), data=path.join(root,'data'), socket=path.join(root,'socket');
  fs.mkdirSync(socket,{mode:0o700});
  // No inherited PG*, application or provider credentials.
  const env={PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C',LC_ALL:'C',HOME:root,LD_LIBRARY_PATH:path.resolve(bin,'..','lib')};
  const cmd=(name:string,args:string[])=>execFileSync(path.join(bin,name),args,{env,timeout:30000,stdio:'pipe'});
  let started=false;
  try {
    cmd('initdb',['-D',data,'--username=syllo_rehearsal','--auth=trust','--locale=C','--encoding=UTF8']);
    const port=55431;
    cmd('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-h '' -k '${socket}' -p ${port} -c unix_socket_permissions=0700`,'-w','start']);
    started=true; await run(socket,port);
  } catch(error) {
    const serverLog=path.join(root,'postgres.log');
    if(fs.existsSync(serverLog)) console.error(fs.readFileSync(serverLog,'utf8'));
    throw error;
  } finally {
    try { if(started||fs.existsSync(path.join(data,'postmaster.pid')))cmd('pg_ctl',['-D',data,'-m','immediate','-w','stop']); }
    finally { fs.rmSync(root,{recursive:true,force:true}); }
  }
}
main().catch(error=>{ console.error(error);process.exitCode=1; });
