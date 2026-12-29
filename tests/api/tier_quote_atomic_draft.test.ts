/** Uses real billing schema + review-only draft in isolated PGlite, one connection. */
jest.mock('../../api/ai/agent/course_advisor', () => ({streamCourseAdvisor:jest.fn()}));
jest.mock('../../api/ai/metering', () => ({
  ...jest.requireActual('../../api/ai/metering'),
  openMeteredOperation:jest.fn(async()=>({refused:'unavailable'})),
}));
import courseHandler from '../../api/ai/course-planner';
import {createConversationHandler} from '../../api/ai/conversation';
import {openMeteredOperation} from '../../api/ai/metering';
import {streamCourseAdvisor} from '../../api/ai/agent/course_advisor';
import {createFutureTierRehearsalMeter,type DraftMeterDeps} from '../../api/billing/tier_quote_meter_draft';

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { ALL_BILLING,createBillingDb,type BillingDb } from './helpers/billing_db';
import { applyCreditTransaction,reserveCredits,finalizeCredits,releaseCredits,getCreditBalance,lotSummary } from '../../api/ai/credits';
import { createDraftQuote,DRAFT_TIER_POLICY,DRAFT_TIERS,DRAFT_ACTIONS,type DraftGrant,type DraftQuote,type ServerSelection,type Tier,type Action } from '../../api/billing/tier_quote_draft';
import { reserveBoundQuoteDraft,settleBoundQuoteDraft } from '../../api/billing/tier_quote_atomic_adapter_draft';

let db:BillingDb;
const v=DRAFT_TIER_POLICY;
const provider='openai',model='gpt-6-sol',service='default';
const digest='a'.repeat(64);
const migration=fs.readFileSync(path.join(__dirname,'../../scripts/rehearsals/tier_quote_atomic_draft.sql'),'utf8');
beforeAll(async()=>{
 db=await createBillingDb(ALL_BILLING);
 await db.pg.exec(migration); await db.pg.exec(migration);
 await db.pg.query('INSERT INTO tier_quote_rehearsal.policies(version,provider,model,service_tier,cap_per_credit,max_quote_age) VALUES($1,$2,$3,$4,$5,300)',[v,provider,model,service,250000000]);
 for(const t of Object.values(DRAFT_TIERS)) await db.pg.query('INSERT INTO tier_quote_rehearsal.packages VALUES($1,$2,3,$3,$4)',[v,t.packageId,t.rank,t.balance]);
 for(const [mode,a] of Object.entries(DRAFT_ACTIONS)) await db.pg.query('INSERT INTO tier_quote_rehearsal.actions VALUES($1,$2,$3,$4,$5)',[v,mode,a.endpoint,DRAFT_TIERS[a.tier].rank,a.credits]);
},60000);
afterAll(async()=>{await db?.pg.close()});
const enable=()=>db.pg.query('UPDATE tier_quote_rehearsal.policies SET enabled=true WHERE version=$1',[v]);

async function fixture(tier:Tier='semester',owner?:string) {
 const user=owner??await db.newUser();
 const t=DRAFT_TIERS[tier];
 const transaction=await applyCreditTransaction(db.sql,{userId:user,kind:'purchase',delta:t.balance,reference:randomUUID()});
 const l=await db.one<any>('SELECT id FROM credit_lots WHERE grant_transaction_id=$1',[transaction.transactionId]);
 const payment=await db.one<any>(`INSERT INTO payments(environment,user_id,package_id,package_version,credits_purchased,paddle_price_id,
 paddle_transaction_id,currency,amount_total,checkout_state,lot_id,terms) VALUES('production',$1,$2,3,$3,'fixture_price',$4,'USD',999,'completed',$5,'{}') RETURNING id`,
 [user,t.packageId,t.balance,randomUUID(),l.id]);
 await db.pg.query('UPDATE credit_lots SET payment_id=$1 WHERE id=$2',[payment.id,l.id]);
 await db.pg.query('INSERT INTO tier_quote_rehearsal.grants VALUES($1,$2,$3,$4,$5,3)',[l.id,payment.id,user,v,t.packageId]);
 const grant:DraftGrant={lotId:String(l.id),paymentId:String(payment.id),ownerId:user,linkedPaymentOwnerId:user,linkedPaymentLotId:String(l.id),
 rightsVersion:v,packageId:t.packageId,tier,sourceClass:'purchased',environment:'production',paidAndEligible:true,availableCredits:t.balance};
 return {user,grant};
}
async function quote(f:Awaited<ReturnType<typeof fixture>>,mode:Action='semester_plan',expired=false){
 const selection:ServerSelection={verifiedOwnerId:f.user,endpoint:DRAFT_ACTIONS[mode].endpoint,requestedMode:mode,requestDigest:digest};
 const result=createDraftQuote(selection,[f.grant],randomUUID(),Date.now());
 if(!result.ok)throw new Error(result.reason);
 const q=result.value;
 await db.pg.query(`INSERT INTO tier_quote_rehearsal.quotes(quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,digest,provider,model,service_tier,burn,cap,issued_at,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp()-make_interval(secs=>$14),clock_timestamp()+make_interval(secs=>$15))`,
 [q.id,q.ownerId,q.lotId,q.paymentId,q.policy,q.mode,q.endpoint,q.requestDigest,provider,model,service,q.credits,q.maxProviderNanoUsd,expired?60:1,expired?-1:240]);
 return {q,selection};
}
const reserve=(q:DraftQuote,s:ServerSelection,op:string)=>reserveBoundQuoteDraft(db.sql,q,s,op,provider,model,service);
const settle=(q:DraftQuote,s:ServerSelection,op:string,d:boolean)=>settleBoundQuoteDraft(db.sql,q,s,op,d);

