/** Synthetic-only integration check using the exact pinned #265 SQL, not a
 * merged branch. Run with node --import tsx ... /tmp/006_provider_budget.sql.
 * The source digest must match #265 at 95395e0; no DB DSN is accepted.
 */
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { ALL_BILLING,createBillingDb,migration } from '../../tests/api/helpers/billing_db';
import { applyCreditTransaction,reserveCredits,finalizeCredits } from '../../api/ai/credits';
import { DurableRevenueEvidenceStore } from '../../api/billing/durable_revenue_evidence';
import { rehearseBoundRun,rehearseBoundAttempt } from '../../api/billing/provider_binding_rehearsal';
import { processPaddleEvent } from '../../api/billing/process_event';

const PIN='8931b7a21fbdf72e0423c0c41870df4d28e06452bef589e62d2ac7a4a8fc94fa';
const cost='300000000',price='pri_'+'2'.padStart(26,'0');
const denied=(reason:string)=>({state:'refused',reason}), yes={state:'recorded'};
async function main(){
  if(process.argv.length!==3)throw new Error('Pass the locally extracted pinned draft SQL file only.');
  const source=fs.readFileSync(process.argv[2]);
  assert.equal(createHash('sha256').update(source).digest('hex'),PIN,'Exact #265 schema required');
  const db=await createBillingDb(ALL_BILLING);
  try{
    await db.pg.exec('CREATE ROLE service_role NOLOGIN BYPASSRLS');
    for (const text of [source.toString('utf8'),...['001_draft.sql','002_exposure_rehearsal_draft.sql','003_provider_binding_rehearsal_draft.sql']
      .map(f=>migration('revenue_evidence/'+f))]){
      await db.pg.exec(text);await db.pg.exec(text);
    }
    let serial=0;
    async function fixture({max=cost,model='gpt-6-sol'}={}){
      const userId=await db.newUser(),n=++serial,txn='txn_'+String(n).padStart(26,'0');
      const {id:paymentId}=await db.one<{id:string}>(`INSERT INTO payments(user_id,environment,package_id,package_version,
        credits_purchased,paddle_price_id,paddle_transaction_id,currency,amount_total,refunded_amount,checkout_state,terms)
        VALUES($1,'production','credits_small',2,10,$2,$3,'ILS',4500,0,'completed','{}') RETURNING id::text`,[userId,price,txn]);
      const grant=await applyCreditTransaction(db.sql,{userId,delta:10,kind:'purchase',reference:'synthetic:'+paymentId});
      const {id:lotId}=await db.one<{id:string}>('SELECT id::text FROM credit_lots WHERE grant_transaction_id=$1',[grant.transactionId]);
      await db.pg.query('UPDATE credit_lots SET payment_id=$2 WHERE id=$1',[lotId,paymentId]);
      await db.pg.query('UPDATE payments SET lot_id=$2 WHERE id=$1',[paymentId,lotId]);
      await db.pg.query(`INSERT INTO revenue_evidence_private.exposure_rehearsal_budgets
        (payment_id,max_total_nano_usd,max_operation_nano_usd,minimum_remainder_nano_usd)
        VALUES($1,500000000,$2,8000000000)`,[paymentId,max]);
      const config={environment:'production' as const,apiBase:'https://api.paddle.com',apiKey:'pdl_live_fixture_only'};
      const tx={id:txn,status:'completed',currency_code:'ILS',updated_at:new Date(Date.now()-1000).toISOString(),
        custom_data:{syllo_payment_id:paymentId},items:[{price:{id:price},quantity:1}],
        details:{totals:{currency_code:'ILS',subtotal:'5000',discount:'1000',tax:'500',total:'4500',grand_total:'4500',
          grand_total_tax:'500',credit:'0',credit_to_balance:'0',balance:'0'},
          payout_totals:{currency_code:'USD',subtotal:'1500',discount:'300',tax:'150',total:'1350',grand_total:'1350',
          grand_total_tax:'150',credit:'0',credit_to_balance:'0',balance:'0',fee:'90',earnings:'1110'},
          adjusted_totals:null,adjusted_payout_totals:null}};
      const observation=await new DurableRevenueEvidenceStore(db.sql).observe(paymentId,config,
        (async(url:string)=>{
          const p=new URL(url).pathname;assert.ok(p==='/adjustments'||p==='/transactions/'+txn);
          return new Response(JSON.stringify(p==='/adjustments'?
            {data:[],meta:{pagination:{per_page:50,next:config.apiBase+'/adjustments',has_more:false,estimated_total:0}}}:
            {data:tx}),{status:200});
        }) as unknown as typeof fetch);
      assert.equal(observation.state,'known');
      const operationId='linked:'+paymentId,runId=randomUUID();
      assert.equal((await reserveCredits(db.sql,{userId,operationId,credits:1,endpoint:'conversation',provider:'openai',model})).status,'applied');
      const id={userId,operationId,runId};
      const attempt=()=>({...id,attemptId:randomUUID(),inputTokens:1000,requestedOutput:1024});
      const open=()=>rehearseBoundRun(db.sql,id);
      const snapshot=()=>db.one<{
        reserved:string;holds:string;bindings:string;runs:string;attempts:string
      }>(`SELECT reserved_nano_usd::text AS reserved,
        (SELECT count(*) FROM revenue_evidence_private.exposure_rehearsal_holds h WHERE h.payment_id=$1)::text AS holds,
        (SELECT count(*) FROM revenue_evidence_private.provider_run_rehearsal_bindings b WHERE b.payment_id=$1)::text AS bindings,
        (SELECT count(*) FROM public.provider_reply_budgets b WHERE b.operation_id=$2)::text AS runs,
        (SELECT count(*) FROM public.provider_reply_attempts a WHERE a.operation_id=$2)::text AS attempts
        FROM revenue_evidence_private.exposure_rehearsal_budgets WHERE payment_id=$1`,[paymentId,operationId]);
      const refund=()=>processPaddleEvent({sql:db.sql,environment:'production',source:'webhook'},
        {event_id:'evt_fixture_'+paymentId,event_type:'adjustment.created',occurred_at:new Date().toISOString(),
          data:{id:'adj_'+String(n).padStart(26,'0'),action:'refund',type:'full',status:'approved',transaction_id:txn,
            currency_code:'ILS',totals:{total:'4500',currency_code:'ILS'}}});
      return {id,attempt,open,snapshot,refund,paymentId,lotId};
    }
    const blank={reserved:'0',holds:'0',bindings:'0',runs:'0',attempts:'0'};
    const linked={reserved:cost,holds:'1',bindings:'1',runs:'1',attempts:'0'};
    const count=(n:number)=>({...linked,attempts:String(n)});
    // No policy row on installed drafts.
    {
      const f=await fixture();assert.deepEqual(await f.open(),denied('POLICY_UNAVAILABLE'));
      assert.deepEqual(await f.snapshot(),blank);
      console.log('PASS: missing policy, no cross-ledger side effects');
    }
    await db.pg.query(`INSERT INTO provider_budget_policy(singleton,enabled,payment_environment,operation_limit_nano_usd,
      account_exposure_limit_nano_usd,global_exposure_limit_nano_usd,global_total_limit_nano_usd)
      VALUES(true,true,'production',300000000,9000000000,9000000000,9000000000)`);
    // Amount comes from policy, can't be lowered by caller.
    {
      const f=await fixture({max:'299999999'});
      assert.deepEqual(await f.open(),denied('EXPOSURE_EXHAUSTED'));assert.deepEqual(await f.snapshot(),blank);
      console.log('PASS: exact whole-operation limit, insufficient earned cap rejected');
    }
    // #270 can record hold but #265 refuses model: all three journals rollback.
    {
      const f=await fixture({model:'not-authorized'});
      assert.deepEqual(await f.open(),denied('PROVIDER_RUN_REFUSED'));assert.deepEqual(await f.snapshot(),blank);
      console.log('PASS: provider open refusal rolls back earned hold');
    }
    {
      const f=await fixture();
      await db.pg.exec('ALTER TABLE revenue_evidence_private.provider_run_rehearsal_bindings ADD CONSTRAINT forced_binding_failure CHECK(false) NOT VALID');
      try{assert.deepEqual(await f.open(),denied('DATABASE_UNAVAILABLE'));assert.deepEqual(await f.snapshot(),blank);}
      finally{await db.pg.exec('ALTER TABLE revenue_evidence_private.provider_run_rehearsal_bindings DROP CONSTRAINT forced_binding_failure');}
      console.log('PASS: actual binding insert failure rolls back both earned hold and provider run');
    }
    {
      const f=await fixture();
      assert.equal((await db.one<any>('SELECT public.open_provider_reply_run($1,$2,$3) AS status',
        [f.id.userId,f.id.operationId,f.id.runId])).status,'opened');
      assert.deepEqual(await rehearseBoundAttempt(db.sql,f.attempt()),denied('BINDING_MISMATCH'));
      assert.deepEqual(await f.snapshot(),{...blank,runs:'1'});
      console.log('PASS: standalone unlinked provider run is denied by bridge');
    }
    {
      const f=await fixture();assert.deepEqual(await f.open(),yes);assert.deepEqual(await f.snapshot(),linked);
      const row=await db.one<any>(`SELECT x.account_key=public.provider_budget_key($1::uuid) AS owner,
        x.run_id::text,x.lot_id::text,x.payment_id::text,x.limit_nano_usd::text,x.rate_version
        FROM revenue_evidence_private.provider_run_rehearsal_bindings x WHERE operation_id=$2`,[f.id.userId,f.id.operationId]);
      assert.deepEqual(row,{owner:true,run_id:f.id.runId,lot_id:f.lotId,payment_id:f.paymentId,limit_nano_usd:cost,
        rate_version:'sol-standard-2026-12-27-cushion-v1'});
      assert.deepEqual(await f.open(),denied('DUPLICATE'));assert.deepEqual(await f.snapshot(),linked);
      const a=f.attempt();
      assert.deepEqual(await rehearseBoundAttempt(db.sql,{...a,userId:await db.newUser()}),denied('BINDING_MISMATCH'));
      assert.deepEqual(await rehearseBoundAttempt(db.sql,{...a,runId:randomUUID()}),denied('BINDING_MISMATCH'));
      assert.deepEqual(await rehearseBoundAttempt(db.sql,{...a,operationId:'unknown'}),denied('BINDING_MISMATCH'));
      assert.deepEqual(await f.snapshot(),linked);
      assert.deepEqual(await rehearseBoundAttempt(db.sql,a),yes);assert.deepEqual(await f.snapshot(),count(1));
      assert.equal((await db.one<any>(`SELECT status FROM public.settle_provider_reply_attempt($1,$2,$3,$4,'gpt-6-sol','default',1000,100,0,'completed')`,
        [a.userId,a.operationId,a.runId,a.attemptId])).status,'settled');
      assert.equal((await finalizeCredits(db.sql,f.id.operationId)).status,'applied');
      assert.deepEqual(await rehearseBoundAttempt(db.sql,f.attempt()),yes);assert.deepEqual(await f.snapshot(),count(2));
      console.log('PASS: immutable owner/run/lot/payment bound; exact per-attempt guard and post-delivery continuation');
    }
    {
      const f=await fixture();assert.deepEqual(await f.open(),yes);
      // No provider request occurs when current relational backing is mismatched.
      await db.pg.query('UPDATE payments SET lot_id=NULL WHERE id=$1',[f.paymentId]);
      assert.deepEqual(await rehearseBoundAttempt(db.sql,f.attempt()),denied('BINDING_MISMATCH'));
      assert.deepEqual(await f.snapshot(),linked);
      console.log('PASS: changed lot identity refuses attempt; hold remains');
    }
    {
      const f=await fixture();assert.deepEqual(await f.open(),yes);
      await db.pg.query('UPDATE provider_budget_policy SET operation_limit_nano_usd=299999999 WHERE singleton');
      assert.deepEqual(await rehearseBoundAttempt(db.sql,f.attempt()),denied('BINDING_MISMATCH'));
      assert.deepEqual(await f.snapshot(),linked);
      await db.pg.query('UPDATE provider_budget_policy SET operation_limit_nano_usd=300000000 WHERE singleton');
      console.log('PASS: changed policy operation bound refuses stale binding');
    }
    {
      const f=await fixture();assert.deepEqual(await f.open(),yes);const a=f.attempt();
      assert.deepEqual(await rehearseBoundAttempt(db.sql,a),yes);
      assert.equal((await db.one<any>('SELECT public.mark_provider_reply_uncertain($1,$2,$3,$4) AS status',
        [a.userId,a.operationId,a.runId,a.attemptId])).status,'uncertain');
      assert.deepEqual(await rehearseBoundAttempt(db.sql,f.attempt()),denied('PROVIDER_ATTEMPT_REFUSED'));
      assert.deepEqual(await f.snapshot(),count(1));
      console.log('PASS: uncertain attempt keeps full earned hold and blocks additional attempt');
    }
    {
      const f=await fixture();assert.deepEqual(await f.open(),yes);
      assert.equal(await f.refund(),'processed');
      assert.equal((await rehearseBoundAttempt(db.sql,f.attempt())).state,'refused');
      assert.deepEqual(await f.snapshot(),linked);
      console.log('PASS: actual synthetic refund denies attempt, never releases earned exposure');
    }
    console.log('10/10 offline pinned cross-draft linkage scenarios passed. No dispatch capability.');
  }finally{await db.pg.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
