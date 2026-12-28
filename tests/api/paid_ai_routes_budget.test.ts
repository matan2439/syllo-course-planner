import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { ALL_BILLING, createBillingDb, type BillingDb } from './helpers/billing_db';
import { applyCreditTransaction, getCreditBalance } from '../../api/ai/credits';
import type { MeteringDeps } from '../../api/ai/metering';
import { SOL_LIMITS, tokenCountPayload } from '../../api/ai/agent/response_budget';
import { preferenceDigest } from '../../api/ai/apply_runtime';

// Real handlers, installed SDK, metering and provider SQL; only synthetic
// authenticated owner, DB and raw fetch are injected.
let mockMeterDeps: MeteringDeps;
jest.mock('../../api/ai/metering',()=>{
  const actual=jest.requireActual('../../api/ai/metering');
  return {...actual,openMeteredOperation:(req:unknown,res:unknown,opts:unknown)=>
    actual.openMeteredOperation(req,res,opts,mockMeterDeps)};
});
import courseHandler from '../../api/ai/course-planner';
import { createConversationHandler } from '../../api/ai/conversation';
import { openMeteredOperation, withMeteredProviderClient } from '../../api/ai/metering';

let db:BillingDb;
const env={...process.env};
beforeAll(async()=>{db=await createBillingDb([...ALL_BILLING,'billing/006_provider_budget_draft.sql']);},60_000);
afterAll(async()=>{await db?.pg.close();process.env=env;});
beforeEach(async()=>{
  process.env.OPENAI_API_KEY='sk-test-not-real';
  process.env.AI_AGENT_MODEL=SOL_LIMITS.model;
  process.env.AI_AGENT_TRACING='true';
  delete process.env.AI_DEV_MODE;
  jest.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unexpected unguarded network'));
  await db.pg.exec(`DELETE FROM provider_reply_attempts; DELETE FROM provider_reply_budgets; DELETE FROM provider_budget_policy;
    INSERT INTO provider_budget_policy(enabled,payment_environment,operation_limit_nano_usd,account_exposure_limit_nano_usd,
      global_exposure_limit_nano_usd,global_total_limit_nano_usd) VALUES(true,'sandbox',300000000,600000000,1000000000,2000000000);`);
});
afterEach(()=>jest.restoreAllMocks());

async function paidUser(){
  const userId=await db.newUser();
  const grant=await applyCreditTransaction(db.sql,{userId,delta:3,kind:'purchase',reference:'synthetic:'+randomUUID()});
  const lot=await db.one<{id:string}>('SELECT id FROM credit_lots WHERE grant_transaction_id=$1',[grant.transactionId]);
  const p=await db.one<{id:string}>(`INSERT INTO payments(environment,user_id,package_id,package_version,credits_purchased,
    paddle_price_id,paddle_transaction_id,checkout_state,amount_total,currency,lot_id,terms)
    VALUES('sandbox',$1,'synthetic',1,3,'synthetic','synthetic:'||$2,'completed',1000,'USD',$3,'{}'::jsonb) RETURNING id`,[userId,randomUUID(),lot.id]);
  await db.pg.query('UPDATE credit_lots SET payment_id=$1 WHERE id=$2',[p.id,lot.id]);
  return userId;
}

const programId='mechanical_engineering_2027';
const prefs={max_weekly_hours:22,disallowed_course_ids:[]};
function route(kind:'conversation'|'course-planner',userId:string,firstText?:()=>void) {
  const res:any=Object.assign(new EventEmitter(),{
    statusCode:200,headers:{} as Record<string,unknown>,chunks:[] as string[],body:undefined as unknown,ended:false,
    status(code:number){this.statusCode=code;return this;},
    json(body:unknown){this.body=body;return this;},
    setHeader(name:string,value:unknown){this.headers[name]=value;},
    getHeader(name:string){return this.headers[name];},
    write(chunk:string){this.chunks.push(chunk); if(chunk.includes('בדיקה'))firstText?.();return true;},
    end(){this.ended=true;return this;},
  });
  const handler=kind==='course-planner'?courseHandler:createConversationHandler({
    loadBoard:async()=>null, resolveOwner:async()=>({ownerId:userId} as any),
    loadAcademicContext:async()=>({ownerId:userId,programId,digest:'as_4',personalStatus:{},planContext:{},preferences:prefs,updatedAt:1}),
    sessionStore:null,
  });
  const body=kind==='course-planner'
    ?{message:'מה לומדים?',program_id:programId,session_token:randomUUID(),plan_context:{semesters:[]}}
    :{program_id:programId,session_token:randomUUID(),board_version:null,academic_status_digest:'as_4',preference_digest:preferenceDigest(prefs),transcript:[{role:'user',text:'מה לומדים?'}]};
  return {res,run:()=>handler({method:'POST',headers:{accept:'application/x-ndjson'},body} as any,res)};
}
const msg=(id:string,text:string)=>({id,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]});
const providerResponse=(id:string,output:unknown[])=>({id,object:'response',created_at:1,model:SOL_LIMITS.model,service_tier:'default',status:'completed',output,
  usage:{input_tokens:4000,output_tokens:500,total_tokens:4500,input_tokens_details:{cached_tokens:3000},output_tokens_details:{reasoning_tokens:25}}});
