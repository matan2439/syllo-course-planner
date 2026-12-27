import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Agent, OpenAIProvider, Runner, tool } from '@openai/agents';
import { ALL_BILLING, createBillingDb, type BillingDb } from './helpers/billing_db';
import { applyCreditTransaction, reserveCredits, finalizeCredits, getCreditBalance } from '../../api/ai/credits';
import { createProviderBudgetStore } from '../../api/ai/agent/provider_budget_store';
import { withDurableResponsesClient } from '../../api/ai/agent/durable_responses_transport';
import { createOpenAIResponsesWireDeps } from '../../api/ai/agent/openai_wire_deps';
import { SOL_LIMITS, tokenCountPayload } from '../../api/ai/agent/response_budget';

let db: BillingDb;
beforeAll(async()=>{db=await createBillingDb([...ALL_BILLING,'billing/006_provider_budget_draft.sql']);},60_000);
afterAll(async()=>{await db?.pg.close();});
beforeEach(async()=>{
  await db.pg.exec(`DELETE FROM provider_reply_attempts; DELETE FROM provider_reply_budgets; DELETE FROM provider_budget_policy;
    INSERT INTO provider_budget_policy(enabled,payment_environment,operation_limit_nano_usd,account_exposure_limit_nano_usd,
      global_exposure_limit_nano_usd,global_total_limit_nano_usd) VALUES(true,'sandbox',300000000,600000000,1000000000,2000000000);`);
});

async function paidOperation() {
  const userId=await db.newUser(), operationId=randomUUID();
  const grant=await applyCreditTransaction(db.sql,{userId,delta:3,kind:'purchase',reference:'synthetic:'+randomUUID()});
  const lot=await db.one<{id:string}>('SELECT id FROM credit_lots WHERE grant_transaction_id=$1',[grant.transactionId]);
  const p=await db.one<{id:string}>(`INSERT INTO payments(environment,user_id,package_id,package_version,credits_purchased,
    paddle_price_id,paddle_transaction_id,checkout_state,amount_total,currency,lot_id,terms)
    VALUES('sandbox',$1,'synthetic',1,3,'synthetic','synthetic:'||$2,'completed',1000,'USD',$3,'{}'::jsonb) RETURNING id`,
    [userId,randomUUID(),lot.id]);
  await db.pg.query('UPDATE credit_lots SET payment_id=$1 WHERE id=$2',[p.id,lot.id]);
  await reserveCredits(db.sql,{userId,operationId,credits:1,endpoint:'conversation',provider:'openai',model:SOL_LIMITS.model});
  return {userId,operationId};
}
const sdkResponse=(id:string,output:unknown[],status='completed')=>({
 id, object:'response',created_at:1,model:SOL_LIMITS.model,service_tier:'default',status,output,
 usage:{input_tokens:4000,output_tokens:500,total_tokens:4500,
 input_tokens_details:{cached_tokens:3000,cache_write_tokens_details:{ephemeral_30m:1000}},output_tokens_details:{reasoning_tokens:25}},
});
const sse=(events:Array<Record<string,unknown>>)=>new Response(events.map((event,i)=>
 `event: ${event.type}\ndata: ${JSON.stringify({...event,sequence_number:i})}\n\n`).join(''),{headers:{'Content-Type':'text/event-stream'}});
const message=(id:string,text:string)=>({id,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]});
function messageEvents(item:ReturnType<typeof message>,idx=0) {
 return [
  {type:'response.output_item.added',output_index:idx,item:{...item,status:'in_progress',content:[]}},
  {type:'response.content_part.added',item_id:item.id,output_index:idx,content_index:0,part:{type:'output_text',text:'',annotations:[]}},
  {type:'response.output_text.delta',item_id:item.id,output_index:idx,content_index:0,delta:item.content[0].text},
  {type:'response.output_text.done',item_id:item.id,output_index:idx,content_index:0,text:item.content[0].text},
  {type:'response.output_item.done',output_index:idx,item},
 ];
}
const deps=(send:typeof fetch,count=jest.fn(async(_payload:unknown)=>4000))=>({store:createProviderBudgetStore(db.sql),apiKey:'sk-test-not-real',count,send});
const params={model:SOL_LIMITS.model,input:'question'};
const ledger=()=>db.rows('SELECT state,settled_nano_usd,reserved_nano_usd FROM provider_reply_attempts ORDER BY created_at');
const closed=async()=>expect(await db.one('SELECT closed_at IS NOT NULL AS closed FROM provider_reply_budgets')).toEqual({closed:true});

