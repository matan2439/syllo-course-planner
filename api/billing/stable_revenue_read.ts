/**
 * OFFLINE DRAFT: bracket complete adjustment pagination with two exact
 * transaction GETs. No actual transport default, route, or credential lookup.
 * https://developer.paddle.com/api-reference/transactions/get-transaction/
 * https://developer.paddle.com/api-reference/about/pagination/
 */
import type { PaddleConfig } from './paddle';
import { collectAdjustmentHistory, isCollectedAdjustmentHistory, type AdjustmentHistory } from './adjustment_history';

type Config=Pick<PaddleConfig,'environment'|'apiBase'|'apiKey'>;
type Json=Record<string,unknown>;
type Failure='INVALID_REQUEST'|'TRANSACTION_UNAVAILABLE'|'TRANSACTION_MISMATCH'|'UNVERIFIED_SOURCE_REVISION'|'SOURCE_CHANGED'|'ADJUSTMENTS_INCOMPLETE'|'TIMEOUT';
export type StableRevenueRead=
  | Readonly<{state:'stable';transaction:Readonly<Json>;history:AdjustmentHistory}>
  | Readonly<{state:'unknown';reason:Failure}>;
const unknown=(reason:Failure):StableRevenueRead=>Object.freeze({state:'unknown',reason});
const obj=(v:unknown):Json|null=>typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Json:null;
const scalar=(v:unknown)=>v===undefined||v===null||typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:null;
const idIs=(v:unknown,prefix:'txn'|'pri'):v is string=>typeof v==='string'&&v.length===30&&new RegExp('^'+prefix+'_[a-z0-9]{26}$').test(v);
const totalsKeys=['currency_code','subtotal','discount','tax','total','grand_total','grand_total_tax','credit','credit_to_balance','balance','fee','earnings','retained_fee'] as const;
function totals(v:unknown):unknown{
  if(v===undefined||v===null)return v;
  const r=obj(v);if(!r)return null;
  const picked:Json={};for(const k of totalsKeys)picked[k]=scalar(r[k]);
  if(r.chargeback_fee!==undefined){const c=obj(r.chargeback_fee);picked.chargeback_fee=c?Object.freeze({amount:scalar(c.amount)}):null;}
  return Object.freeze(picked);
}
function revision(value:unknown):value is string {
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
}
function projection(value:unknown,transactionId:string):{transaction:Readonly<Json>}|{reason:Failure}{
  const tx=obj(value),details=obj(tx?.details),custom=obj(tx?.custom_data);
  const item=Array.isArray(tx?.items)&&tx.items.length===1?obj(tx.items[0]):null,price=obj(item?.price);
  if(!tx||tx.id!==transactionId||tx.status!=='completed'||typeof tx.currency_code!=='string'||!/^[A-Z]{3}$/.test(tx.currency_code)
    ||!custom||typeof custom.syllo_payment_id!=='string'||!/^[1-9]\d{0,17}$/.test(custom.syllo_payment_id)||!idIs(price?.id,'pri')||item?.quantity!==1||!details){
    return {reason:'TRANSACTION_MISMATCH'};
  }
  if(!revision(tx.updated_at))return {reason:'UNVERIFIED_SOURCE_REVISION'};
  if(!obj(details.totals)||!obj(details.payout_totals)
    ||(details.adjusted_totals!==null&&!obj(details.adjusted_totals))
    ||(details.adjusted_payout_totals!==null&&!obj(details.adjusted_payout_totals)))return {reason:'UNVERIFIED_SOURCE_REVISION'};

  // Exact relevant identity and economic fields only. No payment methods,
  // addresses, email, customer ID, checkout URLs, or unrelated custom data.
  return {transaction:Object.freeze({
    id:tx.id,status:tx.status,currency_code:tx.currency_code,updated_at:tx.updated_at,
    custom_data:Object.freeze({syllo_payment_id:custom.syllo_payment_id}),
    items:Object.freeze([Object.freeze({price:Object.freeze({id:price.id}),quantity:item.quantity})]),
    details:Object.freeze({totals:totals(details.totals),payout_totals:totals(details.payout_totals),
      adjusted_totals:totals(details.adjusted_totals),adjusted_payout_totals:totals(details.adjusted_payout_totals)}),
  })};
}

/** Stable observed read, NOT a remotely atomic financial snapshot. The caller
 * must also reconcile local payment state, later source changes, and payouts.
 * All requests use a canonical same-environment host and no redirects. */
export async function collectStableRevenueRead(config:Config,transactionId:string,fetchImpl:typeof fetch):Promise<StableRevenueRead>{
  const origin=config.environment==='production'?'https://api.paddle.com':config.environment==='sandbox'?'https://sandbox-api.paddle.com':null;
  const prefix=config.environment==='production'?'pdl_live_':'pdl_sdbx_';
  if(!origin||config.apiBase!==origin||typeof config.apiKey!=='string'||!config.apiKey.startsWith(prefix)
    ||config.apiKey.trim()!==config.apiKey||!idIs(transactionId,'txn')||typeof fetchImpl!=='function')return unknown('INVALID_REQUEST');
  const url=new URL('/transactions/'+transactionId,origin).href;
  const deadline=AbortSignal.timeout(30_000);
  const guarded=(async(input:RequestInfo|URL,init?:RequestInit)=>{
    if(deadline.aborted)throw new Error('deadline');
    return fetchImpl(input,{...init,signal:AbortSignal.any(init?.signal?[deadline,init.signal]:[deadline])});
  }) as typeof fetch;
  const read=async():Promise<{transaction:Readonly<Json>}|{reason:Failure}>=>{
    try{
      const response=await guarded(url,{method:'GET',headers:{Authorization:'Bearer '+config.apiKey,Accept:'application/json'},
        redirect:'error',signal:AbortSignal.timeout(15_000)});
      if(deadline.aborted)return{reason:'TIMEOUT'};
      if(!response.ok||response.status!==200||response.redirected||(response.url&&response.url!==url))return{reason:'TRANSACTION_UNAVAILABLE'};
      const body=obj(await response.json());
      if(deadline.aborted)return{reason:'TIMEOUT'};
      return projection(body?.data,transactionId);
    }catch{return{reason:deadline.aborted?'TIMEOUT':'TRANSACTION_UNAVAILABLE'};}
  };
  const before=await read();
  if('reason' in before)return unknown(before.reason);
  const history=await collectAdjustmentHistory(config,transactionId,guarded);
  if(deadline.aborted)return unknown('TIMEOUT');
  if(!isCollectedAdjustmentHistory(history,config.environment,transactionId))return unknown('ADJUSTMENTS_INCOMPLETE');
  const after=await read();
  if('reason' in after)return unknown(after.reason);
  if(JSON.stringify(before.transaction)!==JSON.stringify(after.transaction))return unknown('SOURCE_CHANGED');
  return Object.freeze({state:'stable',transaction:after.transaction,history});
}