test('disabled policy refuses even a valid quote without any ledger mutation',async()=>{
 const f=await fixture();const {q,selection}=await quote(f);
 expect(await reserve(q,selection,'disabled')).toBe('denied');
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,consumed:0,unused:15});
 expect(await db.rows('SELECT 1 FROM ai_operations WHERE operation_id=$1',['disabled'])).toEqual([]);
 await enable();
});
test('exact verified single eligible lot; preserve older paid rights and bind quote/version/route/burn/cap',async()=>{
 const user=await db.newUser();
 await applyCreditTransaction(db.sql,{userId:user,kind:'purchase',delta:1,reference:'legacy-preserved'});
 const old=(await lotSummary(db.sql,user))[0];
 const f=await fixture('semester',user);const {q,selection}=await quote(f);
 expect(await reserve(q,selection,'bound')).toBe('reserved_accounting_only');
 expect(await db.rows('SELECT lot_id::text,amount FROM ai_operation_lots WHERE operation_id=$1',['bound']))
  .toEqual([{lot_id:f.grant.lotId,amount:2}]);
 expect(await db.one<any>('SELECT quote_id,version,mode,endpoint,burn,cap::text FROM tier_quote_rehearsal.bindings WHERE operation_id=$1',['bound']))
  .toMatchObject({quote_id:q.id,version:v,mode:'semester_plan',endpoint:'conversation',burn:2,cap:'500000000'});
 expect((await lotSummary(db.sql,user)).find(l=>l.lotId===old.lotId)).toMatchObject({reserved:0,unused:1});
 await expect(db.pg.query('UPDATE tier_quote_rehearsal.bindings SET cap=1 WHERE operation_id=$1',['bound'])).rejects.toThrow(/immutable/);
 expect(await reserve(q,selection,'new-op-same-quote')).toBe('denied');
 expect(await reserve({...q,credits:3},selection,'bound')).toBe('denied');
 expect(await reserve(q,{...selection,endpoint:'course-planner'},'bound')).toBe('denied');
 const second=await quote(f);
 expect(await reserve(second.q,second.selection,'bound')).toBe('denied');
 expect(await settle(q,{...selection,requestDigest:'b'.repeat(64)},'bound',true)).toBe('denied');
 await expect(finalizeCredits(db.sql,'bound')).rejects.toThrow(/bound settlement/);
 expect(await settle(q,selection,'bound',true)).toBe('delivered');
 expect(await settle(q,selection,'bound',true)).toBe('already_settled');
 expect(await settle(q,selection,'bound',false)).toBe('already_settled');
 expect(await getCreditBalance(db.sql,user)).toBe(14);
 expect((await lotSummary(db.sql,user)).find(l=>l.lotId===old.lotId)).toMatchObject({unused:1,consumed:0});
 expect((await lotSummary(db.sql,user)).find(l=>l.lotId===f.grant.lotId)).toMatchObject({unused:13,consumed:2,reserved:0});
 // Existing paid right still usable through old endpoint/ledger.
 expect((await reserveCredits(db.sql,{userId:user,operationId:'legacy-op',credits:1,endpoint:'conversation'})).status).toBe('applied');
 expect((await finalizeCredits(db.sql,'legacy-op')).status).toBe('applied');
 expect((await lotSummary(db.sql,user)).find(l=>l.lotId===old.lotId)).toMatchObject({consumed:1,unused:0});
});
test('stale, forged owner/amount/cap/mode/route/digest and wrong payment links fail closed',async()=>{
 const f=await fixture();const {q,selection}=await quote(f);
 const other=await db.newUser();
 for(const s of [{...selection,verifiedOwnerId:other},{...selection,requestedMode:'degree_plan'},
 { ...selection,endpoint:'course-planner'},{...selection,requestDigest:'b'.repeat(64)}]) expect(await reserve(q,s,randomUUID())).toBe('denied');
 expect(await reserve({...q,credits:1},selection,randomUUID())).toBe('denied');
 expect(await reserve({...q,maxProviderNanoUsd:1},selection,randomUUID())).toBe('denied');
 expect(await reserveBoundQuoteDraft(db.sql,q,selection,randomUUID(),provider,'unapproved-model',service)).toBe('denied');
 const stale=await quote(f,'semester_plan',true);expect(await reserve(stale.q,stale.selection,randomUUID())).toBe('denied');
 await db.pg.query('UPDATE payments SET lot_id=NULL WHERE id=$1',[f.grant.paymentId]);
 expect(await reserve(q,selection,randomUUID())).toBe('denied');
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,consumed:0});
});
test('lower tier and stale policy amount cannot escalate even through forged stored quote',async()=>{
 const f=await fixture('basic');
 const {q,selection}=await quote(f,'course_advice');
 await expect(db.pg.query('UPDATE tier_quote_rehearsal.quotes SET mode=$1,endpoint=$2,burn=3,cap=750000000 WHERE quote_id=$3',['degree_plan','conversation',q.id])).rejects.toThrow(/immutable/);
 // A mistakenly issued future quote is still checked against the real grant.
 await db.pg.query(`INSERT INTO tier_quote_rehearsal.quotes(quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,digest,provider,model,service_tier,burn,cap,issued_at,expires_at)
 SELECT 'forged',owner_id,lot_id,payment_id,version,'degree_plan','conversation',digest,provider,model,service_tier,3,750000000,issued_at,expires_at FROM tier_quote_rehearsal.quotes WHERE quote_id=$1`,[q.id]);
 expect(await reserve({...q,id:'forged',credits:3,maxProviderNanoUsd:750000000},{...selection,requestedMode:'degree_plan',endpoint:'conversation'},'forged-tier')).toBe('denied');
 const s=await fixture();const valid=await quote(s);
 await db.pg.query('UPDATE tier_quote_rehearsal.actions SET burn=3 WHERE version=$1 AND mode=$2',[v,'semester_plan']);
 try{expect(await reserve(valid.q,valid.selection,'stale-config')).toBe('denied');}
 finally{await db.pg.query('UPDATE tier_quote_rehearsal.actions SET burn=2 WHERE version=$1 AND mode=$2',[v,'semester_plan']);}
});
test('one selected eligible lot cannot pool with another purchased lot, even with enough account balance',async()=>{
 const f=await fixture(),other=await fixture('semester',f.user);
 // Fill all but one credit in the selected lot via actual bound reservations.
 for(let i=0;i<7;i++){const t=await quote(f);expect(await reserve(t.q,t.selection,'fill-'+i)).toBe('reserved_accounting_only');}
 const t=await quote(f);
 expect(await reserve(t.q,t.selection,'split-attempt')).toBe('insufficient');
 expect((await lotSummary(db.sql,f.user)).find(l=>l.lotId===other.grant.lotId)).toMatchObject({reserved:0,unused:15});
});
test('competing quotes under actual account row lock cannot overdraw; PGlite interleaves one connection',async()=>{
 const f=await fixture();const qs=await Promise.all(Array.from({length:8},()=>quote(f)));
 const result=await Promise.all(qs.map((t,i)=>reserve(t.q,t.selection,'race-'+i)));
 expect(result.filter(s=>s==='reserved_accounting_only')).toHaveLength(7);
 expect(result.filter(s=>s==='insufficient')).toHaveLength(1);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:14,unused:1});
 const common=await fixture();const t=await quote(common);
 const duplicate=await Promise.all([reserve(t.q,t.selection,'same1'),reserve(t.q,t.selection,'same2')]);
 expect(duplicate.sort()).toEqual(['denied','reserved_accounting_only']);
 expect((await lotSummary(db.sql,common.user))[0]).toMatchObject({reserved:2,unused:13});
});
test('rollback restores quote use, lot and account; release idempotent, no debit or duplicate finalize',async()=>{
 const f=await fixture(),{q,selection}=await quote(f);
 await expect(db.sql.begin(async tx=>{
  expect(await reserveBoundQuoteDraft(tx,q,selection,'rollback',provider,model,service)).toBe('reserved_accounting_only');
  throw new Error('forced transaction rollback');
 })).rejects.toThrow('forced transaction rollback');
 expect(await db.rows('SELECT 1 FROM ai_operations WHERE operation_id=$1',['rollback'])).toEqual([]);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,unused:15});
 expect(await reserve(q,selection,'rollback')).toBe('reserved_accounting_only');
 expect(await settle(q,selection,'rollback',false)).toBe('released');
 expect(await settle(q,selection,'rollback',false)).toBe('already_settled');
 expect(await settle(q,selection,'rollback',true)).toBe('denied');
 expect(await reserve(q,selection,'retry-released-quote')).toBe('denied');
 expect(await getCreditBalance(db.sql,f.user)).toBe(15);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,consumed:0,unused:15});
});
test('legacy direct reserve/debit cannot touch new tier lot; authenticated cannot invoke private draft',async()=>{
 const f=await fixture();
 await expect(reserveCredits(db.sql,{userId:f.user,operationId:'legacy-bypass',credits:1,endpoint:'conversation'})).rejects.toThrow(/bound quote/);
 await expect(applyCreditTransaction(db.sql,{userId:f.user,delta:-1,kind:'ai_usage',reference:'direct-bypass'})).rejects.toThrow(/bound settlement/);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,consumed:0,unused:15});
 expect(await db.rows("SELECT 1 FROM ai_operations WHERE operation_id='legacy-bypass'")).toEqual([]);
 const {q,selection}=await quote(f);
 await expect(db.asClient(f.user,()=>reserve(q,selection,'client-bypass'))).rejects.toThrow(/permission denied/);
});
test('refund pending hold uses existing revocation semantics; released credits revoked rather than returned',async()=>{
 const f=await fixture(),{q,selection}=await quote(f);
 expect(await reserve(q,selection,'refund-hold')).toBe('reserved_accounting_only');
 await db.pg.query("SELECT * FROM revoke_lot_credits($1,NULL,'refund','refund-bound',true,'{}')",[f.grant.lotId]);
 expect(await settle(q,selection,'refund-hold',false)).toBe('released');
 expect(await getCreditBalance(db.sql,f.user)).toBe(0);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({revoked:15,reserved:0,unused:0,consumed:0});
});

