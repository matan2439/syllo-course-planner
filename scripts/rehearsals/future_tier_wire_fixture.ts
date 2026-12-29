/** Shared original #265 wire/ledger synthetic test fixture. Exact pinned dependencies.
 * PGlite and independent private PostgreSQL, never real provider. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {prepareFutureEarnedFixture,type EarnedFixtureDb} from './future_tier_earned_fixture';
import {createSyntheticFutureWire,type SyntheticWireDeps} from '../../api/billing/future_tier_wire_draft';
export async function prepareFutureWireFixture(db:EarnedFixtureDb,earned:string,wire:string){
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
  const results:unknown[]=[];const stats={sends:0};
  function session(id:Id,overrides:Partial<SyntheticWireDeps>={},tokens=80000){
   return createSyntheticFutureWire({sql:db.sql,id,readRevenue:readCurrentRevenue,originalFactory:createOpenAIResponsesWireDeps,
    countProjection:tokenCountPayload,rateVersion:rate,syntheticCount:()=>tokens,onClaim:r=>results.push(r),
    syntheticGenerate:async b=>{stats.sends++;return {model:'gpt-6-sol',service_tier:'default',status:'completed',
      usage:{input_tokens:tokens,output_tokens:b.max_output_tokens,input_tokens_details:{cached_tokens:0}}};},...overrides});
  }
  async function send(s:ReturnType<typeof session>,body:ReturnType<typeof payload>,countBody=body){
   await s.count(tokenCountPayload(countBody));
   return s.send(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  }
 return {fixture,funded,session,send,payload,stats,results,tokenCountPayload,url};
}
