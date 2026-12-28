import { createOpenAIResponsesWireDeps } from '../../api/ai/agent/openai_wire_deps';
import { SOL_LIMITS, tokenCountPayload } from '../../api/ai/agent/response_budget';
const URL='https://api.openai.com/v1/responses';
const COUNT=URL+'/input_tokens';
const KEY='sk-test-not-real';
const payload={model:SOL_LIMITS.model,input:[{role:'user',content:'קורס?'},{type:'function_call_output',call_id:'c',output:'course result'}],
  instructions:'Use course data',tools:[{type:'function',name:'lookup',parameters:{type:'object'}}],
  tool_choice:'auto',parallel_tool_calls:false,reasoning:{effort:'medium'},text:{format:{type:'text'}},truncation:'disabled'};
const countReply=(n:unknown=4000)=>Response.json({object:'response.input_tokens',input_tokens:n});
const generation={...payload,service_tier:'default',max_output_tokens:4096,stream:true,store:false};
const sendInit=(body:unknown=generation,signal?:AbortSignal)=>({method:'POST',headers:{'content-type':'application/json',authorization:'Bearer attacker',
  cookie:'private=1','openai-project':'untrusted','openai-organization':'untrusted'},body:JSON.stringify(body),signal});
const fake=(responses:Response[])=>jest.fn(async(_url,opts)=>responses.shift()!);
test('fixed free count endpoint receives full exact projection; same input/control generation consumed once, credential fixed and no retries or redirects',async()=>{
  const response=new Response('data: {"type":"response.completed"}\n\n',{headers:{'content-type':'text/event-stream'}});
  const wire=fake([countReply(),response]);
  const deps=createOpenAIResponsesWireDeps(KEY,wire);
  expect(await deps.count(tokenCountPayload(generation))).toBe(4000);
  expect((await deps.send(URL,sendInit()))).toBe(response);
  expect(await response.text()).toContain('response.completed');
  await expect(deps.send(URL,sendInit())).rejects.toThrow();
  expect(wire).toHaveBeenCalledTimes(2);
  expect(wire.mock.calls.map(c=>c[0])).toEqual([COUNT,URL]);
  expect(JSON.parse(wire.mock.calls[0][1].body)).toEqual(payload);
  expect(JSON.parse(wire.mock.calls[1][1].body)).toEqual(generation);
  for(const [,opts] of wire.mock.calls){
    expect(opts).toMatchObject({method:'POST',redirect:'error',credentials:'omit',cache:'no-store'});
    expect(Object.fromEntries(opts.headers)).toEqual({authorization:'Bearer '+KEY,'content-type':'application/json',accept:'application/json, text/event-stream'});
  }
});
test.each([
  {...payload,model:'unpriced'}, {...payload,truncation:'auto'}, {...payload,conversation:'remote'}, {...payload,previous_response_id:'remote'},
  {...payload,tools:[{type:'web_search'}]}, {...payload,max_output_tokens:4096}, {...payload,service_tier:'default'},
])('unsupported or generation-only count controls refuse without wire IO',async body=>{
  const wire=fake([]),deps=createOpenAIResponsesWireDeps(KEY,wire);
  await expect(deps.count(body)).rejects.toThrow('count_failed');
  expect(wire).not.toHaveBeenCalled();
});
test.each([
  {...generation,input:'different'}, {...generation,instructions:'different'}, {...generation,reasoning:{effort:'high'}},
  {...generation,tools:[]}, {...generation,service_tier:'priority'}, {...generation,max_output_tokens:4097},
  {...generation,max_output_tokens:511}, {...generation,truncation:'auto'},
])('changed projection or unpriced output refuses, does not reuse ticket',async body=>{
  const wire=fake([countReply()]),deps=createOpenAIResponsesWireDeps(KEY,wire);
  await deps.count(payload);
  await expect(deps.send(URL,sendInit(body))).rejects.toThrow('uncertain_usage');
  await expect(deps.send(URL,sendInit())).rejects.toThrow();
  expect(wire).toHaveBeenCalledTimes(1);
});
test.each([COUNT,'https://malicious.example/v1/responses',URL+'?x=1',URL+'/compact'])('no generation dispatch to %s',async url=>{
  const wire=fake([countReply()]),deps=createOpenAIResponsesWireDeps(KEY,wire);
  await deps.count(payload);
  await expect(deps.send(url,sendInit())).rejects.toThrow();
  expect(wire).toHaveBeenCalledTimes(1);
});
test.each([countReply('4000'),countReply(-1),countReply(0.5),Response.json({object:'response',input_tokens:4000}),
  new Response('bad',{status:429}),new Response('moved',{status:302,headers:{location:'https://malicious.example'}}),
  new Response('not JSON',{headers:{'content-type':'application/json'}}),Response.json({object:'response.input_tokens',input_tokens:4000,padding:'x'.repeat(9000)})])('invalid count response fails closed and no generation',async response=>{
  const wire=fake([response]),deps=createOpenAIResponsesWireDeps(KEY,wire);
  await expect(deps.count(payload)).rejects.toThrow('count_failed');
  await expect(deps.send(URL,sendInit())).rejects.toThrow();
  expect(wire).toHaveBeenCalledTimes(1);
});
test('cancelled count, cancelled generation and raw HTTP error never retry or expose key/provider error details',async()=>{
  const aborted=new AbortController();aborted.abort();
  const w1=fake([]),d1=createOpenAIResponsesWireDeps(KEY,w1);
  await expect(d1.count(payload,aborted.signal)).rejects.toThrow('count_failed');
  expect(w1).not.toHaveBeenCalled();
  const w2=fake([countReply()]),d2=createOpenAIResponsesWireDeps(KEY,w2);
  await d2.count(payload);
  await expect(d2.send(URL,sendInit(generation,aborted.signal))).rejects.toThrow('uncertain_usage');
  expect(w2).toHaveBeenCalledTimes(1);
  const w3=jest.fn().mockResolvedValueOnce(countReply()).mockRejectedValueOnce(new Error('secret '+KEY));
  const d3=createOpenAIResponsesWireDeps(KEY,w3);
  await d3.count(payload);
  await expect(d3.send(URL,sendInit())).rejects.toThrow(/^AI reply budget: uncertain_usage$/);
  await expect(d3.send(URL,sendInit())).rejects.toThrow();
  expect(w3).toHaveBeenCalledTimes(2);
});
test('oversize count cannot generate even with valid output cap',async()=>{
  const wire=fake([countReply(272001)]),deps=createOpenAIResponsesWireDeps(KEY,wire);
  expect(await deps.count(payload)).toBe(272001);
  await expect(deps.send(URL,sendInit())).rejects.toThrow();
  expect(wire).toHaveBeenCalledTimes(1);
});