test('real installed Agents SDK text → actual credit finalize → tool → second guarded text, one paid credit and two durable settlements',async()=>{
  const op=await paidOperation();
  const a=message('msg_1','בדיקה'), b=message('msg_2','הנה התשובה');
  const call={type:'function_call',id:'fc_1',call_id:'call_1',name:'lookup',arguments:'{"query":"course"}',status:'completed'};
  const first=sdkResponse('resp_1',[a,call]), second=sdkResponse('resp_2',[b]);
  const streams=[
    [{type:'response.created',response:{...first,status:'in_progress',output:[],usage:null}},...messageEvents(a),
      {type:'response.output_item.added',output_index:1,item:{...call,status:'in_progress',arguments:''}},
      {type:'response.function_call_arguments.delta',item_id:call.id,output_index:1,delta:call.arguments},
      {type:'response.function_call_arguments.done',item_id:call.id,output_index:1,arguments:call.arguments},
      {type:'response.output_item.done',output_index:1,item:call},{type:'response.completed',response:first}],
    [{type:'response.created',response:{...second,status:'in_progress',output:[],usage:null}},...messageEvents(b),{type:'response.completed',response:second}],
  ];
  const count=jest.fn(async(_payload:unknown)=>4000);
  let sent=0;
  let finishFirst!:()=>void;
  const firstTextFinalized=new Promise<void>(resolve=>{finishFirst=resolve;});
  const send=jest.fn(async(_url,options)=>{
    const wire=JSON.parse(options.body);
    expect(wire.service_tier).toBe('default');
    expect(tokenCountPayload(wire)).toEqual(count.mock.calls[sent][0]);
    const rows=await ledger();
    expect(rows).toHaveLength(sent+1);
    expect(rows[sent]).toMatchObject({state:'held'});
    if(sent===1){
      expect(rows[0]).toMatchObject({state:'settled'});
      expect(await db.one('SELECT state FROM ai_operations WHERE operation_id=$1',[op.operationId])).toEqual({state:'delivered'});
      expect(JSON.stringify(wire.input)).toContain('course result');
    }
    const events=streams[sent++];
    if(sent===1){
      const encode=(subset:typeof events,offset:number)=>new TextEncoder().encode(subset.map((event,i)=>
        `event: ${event.type}\ndata: ${JSON.stringify({...event,sequence_number:i+offset})}\n\n`).join(''));
      // First visible delta goes over the wire independently of the terminal
      // event. The server cannot emit the terminal until credit finalizes.
      return new Response(new ReadableStream({
        start(controller){
          controller.enqueue(encode(events.slice(0,4),0));
          void firstTextFinalized.then(()=>{
            controller.enqueue(encode(events.slice(4),4));
            controller.close();
          });
        },
      }),{headers:{'Content-Type':'text/event-stream'}});
    }
    return sse(events);
  });
  const lookup=tool({name:'lookup',description:'Lookup course',parameters:z.object({query:z.string()}),execute:async()=> 'course result'});
  const wire=jest.fn(async(url,options)=>{
    if(url==='https://api.openai.com/v1/responses/input_tokens'){
      // Exact full context count must precede any new hold/send. Second count
      // occurs only after first terminal cost was committed.
      expect((await ledger()).map(r=>r.state)).toEqual(sent===0?[]:['settled']);
      const tokens=await count(JSON.parse(options.body));
      return Response.json({object:'response.input_tokens',input_tokens:tokens});
    }
    expect(url).toBe('https://api.openai.com/v1/responses');
    return send(url,options);
  });
  const result=await withDurableResponsesClient(op,{store:createProviderBudgetStore(db.sql),
    ...createOpenAIResponsesWireDeps('sk-test-not-real',wire)},async(client)=>{
    expect(client.maxRetries).toBe(0);
    const runner=new Runner({modelProvider:new OpenAIProvider({openAIClient:client,useResponses:true}),tracingDisabled:true});
    const run=await runner.run(new Agent({name:'probe',instructions:'Use sources',model:SOL_LIMITS.model,
      modelSettings:{reasoning:{effort:'medium'}},tools:[lookup]}),'question',{stream:true});
    let finalized=false;
    for await(const event of run){
      // Mirror first streamed text boundary. Finalize synchronously before tool follow-up.
      if(!finalized && event.type==='raw_model_stream_event' && event.data.type==='output_text_delta'){
        expect((await ledger())[0].state).toBe('held');
        await finalizeCredits(db.sql,op.operationId); finalized=true;
        finishFirst();
      }
    }
    await run.completed;
    expect(finalized).toBe(true);
    return run.finalOutput;
  });
  expect(result).toBe('הנה התשובה');
  expect(send).toHaveBeenCalledTimes(2);
  expect(count).toHaveBeenCalledTimes(2);
  expect(wire.mock.calls.map(c=>c[0])).toEqual([
    'https://api.openai.com/v1/responses/input_tokens','https://api.openai.com/v1/responses',
    'https://api.openai.com/v1/responses/input_tokens','https://api.openai.com/v1/responses',
  ]);
  expect((await ledger()).map(r=>r.state)).toEqual(['settled','settled']);
  expect(await getCreditBalance(db.sql,op.userId)).toBe(2);
  await closed();
});

