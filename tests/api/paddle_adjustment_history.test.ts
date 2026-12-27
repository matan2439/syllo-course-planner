import { collectAdjustmentHistory, evaluateRevenueFromAdjustmentHistory, MAX_ADJUSTMENT_PAGES, type AdjustmentHistory } from '../../api/billing/adjustment_history';
import type { PaymentEvidence } from '../../api/billing/revenue_snapshot';

const live = {environment:'production' as const,apiBase:'https://api.paddle.com',apiKey:'pdl_live_synthetic_only'};
const sandbox = {environment:'sandbox' as const,apiBase:'https://sandbox-api.paddle.com',apiKey:'pdl_sdbx_synthetic_only'};
const txn = 'txn_'+'1'.padStart(26,'0'), otherTxn = 'txn_'+'2'.padStart(26,'0');
const id = (n:number) => 'adj_'+String(n).padStart(26,'0');
function adjustment(n:number,transaction=txn) {
  return {id:id(n),transaction_id:transaction,action:'refund',status:'approved',currency_code:'ILS',
    totals:{currency_code:'ILS',total:'1000'},payout_totals:{currency_code:'USD',total:'300',retained_fee:'0'},
    reason:'raw private text',customer_id:'not-needed',extra:{private:'not-needed'}};
}
function cursor(n:number,base=live.apiBase) {
  const u=new URL('/adjustments',base);
  u.searchParams.set('transaction_id',txn);u.searchParams.set('order_by','id[ASC]');
  u.searchParams.set('per_page','50');u.searchParams.set('after',id(n));return u.href;
}
function page(data:unknown[],hasMore:boolean,next=cursor(1),count:number=-1) {
  return {data,meta:{pagination:{per_page:50,next,has_more:hasMore,estimated_total:count}}};
}
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
function transport(responses:Array<Response|Error>) {
  const mock=jest.fn(async (_url:string,_init?:RequestInit)=>{
    const item=responses.shift();if(!item)throw new Error('Unexpected request');
    if(item instanceof Error)throw item;return item;
  });
  return {mock,fetch:mock as unknown as typeof fetch};
}
test('short page follows validated next, terminal next ignored, actions preserved and private fields minimized',async()=>{
  const a=adjustment(1),b={...adjustment(2),action:'chargeback_warning',status:'pending_approval'};
  const t=transport([reply(page([a],true,cursor(1),2)),reply(page([b],false,cursor(2),2))]);
  const history=await collectAdjustmentHistory(live,txn,t.fetch);
  expect(history).toMatchObject({state:'complete',adjustmentsComplete:true,environment:'production',transactionId:txn,pagesRead:2,adjustments:[
    {id:id(1),action:'refund',status:'approved'},{id:id(2),action:'chargeback_warning',status:'pending_approval'}
  ]});
  expect(JSON.stringify(history)).not.toContain('raw private text');expect(JSON.stringify(history)).not.toContain('not-needed');
  expect(t.mock).toHaveBeenCalledTimes(2);
  const initial=new URL(t.mock.mock.calls[0][0]);
  expect(initial.origin).toBe(live.apiBase);expect(initial.searchParams.get('transaction_id')).toBe(txn);
  expect(initial.searchParams.get('order_by')).toBe('id[ASC]');expect(initial.searchParams.has('status')).toBe(false);
  expect(initial.searchParams.has('action')).toBe(false);expect(t.mock.mock.calls[1][0]).toBe(cursor(1));
  for(const [,opts] of t.mock.mock.calls){expect(opts).toMatchObject({method:'GET',redirect:'error',headers:{Authorization:'Bearer '+live.apiKey}});expect(opts?.body).toBeUndefined();}
  expect(Object.isFrozen(history)).toBe(true);
  if(history.state==='complete'){expect(Object.isFrozen(history.adjustments)).toBe(true);expect(Object.isFrozen(history.adjustments[0].payout_totals)).toBe(true);}
});
test('explicit empty terminal page is complete; never fetch terminal next even in sandbox',async()=>{
  const t=transport([reply(page([],false,cursor(1,sandbox.apiBase),0))]);
  expect(await collectAdjustmentHistory(sandbox,txn,t.fetch)).toMatchObject({state:'complete',environment:'sandbox',adjustments:[],pagesRead:1});
  expect(t.mock).toHaveBeenCalledTimes(1);
});
test.each([
  ['foreign host',(u:URL)=>{u.hostname='evil.invalid';}],
  ['opposite environment',(u:URL)=>{u.hostname='sandbox-api.paddle.com';}],
  ['HTTP',(u:URL)=>{u.protocol='http:';}],
  ['port',(u:URL)=>{u.port='444';}],
  ['endpoint',(u:URL)=>{u.pathname='/transactions';}],
  ['credentials',(u:URL)=>{u.username='other';}],
  ['fragment',(u:URL)=>{u.hash='unsafe';}],
  ['different filter',(u:URL)=>{u.searchParams.set('transaction_id',otherTxn);}],
  ['missing filter',(u:URL)=>{u.searchParams.delete('transaction_id');}],
  ['new filter',(u:URL)=>{u.searchParams.set('status','approved');}],
  ['duplicate filter',(u:URL)=>{u.searchParams.append('transaction_id',txn);}],
  ['sort',(u:URL)=>{u.searchParams.set('order_by','id[DESC]');}],
  ['skipped cursor',(u:URL)=>{u.searchParams.set('after',id(9));}],
  ['missing cursor',(u:URL)=>{u.searchParams.delete('after');}],
  ['page size',(u:URL)=>{u.searchParams.set('per_page','10');}],
])('rejects %s next before follow-up request',async(_label,mutate)=>{
  const u=new URL(cursor(1));mutate(u);
  const t=transport([reply(page([adjustment(1)],true,u.href))]);
  expect(await collectAdjustmentHistory(live,txn,t.fetch)).toEqual({state:'incomplete',adjustmentsComplete:false,reason:'INVALID_CURSOR',pagesRead:1});
  expect(t.mock).toHaveBeenCalledTimes(1);
});
test('repeated cursor, duplicate/out-of-order rows or foreign transaction deny any partial proof',async()=>{
  const first=page([adjustment(1)],true,cursor(1));
  for(const bad of [page([adjustment(1)],false,cursor(1)),page([adjustment(2,otherTxn)],false,cursor(2)),
    page([adjustment(2),adjustment(2)],false,cursor(2)),page([adjustment(2),adjustment(1)],false,cursor(2)),
    page([adjustment(2)],true,cursor(1))]){
    const t=transport([reply(first),reply(bad)]);const result=await collectAdjustmentHistory(live,txn,t.fetch);
    expect(result).toMatchObject({state:'incomplete',adjustmentsComplete:false,pagesRead:2});
    expect(result).not.toHaveProperty('adjustments');expect(t.mock).toHaveBeenCalledTimes(2);
  }
});
test('HTTP, redirect, JSON, missing metadata, count contradictions and bounded scans fail closed',async()=>{
  const first=page([adjustment(1)],true,cursor(1));
  for(const bad of [reply({data:[]},403),reply({data:[]},302),new Error('secret error'),new Response('bad',{status:200}),
    reply({data:[]}),reply(page([],true,cursor(1))),reply({data:[],meta:{pagination:{per_page:50,has_more:'false',next:cursor(1)}}}),
    reply(page([adjustment(2)],false,cursor(2),9))]){
    const t=transport([reply(first),bad]);const result=await collectAdjustmentHistory(live,txn,t.fetch);
    expect(result).toMatchObject({state:'incomplete',adjustmentsComplete:false,pagesRead:2});
    expect(result).not.toHaveProperty('adjustments');expect(JSON.stringify(result)).not.toContain('secret');
  }
  const cap=transport([reply(first)]);expect(await collectAdjustmentHistory(live,txn,cap.fetch,1)).toMatchObject({state:'incomplete',reason:'PAGE_LIMIT_EXCEEDED'});expect(cap.mock).toHaveBeenCalledTimes(1);
  const over=transport([reply(page([adjustment(1)],true,cursor(1),100001))]);
  expect(await collectAdjustmentHistory(live,txn,over.fetch)).toMatchObject({state:'incomplete',reason:'PAGE_LIMIT_EXCEEDED'});
});
test('malformed config, transaction and unbounded limit rejected without any fetch',async()=>{
  for(const [config,tx,max] of [[{...live,apiBase:'https://evil.invalid'},txn,20],[{...live,apiKey:sandbox.apiKey},txn,20],
    [live,txn+','+otherTxn,20],[live,txn,MAX_ADJUSTMENT_PAGES+1],[live,txn,0]] as const){
    const t=transport([]);expect(await collectAdjustmentHistory(config,tx,t.fetch,max)).toMatchObject({state:'incomplete',reason:'INVALID_REQUEST',pagesRead:0});expect(t.mock).not.toHaveBeenCalled();
  }
});
test('unmounted wrapper requires genuine exact collector proof, not failed/copied/foreign evidence',async()=>{
  const p:PaymentEvidence={id:'42',environment:'production',checkout_state:'completed',dispute_state:'none',package_id:'credits_small',package_version:2,credits_purchased:10,paddle_price_id:'pri_synthetic',paddle_transaction_id:txn,currency:'ILS',amount_total:'4500',refunded_amount:'0'};
  const tx={id:txn,status:'completed',currency_code:'ILS',custom_data:{syllo_payment_id:'42'},items:[{price:{id:'pri_synthetic'},quantity:1}],details:{
    totals:{currency_code:'ILS',subtotal:'5000',discount:'1000',tax:'500',total:'4500',grand_total:'4500',grand_total_tax:'500',credit:'0',credit_to_balance:'0',balance:'0'},
    payout_totals:{currency_code:'USD',subtotal:'1500',discount:'300',tax:'150',total:'1350',grand_total:'1350',grand_total_tax:'150',credit:'0',credit_to_balance:'0',balance:'0',fee:'90',earnings:'1110'},
    adjusted_totals:null,adjusted_payout_totals:null}};
  const history=await collectAdjustmentHistory(live,txn,transport([reply(page([],false,cursor(1),0))]).fetch);
  expect(evaluateRevenueFromAdjustmentHistory(p,tx,history)).toMatchObject({state:'known',reportedUsdEarningsCents:'1110'});
  expect(evaluateRevenueFromAdjustmentHistory(p,tx,JSON.parse(JSON.stringify(history)) as AdjustmentHistory)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  expect(evaluateRevenueFromAdjustmentHistory({...p,paddle_transaction_id:otherTxn},tx,history)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  const failed=await collectAdjustmentHistory(live,txn,transport([reply(page([],true,cursor(1)))]).fetch);
  expect(evaluateRevenueFromAdjustmentHistory(p,tx,failed)).toEqual({state:'unknown',reason:'ADJUSTMENTS_INCOMPLETE'});
  const warning=await collectAdjustmentHistory(live,txn,transport([reply(page([{...adjustment(1),action:'chargeback_warning',status:'pending_approval'}],false,cursor(1),1))]).fetch);
  expect(evaluateRevenueFromAdjustmentHistory(p,tx,warning)).toEqual({state:'unknown',reason:'ADJUSTMENT_REVIEW_REQUIRED'});
});
