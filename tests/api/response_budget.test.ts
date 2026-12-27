import { ReplyBudget, SOL_LIMITS, budgetedResponsesFetch, tokenCountPayload } from '../../api/ai/agent/response_budget';

const url = 'https://api.openai.com/v1/responses';
const base = { model: 'gpt-6-sol', input: [{ role: 'user', content: 'קורס?' }], instructions: 'Use source data', tools: [{ type: 'function', name: 'lookup', parameters: { type: 'object' } }], reasoning: { effort: 'medium' }, stream: true };
const init = (body: unknown = base) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const reported = (input = 20_000, output = 1_000, cached = 0, status = 'completed') => ({ model: SOL_LIMITS.model, service_tier: 'default', status, usage: { input_tokens: input, output_tokens: output, input_tokens_details: { cached_tokens: cached } } });
const sse = (response: unknown, type = 'response.completed') => new Response(`data: ${JSON.stringify({ type, response })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });

test('counts exact instructions, tool schema and input; pins Standard/output before actual dispatch', async () => {
  const budget = new ReplyBudget();
  const count = jest.fn(async (_payload: unknown) => 20_000);
  const send = jest.fn(async (_url, request) => {
    const payload = JSON.parse(request.body);
    expect(payload.service_tier).toBe('default');
    expect(payload.max_output_tokens).toBe(4096);
    expect(tokenCountPayload(payload)).toEqual(tokenCountPayload(base));
    expect(budget.snapshot.heldNanoUsd).toBe(20_000*2750 + 4096*11000);
    return sse(reported());
  });
  const response = await budgetedResponsesFetch(budget, { count, send })(url, init());
  expect(count.mock.calls[0][0]).toEqual(tokenCountPayload(base));
  expect(await response.text()).toContain('response.completed');
  expect(send).toHaveBeenCalledTimes(1);
  expect(budget.snapshot).toEqual({ limitNanoUsd:300_000_000, spentNanoUsd:66_000_000, heldNanoUsd:0, blocked:false });
});
test('one shared reply budget includes subsequent tool turns and blocks over-ceiling input before provider dispatch', async () => {
  const budget = new ReplyBudget();
  const count = jest.fn().mockResolvedValueOnce(80_000).mockResolvedValueOnce(40_000);
  const send = jest.fn(async () => sse(reported(80_000,4000)));
  const fetch = budgetedResponsesFetch(budget,{count,send});
  await (await fetch(url,init())).text();
  expect(budget.snapshot.spentNanoUsd).toBe(264_000_000);
  await expect(fetch(url,init({...base,input:[...base.input,{type:'function_call_output',call_id:'c',output:'result'}]}))).rejects.toThrow('budget_exhausted');
  expect(send).toHaveBeenCalledTimes(1);
});
test('cache savings only recognized after valid terminal usage, while each reservation assumes no cache', async () => {
  const budget = new ReplyBudget();
  const hold = budget.reserve(80_000);
  expect(hold.reservedNanoUsd).toBe(80_000*2750+4096*11000);
  expect(budget.settle(hold,reported(80_000,1000,75_000))).toBe(true);
  expect(budget.snapshot.spentNanoUsd).toBe(5_000*2750+75_000*220+1000*11000);
  const next = budget.reserve(80_000);
  expect(next.reservedNanoUsd - next.outputLimit * 11000).toBe(80_000 * 2750);
  expect(next.reservedNanoUsd + budget.snapshot.spentNanoUsd).toBeLessThanOrEqual(budget.limitNanoUsd);
  expect(next.outputLimit).toBeLessThan(hold.outputLimit);
});
test('timeout after a dispatch leaves reservation held and denies retry', async () => {
  const budget=new ReplyBudget();
  const send=jest.fn(async()=>{throw new Error('timeout')});
  const fetch=budgetedResponsesFetch(budget,{count:async()=>20_000,send});
  await expect(fetch(url,init())).rejects.toThrow('timeout');
  await expect(fetch(url,init())).rejects.toThrow('uncertain_usage');
  expect(send).toHaveBeenCalledTimes(1);
  expect(budget.snapshot.heldNanoUsd).toBeGreaterThan(0);
});
test('missing terminal usage or an unpriced response cannot fund another request', async() => {
  for(const response of [{model:'unpriced',service_tier:'default'}, {...reported(),service_tier:'priority'},reported(21000), {model:'gpt-6-sol',service_tier:'default',status:'completed'}]){
    const budget=new ReplyBudget();
    const fetch=budgetedResponsesFetch(budget,{count:async()=>20000,send:async()=>sse(response)});
    await (await fetch(url,init())).text();
    expect(budget.snapshot.blocked).toBe(true);
    expect(budget.snapshot.heldNanoUsd).toBeGreaterThan(0);
  }
});
test('count failure, unpriced model, hosted tool and high context do not send any generation', async()=>{
  const send=jest.fn(async()=>sse(reported()));
  const fetch=budgetedResponsesFetch(new ReplyBudget(),{count:async()=>{throw Error('no count')},send});
  await expect(fetch(url,init())).rejects.toThrow('count_failed');
  for(const body of [{...base,model:'gpt-6.3-astra'},{...base,tools:[{type:'web_search'}]},{...base,conversation:'id'},{...base,service_tier:'priority'},{...base,prompt_cache_options:{ttl:'12h'}},{...base,input:[{role:'user',content:[{type:'input_image',image_url:'https://example.com/x.png'}]}]},{...base,input:[{role:'user',content:[{type:'input_text',text:'x',prompt_cache_breakpoint:{ttl:'12h'}}]}]}]){
    await expect(fetch(url,init(body))).rejects.toThrow('unpriced_request');
  }
  const huge=budgetedResponsesFetch(new ReplyBudget(),{count:async()=>272001,send});
  await expect(huge(url,init())).rejects.toThrow('budget_exhausted');
  expect(send).not.toHaveBeenCalled();
});
test('parallel attempts cannot reserve the same outstanding allowance', async()=>{
  const budget=new ReplyBudget();
  const send=jest.fn(async()=>sse(reported()));
  const fetch=budgetedResponsesFetch(budget,{count:async()=>20_000,send});
  const outcomes=await Promise.allSettled([fetch(url,init()),fetch(url,init())]);
  expect(outcomes.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect(outcomes.filter(x=>x.status==='rejected')).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(1);
  for(const x of outcomes) if(x.status==='fulfilled') await x.value.text();
});

test('an incomplete but priced result is settled, never authorizes another round',async()=>{
  const budget=new ReplyBudget();
  const send=jest.fn(async()=>sse(reported(20_000,2000,15000,'incomplete'),'response.incomplete'));
  const transport=budgetedResponsesFetch(budget,{count:async()=>20_000,send});
  await (await transport(url,init())).text();
  expect(budget.snapshot.spentNanoUsd).toBe(5000*2750+15000*220+2000*11000);
  expect(budget.snapshot.heldNanoUsd).toBe(0);
  await expect(transport(url,init())).rejects.toThrow('uncertain_usage');
  expect(send).toHaveBeenCalledTimes(1);
});
test('missing terminal event keeps the full reservation and blocks future calls',async()=>{
  const budget=new ReplyBudget();
  const send=jest.fn(async()=>new Response('data: {"type":"response.output_text.delta","delta":"abc"}\n\n',{headers:{'Content-Type':'text/event-stream'}}));
  const transport=budgetedResponsesFetch(budget,{count:async()=>20000,send});
  expect(await (await transport(url,init())).text()).toContain('abc');
  expect(budget.snapshot.blocked).toBe(true);
  expect(budget.snapshot.heldNanoUsd).toBeGreaterThan(0);
  await expect(transport(url,init())).rejects.toThrow('uncertain_usage');
  expect(send).toHaveBeenCalledTimes(1);
});
test('non-streaming JSON also settles only from valid provider usage',async()=>{
  const budget=new ReplyBudget();
  const send=jest.fn(async()=>Response.json(reported(20_000,1000,15_000)));
  const transport=budgetedResponsesFetch(budget,{count:async()=>20_000,send});
  expect(await (await transport(url,init({...base,stream:false}))).json()).toEqual(reported(20_000,1000,15_000));
  expect(budget.snapshot.spentNanoUsd).toBe(5000*2750+15000*220+1000*11000);
  expect(budget.snapshot.heldNanoUsd).toBe(0);
});

test('installed OpenAI Agents SDK streams through guarded transport and existing usage compatibility layer offline', async () => {
  const { default: OpenAI } = await import('openai');
  const { Agent, OpenAIProvider, Runner } = await import('@openai/agents');
  const { usageCompatFetch } = await import('../../api/ai/agent/openai_usage_compat');
  const budget = new ReplyBudget();
  const usage = { ...reported(4000,500,3000).usage, total_tokens:4500,
    input_tokens_details: { cached_tokens:3000, cache_write_tokens_details: { ephemeral_30m:1000 } },
    output_tokens_details: { reasoning_tokens:25 } };
  const message = { type:'message',id:'msg_1',role:'assistant',status:'completed',content:[{type:'output_text',text:'שלום',annotations:[]}] };
  const response = { id:'resp_1', object:'response', created_at:1, model:SOL_LIMITS.model,service_tier:'default',status:'completed',output:[message],usage };
  const events = [
    {type:'response.created',response:{...response,status:'in_progress',output:[],usage:null}},
    {type:'response.output_item.added',output_index:0,item:{...message,status:'in_progress',content:[]}},
    {type:'response.content_part.added',item_id:'msg_1',output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}},
    {type:'response.output_text.delta',item_id:'msg_1',output_index:0,content_index:0,delta:'שלום'},
    {type:'response.output_text.done',item_id:'msg_1',output_index:0,content_index:0,text:'שלום'},
    {type:'response.output_item.done',output_index:0,item:message},
    {type:'response.completed',response},
  ];
  const stream=events.map((e,i)=>`event: ${e.type}\ndata: ${JSON.stringify({...e,sequence_number:i})}\n\n`).join('');
  const count=jest.fn(async (_payload:unknown)=>4000);
  const send=jest.fn(async (_url,opts)=>{
    const wire=JSON.parse(opts.body);
    expect(wire.max_output_tokens).toBeDefined();
    expect(tokenCountPayload(wire)).toEqual(count.mock.calls[0][0]);
    return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
  });
  const client=new OpenAI({apiKey:'sk-test-not-real',baseURL:'https://api.openai.com/v1',maxRetries:0,fetch:usageCompatFetch(budgetedResponsesFetch(budget,{count,send}))});
  const runner=new Runner({modelProvider:new OpenAIProvider({openAIClient:client,useResponses:true}),tracingDisabled:true});
  const result=await runner.run(new Agent({name:'probe',instructions:'Use sources',model:SOL_LIMITS.model,modelSettings:{reasoning:{effort:'medium'}}}),'question',{stream:true});
  for await (const _event of result) { /* drain */ }
  await result.completed;
  expect(result.finalOutput).toBe('שלום');
  expect(budget.snapshot.spentNanoUsd).toBe(1000*2750+3000*220+500*11000);
  expect(count).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});