const messageEvents=(m:ReturnType<typeof msg>)=>[
  {type:'response.output_item.added',output_index:0,item:{...m,status:'in_progress',content:[]}},
  {type:'response.content_part.added',item_id:m.id,output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}},
  {type:'response.output_text.delta',item_id:m.id,output_index:0,content_index:0,delta:m.content[0].text},
  {type:'response.output_text.done',item_id:m.id,output_index:0,content_index:0,text:m.content[0].text},
  {type:'response.output_item.done',output_index:0,item:m},
];
const encode=(events:Record<string,unknown>[],offset=0)=>new TextEncoder().encode(events.map((e,i)=>
  `event: ${e.type}\ndata: ${JSON.stringify({...e,sequence_number:i+offset})}\n\n`).join(''));
const sse=(events:Record<string,unknown>[])=>new Response(encode(events),{headers:{'content-type':'text/event-stream'}});
const states=async()=>await db.rows('SELECT state FROM provider_reply_attempts ORDER BY created_at');
const opState=async(user:string)=>await db.one('SELECT state,endpoint FROM ai_operations WHERE user_id=$1',[user]);

test.each(['conversation','course-planner'] as const)('%s real handler: first streamed text consumes actual credit, tool continuation settles and closes',async kind=>{
  const user=await paidUser();
  const a=msg('m1','בדיקה'), b=msg('m2','תשובה סופית');
  const call={type:'function_call',id:'fc1',call_id:'call1',name:'get_student_context',arguments:'{}',status:'completed'};
  const first=providerResponse('r1',[a,call]),second=providerResponse('r2',[b]);
  const streams=[
    [{type:'response.created',response:{...first,status:'in_progress',output:[],usage:null}},...messageEvents(a),
      {type:'response.output_item.added',output_index:1,item:{...call,status:'in_progress',arguments:''}},
      {type:'response.function_call_arguments.delta',item_id:call.id,output_index:1,delta:'{}'},
      {type:'response.function_call_arguments.done',item_id:call.id,output_index:1,arguments:'{}'},
      {type:'response.output_item.done',output_index:1,item:call},{type:'response.completed',response:first}],
    [{type:'response.created',response:{...second,status:'in_progress',output:[],usage:null}},...messageEvents(b),{type:'response.completed',response:second}],
  ];
  let finish!:()=>void;
  const textDelivered=new Promise<void>(r=>{finish=r;});
  let sends=0;
  const counts:unknown[]=[];
  const wire=jest.fn(async(url,opts)=>{
    const payload=JSON.parse(opts.body);
    if(url.endsWith('/input_tokens')){
      counts.push(payload);
      expect(await states()).toEqual(sends===0?[]:[{state:'settled'}]);
      return Response.json({object:'response.input_tokens',input_tokens:4000});
    }
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(tokenCountPayload(payload)).toEqual(counts[sends]);
    expect(await states()).toEqual(sends===0?[{state:'held'}]:[{state:'settled'},{state:'held'}]);
    if(sends===1) expect(await opState(user)).toEqual({state:'delivered',endpoint:kind});
    const events=streams[sends++];
    if(sends===1) return new Response(new ReadableStream({
      start(c){c.enqueue(encode(events.slice(0,4)));void textDelivered.then(()=>{c.enqueue(encode(events.slice(4),4));c.close();});},
    }),{headers:{'content-type':'text/event-stream'}});
    return sse(events);
  });
  mockMeterDeps={sql:()=>db.sql,verifyUser:async()=>user,deployed:()=>true,providerWire:wire};
  const r=route(kind,user,finish);
  await r.run();
  expect(r.res.chunks.join('')).toContain('תשובה סופית');
  expect(sends).toBe(2);
  expect(wire).toHaveBeenCalledTimes(4);
  expect(await states()).toEqual([{state:'settled'},{state:'settled'}]);
  expect(await getCreditBalance(db.sql,user)).toBe(2);
  expect(await db.one('SELECT closed_at IS NOT NULL AS closed FROM provider_reply_budgets')).toEqual({closed:true});
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test.each((['conversation','course-planner'] as const).flatMap(kind=>
  (['disabled','no policy','denied hold','unknown hold','empty','unknown usage'] as const).map(mode=>[kind,mode] as const)))(
  '%s fails closed for %s, returns undelivered credit and never bypasses guard',async(kind,mode)=>{
    const user=await paidUser();
    if(mode==='disabled')await db.pg.exec('UPDATE provider_budget_policy SET enabled=false');
    if(mode==='no policy')await db.pg.exec('DELETE FROM provider_budget_policy');
    if(mode==='denied hold')await db.pg.exec('UPDATE provider_budget_policy SET operation_limit_nano_usd=1000');
    const wire=jest.fn(async(_url:unknown)=>{
      if(String(_url).endsWith('/input_tokens'))return Response.json({object:'response.input_tokens',input_tokens:4000});
      const result=providerResponse('r',[]);
      return sse([{type:'response.completed',response:mode==='unknown usage'?{...result,usage:null}:result}]);
    });
    const sql=mode==='unknown hold'?{unsafe:async(q:string,p?:unknown[])=>{
      const rows=await db.sql.unsafe(q,p);
      if(q.includes('reserve_provider_reply_attempt'))throw new Error('lost authorization acknowledgment');
      return rows;
    }}:db.sql;
    mockMeterDeps={sql:()=>sql,verifyUser:async()=>user,deployed:()=>true,providerWire:wire};
    const r=route(kind,user);
    await r.run();
    expect(await getCreditBalance(db.sql,user)).toBe(3);
    expect(await opState(user)).toEqual({state:'released',endpoint:kind});
    expect(wire).toHaveBeenCalledTimes(mode==='disabled'||mode==='no policy'?0:mode==='unknown hold'||mode==='denied hold'?1:2);
    expect(await states()).toEqual(mode==='unknown usage'||mode==='unknown hold'?[{state:'uncertain'}]:mode==='empty'?[{state:'settled'}]:[]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

test('a copied/fabricated meter is not a paid or developer capability',async()=>{
  const user=await paidUser();
  mockMeterDeps={sql:()=>db.sql,verifyUser:async()=>user,deployed:()=>true,providerWire:jest.fn()};
  const meter=await openMeteredOperation({headers:{}},{setHeader:()=>{},getHeader:()=>undefined} as never,{endpoint:'conversation',model:SOL_LIMITS.model});
  if('refused' in meter)throw new Error('fixture rejected');
  const execute=jest.fn();
  for(const funding of ['credits','exempt','unmetered_dev'] as const){
    await expect(withMeteredProviderClient({...meter,funding},SOL_LIMITS.model,execute)).rejects.toThrow('Provider scope unavailable');
  }
  expect(execute).not.toHaveBeenCalled();
  await meter.release();
});

test('existing authenticated developer exemption is the only non-durable account scope; no network invoked',async()=>{
  const user=await db.newUser();
  await db.pg.query('UPDATE profiles SET billing_exempt=true WHERE id=$1',[user]);
  mockMeterDeps={sql:()=>db.sql,verifyUser:async()=>user,deployed:()=>true,providerWire:jest.fn()};
  const meter=await openMeteredOperation({headers:{}},{setHeader:()=>{},getHeader:()=>undefined} as never,{endpoint:'conversation',model:SOL_LIMITS.model});
  if('refused' in meter)throw new Error('fixture rejected');
  expect(meter.funding).toBe('exempt');
  const execute=jest.fn(async(_client:unknown)=>'mock');
  expect(await withMeteredProviderClient(meter,SOL_LIMITS.model,execute)).toBe('mock');
  expect(execute).toHaveBeenCalledWith(undefined);
  await expect(withMeteredProviderClient(meter,SOL_LIMITS.model,execute)).rejects.toThrow('Provider scope unavailable');
  await meter.release();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});


test.each(['conversation','course-planner'] as const)('%s disconnect while generation pending retains hold and returns undelivered credit',async kind=>{
  const user=await paidUser();
  const r=route(kind,user);
  const wire=jest.fn(async(url,opts)=>{
    if(url.endsWith('/input_tokens')) return Response.json({object:'response.input_tokens',input_tokens:4000});
    expect(await states()).toEqual([{state:'held'}]);
    // Simulate the client connection's close event while awaiting first byte.
    return new Promise<Response>((_resolve,reject)=>{
      opts.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
      r.res.emit('close');
    });
  });
  mockMeterDeps={sql:()=>db.sql,verifyUser:async()=>user,deployed:()=>true,providerWire:wire};
  await r.run();
  expect(wire).toHaveBeenCalledTimes(2);
  expect(await states()).toEqual([{state:'uncertain'}]);
  expect(await opState(user)).toEqual({state:'released',endpoint:kind});
  expect(await getCreditBalance(db.sql,user)).toBe(3);
  expect(await db.one('SELECT closed_at IS NOT NULL AS closed FROM provider_reply_budgets')).toEqual({closed:true});
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