// Actual controller entry-point tests, not a simulated provider transport.
// No paid model may be constructed or invoked; the model object is a stub and
// both agent dispatch callsites are spies. Never install this adapter.
const runAgent=jest.fn();
function mockReply(){
 return {statusCode:200,body:undefined as unknown,
  status(code:number){this.statusCode=code;return this;},
  json(body:unknown){this.body=body;return this;},setHeader(){}};
}
async function throughController(
 f:Awaited<ReturnType<typeof fixture>>, t:Awaited<ReturnType<typeof quote>>,
 endpoint: 'conversation'|'course-planner', overrides:Partial<DraftMeterDeps>={},
 raw:Record<string,unknown>={},
){
 const onUncertain=jest.fn();
 const adapter=createFutureTierRehearsalMeter({rehearseAccountingOnly:true,sql:db.sql,
  verifyUser:async()=>f.user,trustedContext:async()=>({quote:t.q,selection:t.selection}),onUncertain,...overrides});
 const session_token=randomUUID(),program_id='mechanical_engineering_2027';
 const req={method:'POST',headers:{accept:'application/x-ndjson'},body:endpoint==='conversation'
   ?{program_id,session_token,board_version:null,academic_status_digest:'as_4',preference_digest:'pref_4',transcript:[{role:'user',text:'Synthetic'}],...raw}
   :{program_id,session_token,message:'Synthetic',plan_context:{semesters:[]},...raw}};
 const res=mockReply(),old={...process.env};
 try{
   process.env.VERCEL_ENV='production';process.env.AI_AGENT_MODEL=model;
   process.env.OPENAI_API_KEY='synthetic-no-network';
   delete process.env.AI_DEV_MODE; delete process.env.AI_BYPASS_QUOTA;
   runAgent.mockClear();jest.mocked(streamCourseAdvisor).mockClear();
   jest.mocked(openMeteredOperation).mockImplementation(adapter);
   if(endpoint==='conversation')await createConversationHandler({
       resolveModel:()=>({model:{} as any,name:model}),openMeter:adapter,runAgent:runAgent as any,
   })(req as any,res as any);
   else await courseHandler(req as any,res as any);
   expect(runAgent).not.toHaveBeenCalled();
   expect(streamCourseAdvisor).not.toHaveBeenCalled();
 }finally{process.env=old;}
 return {res,onUncertain};
}