test('JSON settles raw usage before return and subsequent dispatch; close then denies retained SDK client',async()=>{
  const op=await paidOperation();
  const send=jest.fn(async()=>Response.json(sdkResponse('resp_1',[message('m','ok')])));
  const retained=await withDurableResponsesClient(op,deps(send),async(client)=>{
    await client.responses.create(params); expect((await ledger())[0].state).toBe('settled');
    await client.responses.create(params); expect((await ledger())[1].state).toBe('settled');
    return client;
  });
  await expect(retained.responses.create(params)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
  await closed();
});

test.each(['timeout','http error','missing terminal','bad usage','count failure','oversize input','uncertain ack'] as const)('%s stops after at most one generation and retains required hold',async(kind)=>{
  const op=await paidOperation();
  const send=jest.fn(async()=>{
    if(kind==='timeout')throw Error('synthetic timeout');
    if(kind==='http error')return new Response('failure',{status:503});
    if(kind==='missing terminal')return sse([{type:'response.output_text.delta',delta:'partial'}]);
    if(kind==='bad usage')return Response.json({...sdkResponse('r',[]),usage:null});
    return Response.json(sdkResponse('r',[]));
  });
  const d=deps(send,jest.fn(async(_payload:unknown)=>{
    if(kind==='count failure') throw Error('count missing');
    return kind==='oversize input'?272001:4000;
  }));
  if(kind==='uncertain ack'){
    const authorize=d.store.authorize.bind(d.store);
    d.store.authorize=async(...args)=>{await authorize(...args);throw Error('lost auth ack');};
  }
  await withDurableResponsesClient(op,d,async(client)=>{
    const request=async()=>{
      if(kind==='missing terminal'){
        const stream=await client.responses.create({...params,stream:true});
        for await(const _e of stream){}
      }else await client.responses.create(params);
    };
    await expect(request()).rejects.toThrow();
    await expect(request()).rejects.toThrow();
  });
  const prewire=['count failure','oversize input','uncertain ack'].includes(kind);
  expect(send).toHaveBeenCalledTimes(prewire?0:1);
  expect((await ledger()).map(r=>r.state)).toEqual(['count failure','oversize input'].includes(kind)?[]:['uncertain']);
  await closed();
});

test('caller abandons stream after first text: scope closes, original hold remains and stale SDK cannot send',async()=>{
  const op=await paidOperation();
  const send=jest.fn(async()=>new Response(new ReadableStream({
    start(controller){controller.enqueue(new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"partial"}\n\n'));},
  }),{headers:{'Content-Type':'text/event-stream'}}));
  const retained=await withDurableResponsesClient(op,deps(send),async(client)=>{
    const stream=await client.responses.create({...params,stream:true});
    for await(const _event of stream)break;
    return client;
  });
  expect((await ledger()).map(r=>r.state)).toEqual(['uncertain']);
  await closed();
  await expect(retained.responses.create(params)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

test('malformed raw cache count cannot be sanitized into zero and cannot buy continuation',async()=>{
  const op=await paidOperation();
  const response=sdkResponse('r',[]);
  const send=jest.fn(async()=>Response.json({...response,usage:{...response.usage,input_tokens_details:{cached_tokens:{bad:1}}}}));
  await withDurableResponsesClient(op,deps(send),async(client)=>{
    await expect(client.responses.create(params)).rejects.toThrow();
    await expect(client.responses.create(params)).rejects.toThrow();
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect((await ledger()).map(r=>r.state)).toEqual(['uncertain']);
  await closed();
});
