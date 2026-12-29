// Synthetic-only specification. No network, credentials, provider SDK, or DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const URL = 'https://api.openai.com/v1/responses';
const digest = text => createHash('sha256').update(text).digest('hex');
const fields = ['userId','accountKey','operationId','runId','paymentId','lotId',
  'rateVersion','limitNanoUsd','provider','model','tier','attemptId',
  'method','url','digest','inputTokens','outputBound'];
const binding = Object.freeze({
  userId:'user',accountKey:'acct',operationId:'op',runId:'run',paymentId:'pay',
  lotId:'lot',rateVersion:'sol-standard-2026-12-27-cushion-v1',
  limitNanoUsd:'300000000',provider:'openai',model:'gpt-6-sol',tier:'default'
});
const wire = (attemptId='attempt-1', stream=true, input='first') => ({
  attemptId,method:'POST',url:URL,body:JSON.stringify({model:binding.model,
    service_tier:binding.tier,stream,input,max_output_tokens:1024}),
  verifiedInputTokens:1000
});
function exactRequest(ctx, w) {
  if (!ctx || Object.keys(binding).some(k => typeof ctx[k] !== 'string' || !ctx[k])
    || !w || typeof w.attemptId !== 'string' || !w.attemptId
    || w.method !== 'POST' || w.url !== URL || typeof w.body !== 'string'
    || !Number.isSafeInteger(w.verifiedInputTokens) || w.verifiedInputTokens <= 0) return null;
  let body;
  try { body=JSON.parse(w.body); } catch { return null; }
  if (!body || body.model !== ctx.model || body.service_tier !== ctx.tier ||
      ctx.provider !== 'openai' || typeof body.stream !== 'boolean' ||
      !Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens <= 0)
    return null;
  return Object.freeze({...Object.fromEntries(Object.keys(binding).map(k=>[k,ctx[k]])),
    attemptId:w.attemptId,method:w.method,url:w.url,digest:digest(w.body),
    inputTokens:w.verifiedInputTokens,outputBound:body.max_output_tokens});
}

// Mock atomic server transaction. Not a real claim store or token counter.
function journal({backed=true, available=true, risk='normal', state='fresh',
  budget=3, link=binding}={}) {
  const claimed=new Set();
  let remaining=budget;
  return {
    async claim(request) {
      if (!available || !backed || risk!=='normal'||state!=='fresh' ||
          remaining<=0 || !link ||
          Object.keys(binding).some(k=>request[k]!==link[k]) ||
          claimed.has(request.attemptId)) return {state:'refused'};
      claimed.add(request.attemptId); remaining--;
      return Object.freeze({state:'claimed',...request});
    },
    count:()=>claimed.size
  };
}

// The raw mock send log is private to this closure, not exposed as a callable
// bypass. The log contains synthetic request digests, not prompt text.
function simulator(claim) {
  const sends=[];
  return {
    async attempt(ctx, w) {
      const req=exactRequest(ctx,w);
      if (!req) return false;
      let grant;
      try { grant=await claim(req); } catch { return false; }
      // An accounting-only "recorded" result is never a wire grant.
      if (grant?.state !== 'claimed' || fields.some(k=>grant[k]!==req[k])) return false;
      sends.push({attemptId:req.attemptId,digest:req.digest,method:req.method,url:req.url});
      return true;
    },
    sends:()=>sends.map(x=>({...x}))
  };
}
test('both deployed entry routes and tool followups/retries share exact one-use gate', async()=>{
  for (const route of ['conversation','course-planner']) {
    const j=journal(), g=simulator(j.claim);
    for (const [id,stream,input] of [['initial',true,'first'],['tool',true,'tool return'],['retry',false,'retry body']])
      assert.equal(await g.attempt(binding,wire(route+id,stream,input)),true);
    assert.equal(await g.attempt(binding,wire(route+'retry')),false);
    assert.equal(g.sends().length,3);
    assert.equal(j.count(),3);
  }
});
test('unlinked standalone run and raw recorded acknowledgement send zero', async()=>{
  for (const claim of [journal({backed:false}).claim,async()=>({state:'recorded'}),async()=>undefined]) {
    const g=simulator(claim);
    assert.equal(await g.attempt(binding,wire()),false); assert.deepEqual(g.sends(),[]);
  }
});
for (const k of Object.keys(binding)) test('mismatched/missing '+k+' sends zero',async()=>{
  const g=simulator(journal().claim);
  assert.equal(await g.attempt({...binding,[k]:'wrong'},wire()),false);
  assert.equal(await g.attempt({...binding,[k]:undefined},wire()),false);
  assert.deepEqual(g.sends(),[]);
});
for (const opts of [{available:false},{risk:'refunded'},{state:'uncertain'},{state:'stale'},{budget:0},{link:null}])
  test('unavailable backing '+JSON.stringify(opts)+' sends zero',async()=>{
    const g=simulator(journal(opts).claim);
    assert.equal(await g.attempt(binding,wire()),false); assert.deepEqual(g.sends(),[]);
  });
test('unsupported endpoint, method, invalid body or unverified count blocked before claim',async()=>{
  const j=journal(),g=simulator(j.claim);
  for(const w of [{...wire(),url:'https://api.openai.com/v1/chat/completions'},
    {...wire(),url:'https://example.invalid/'},{...wire(),method:'GET'},
    {...wire(),body:'bad'}, {...wire(),body:'{}'},
    {...wire(),verifiedInputTokens:null},{...wire(),verifiedInputTokens:0}]) {
    assert.equal(await g.attempt(binding,w),false);
  }
  assert.equal(j.count(),0); assert.deepEqual(g.sends(),[]);
});
for (const key of fields) test('grant mutation '+key+' denied after claim', async()=>{
  const j=journal(),g=simulator(async req=>({...await j.claim(req),[key]:'wrong'}));
  assert.equal(await g.attempt(binding,wire()),false); assert.deepEqual(g.sends(),[]);
});
test('claim exception sends zero; no fallback',async()=>{
  const g=simulator(async()=>{throw Error('db unavailable');});
  assert.equal(await g.attempt(binding,wire()),false); assert.deepEqual(g.sends(),[]);
});
test('concurrent same attempt claims issue exactly one simulated send',async()=>{
  const j=journal(), a=simulator(j.claim), b=simulator(j.claim);
  const results=await Promise.all([a.attempt(binding,wire()),b.attempt(binding,wire())]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(a.sends().length+b.sends().length,1);
  assert.equal(j.count(),1);
});
test('changed actual body cannot reuse prior claim or digest',async()=>{
  const j=journal(), a=simulator(j.claim);
  assert.equal(await a.attempt(binding,wire('one',true,'original')),true);
  assert.equal(await a.attempt(binding,wire('one',true,'changed')),false);
  assert.equal(a.sends().length,1);
});