test.each(['conversation','course-planner'] as const)('actual %s controller refuses accounting-only reservation, releases exact unstarted lot without debit',async(endpoint)=>{
 const f=await fixture(),t=await quote(f,endpoint==='conversation'?'semester_plan':'course_advice');
 const r=await throughController(f,t,endpoint);
 expect(r.res.statusCode).toBe(503);expect(r.onUncertain).not.toHaveBeenCalled();
 expect(await db.rows(`SELECT o.state,o.credits,b.mode,b.endpoint,b.lot_id::text,b.payment_id::text
    FROM ai_operations o JOIN tier_quote_rehearsal.bindings b USING(operation_id) WHERE b.quote_id=$1`,[t.q.id]))
   .toEqual([{state:'released',credits:t.q.credits,mode:t.q.mode,endpoint,lot_id:t.q.lotId,payment_id:t.q.paymentId}]);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,consumed:0,unused:15});
 expect((await throughController(f,t,endpoint)).res.statusCode).toBe(503);
 expect(await db.rows('SELECT 1 FROM tier_quote_rehearsal.bindings WHERE quote_id=$1',[t.q.id])).toHaveLength(1);
});
test('actual controller default off, unknown context, owner mismatch, forged lot, mode, route and stale quote deny before provider or debit',async()=>{
 const f=await fixture(),t=await quote(f),other=await fixture(),expired=await quote(f,'semester_plan',true);
 const cases: [typeof t,Partial<DraftMeterDeps>][]=[
  [t,{rehearseAccountingOnly:undefined}],
  [t,{trustedContext:async()=>null}],
  [t,{verifyUser:async()=>other.user}],
  [{...t,q:{...t.q,lotId:other.grant.lotId}},{}],
  [{...t,q:{...t.q,paymentId:other.grant.paymentId}},{}],
  [{...t,selection:{...t.selection,requestedMode:'degree_scenario'}},{}],
  [expired,{}],
 ];
 for(const [context,overrides] of cases)expect((await throughController(f,context,'conversation',overrides)).res.statusCode).toBe(503);
 expect((await throughController(f,t,'course-planner')).res.statusCode).toBe(503);
 expect((await throughController(f,t,'course-planner',{trustedContext:async()=>null},{mode:'course_advice',quote_id:t.q.id})).res.statusCode).toBe(503);
 expect(await db.rows('SELECT 1 FROM tier_quote_rehearsal.bindings WHERE owner_id=$1',[f.user])).toEqual([]);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:0,consumed:0,unused:15});
});
test.each(['reserve','release'] as const)('actual controller lost %s acknowledgement retains uncertainty and never retries provider or reservation',async(phase)=>{
 const f=await fixture(),t=await quote(f);
 const sql={unsafe:async(q:string,p?:readonly unknown[])=>{
   const rows=await db.sql.unsafe(q,p);
   if(q.includes(phase==='reserve'?'reserve_bound_quote':'settle_bound_quote'))throw Error('lost ack after commit');
   return rows;
 }};
 const r=await throughController(f,t,'conversation',{sql});
 expect(r.res.statusCode).toBe(503);expect(r.onUncertain).toHaveBeenCalledTimes(1);
 const [op,uncertainPhase]=r.onUncertain.mock.calls[0];expect(uncertainPhase).toBe(phase);
 expect(await db.rows('SELECT operation_id,state FROM ai_operations WHERE operation_id=$1',[op])).toEqual([{operation_id:op,state:phase==='reserve'?'reserved':'released'}]);
 expect((await lotSummary(db.sql,f.user))[0]).toMatchObject({reserved:phase==='reserve'?2:0,consumed:0,unused:phase==='reserve'?13:15});
 expect((await throughController(f,t,'conversation')).res.statusCode).toBe(503);
 expect(await db.rows('SELECT 1 FROM tier_quote_rehearsal.bindings WHERE quote_id=$1',[t.q.id])).toHaveLength(1);
});
