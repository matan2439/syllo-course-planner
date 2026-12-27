import { collectStableRevenueRead } from '../../api/billing/stable_revenue_read';
const config={environment:'production' as const,apiBase:'https://api.paddle.com',apiKey:'pdl_live_synthetic_only'};
const txn='txn_'+'1'.padStart(26,'0'),price='pri_'+'2'.padStart(26,'0');
function tx(){return {id:txn,status:'completed',currency_code:'ILS',updated_at:'2026-12-27T12:00:00.000Z',
  customer_id:'private-customer-id',payments:[{card:'private-card'}],custom_data:{syllo_payment_id:'42',private:'private-field'},
  items:[{price:{id:price,description:'private-description'},quantity:1}],details:{totals:{grand_total:'4500',currency_code:'ILS'},
    payout_totals:{currency_code:'USD',earnings:'1110',fee:'90'},adjusted_totals:null as any,adjusted_payout_totals:null as any}};}
const ok=(v:unknown)=>new Response(JSON.stringify({data:v}),{status:200});
const page=()=>new Response(JSON.stringify({data:[],meta:{pagination:{per_page:50,next:'https://api.paddle.com/adjustments',has_more:false,estimated_total:0}}}),{status:200});
function transport(responses:Array<Response|Error>){const mock=jest.fn(async(_url:string,_init?:RequestInit)=>{
  const r=responses.shift();if(!r||r instanceof Error)throw(r??new Error('unexpected fetch'));return r;});return {mock,fetch:mock as unknown as typeof fetch};}
test('brackets exact complete scan with same trusted GET; compares only minimal projection and minimizes personal data',async()=>{
  const a=tx(),b=tx();b.customer_id='changed invisible field';b.custom_data.private='changed invisible field';
  const t=transport([ok(a),page(),ok(b)]);
  const result=await collectStableRevenueRead(config,txn,t.fetch);
  expect(result).toMatchObject({state:'stable',history:{state:'complete',adjustmentsComplete:true}});
  expect(JSON.stringify(result)).not.toMatch(/private-customer-id|private-card|private-field|private-description|changed invisible field/);
  expect(t.mock.mock.calls.map(c=>new URL(c[0]).pathname)).toEqual(['/transactions/'+txn,'/adjustments','/transactions/'+txn]);
  for(const [url,init] of t.mock.mock.calls){expect(new URL(url).origin).toBe(config.apiBase);expect(init).toMatchObject({method:'GET',redirect:'error',headers:{Authorization:'Bearer '+config.apiKey}});}
});
test.each([
  ['revision',(x:ReturnType<typeof tx>)=>{x.updated_at='2026-12-27T12:00:01.000Z';}],
  ['same revision earnings',(x:ReturnType<typeof tx>)=>{x.details.payout_totals.earnings='5';}],
  ['adjusted totals',(x:ReturnType<typeof tx>)=>{x.details.adjusted_payout_totals={earnings:'100',currency_code:'USD'};}],
  ['customer totals',(x:ReturnType<typeof tx>)=>{x.details.totals.grand_total='4000';}],
  ['identity',(x:ReturnType<typeof tx>)=>{x.custom_data.syllo_payment_id='43';}],
])('changed %s denies the entire bracket, not just the second response',async(_name,change)=>{
  const changed=tx();change(changed);const t=transport([ok(tx()),page(),ok(changed)]);
  expect(await collectStableRevenueRead(config,txn,t.fetch)).toEqual({state:'unknown',reason:'SOURCE_CHANGED'});
  expect(t.mock).toHaveBeenCalledTimes(3);
});
test('negative or malformed response, incomplete pagination, missing revision and mismatched transaction fail closed',async()=>{
  const wrong=tx();wrong.id='txn_'+'9'.padStart(26,'0');const missing=tx();delete(missing as any).updated_at;const noPayout=tx();delete(noPayout.details as any).payout_totals;
  for(const [responses,reason,calls] of [
    [[new Response('denied',{status:403})],'TRANSACTION_UNAVAILABLE',1],
    [[new Error('private exception')],'TRANSACTION_UNAVAILABLE',1],
    [[ok(wrong)],'TRANSACTION_MISMATCH',1],
    [[ok(missing)],'UNVERIFIED_SOURCE_REVISION',1],
    [[ok(noPayout)],'UNVERIFIED_SOURCE_REVISION',1],
    [[ok(tx()),new Response('bad',{status:503})],'ADJUSTMENTS_INCOMPLETE',2],
    [[ok(tx()),page(),new Response('redirect',{status:302})],'TRANSACTION_UNAVAILABLE',3],
    [[ok(tx()),page(),ok(wrong)],'TRANSACTION_MISMATCH',3],
  ] as Array<[Array<Response|Error>,string,number]>){
    const t=transport(responses);expect(await collectStableRevenueRead(config,txn,t.fetch)).toEqual({state:'unknown',reason});expect(t.mock).toHaveBeenCalledTimes(calls);
  }
  const no=transport([]);expect(await collectStableRevenueRead({...config,apiBase:'https://evil.invalid'},txn,no.fetch)).toEqual({state:'unknown',reason:'INVALID_REQUEST'});expect(no.mock).not.toHaveBeenCalled();
});
test('shared deadline aborts the bracket before a later request',async()=>{
  const timeout=jest.spyOn(AbortSignal,'timeout').mockImplementation(()=>AbortSignal.abort());
  try{const t=transport([]);expect(await collectStableRevenueRead(config,txn,t.fetch)).toEqual({state:'unknown',reason:'TIMEOUT'});expect(t.mock).not.toHaveBeenCalled();}
  finally{timeout.mockRestore();}
});
