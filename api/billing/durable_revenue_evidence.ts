/**
 * OFFLINE DRAFT: append-only accounting evidence only, not a spend/grant gate.
 * No connection acquisition, provider or Paddle transport, or route mounting.
 */
import { createHash } from 'node:crypto';
import type { BillingSql, CreditsSql } from '../ai/credits';
import { evaluateRevenueFromAdjustmentHistory, isCollectedAdjustmentHistory, type AdjustmentHistory } from './adjustment_history';
import type { PaymentEvidence, RevenueSnapshot } from './revenue_snapshot';
import type { PaddleConfig } from './paddle';
import { collectStableRevenueRead } from './stable_revenue_read';

type Json = Record<string, unknown>;
type Reason = Extract<RevenueSnapshot,{state:'unknown'}>['reason'] | 'LOCAL_CHANGED' | 'STALE_SOURCE' | 'SOURCE_CONFLICT'
  | 'STALE_CAPTURE' | 'UNVERIFIED_SOURCE_REVISION' | 'INELIGIBLE_LOCAL_PAYMENT' | 'DATABASE_UNAVAILABLE' | 'NO_OBSERVATION';
export type StoredRevenue = {state:'known'; originalUsdEarningsCents:string; adjustedUsdEarningsCents:string; observedAt:string}
  | {state:'unknown'; reason:Reason};
const unknown = (reason:Reason):StoredRevenue => ({state:'unknown',reason});
const obj=(v:unknown):Json|null => typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Json:null;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const money=(v:unknown):string|null=>typeof v==='string'&&/^(0|[1-9]\d{0,17})$/.test(v)&&v.trim()===v?v:null;
const idIs=(v:string)=>/^[1-9]\d{0,17}$/.test(v);
export const REVENUE_EVIDENCE_FRESH_MS=60_000;
const CLOCK_SKEW_MS=2_000;
function epoch(v:unknown):number|null {
  const n=v instanceof Date?v.getTime():typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)?Date.parse(v):NaN;
  return Number.isFinite(n)?n:null;
}
const sqlTime=(v:unknown):number|null=>v instanceof Date||typeof v==='string'?Number.isFinite(new Date(v).getTime())?new Date(v).getTime():null:null;
type Context = Readonly<{payment:Readonly<PaymentEvidence>; localFingerprint:string; loadedAtMs:number}>;
const contexts=new WeakSet<Context>();

// Include all payment state that matters for economic identity, plus exact
// PostgreSQL timestamp text (not millisecond-rounded JS Date). Only the hash
// is persisted, not the transaction ID, price ID, currency or raw payment row.
const paymentColumns=`p.id::text AS payment_id,p.environment,p.checkout_state,p.dispute_state,p.package_id,p.package_version,
  p.credits_purchased,p.paddle_price_id,p.paddle_transaction_id,p.currency,p.amount_total::text AS amount_total,
  p.refunded_amount::text AS refunded_amount,p.updated_at::text AS payment_updated_at`;
function mapPayment(r:Json):PaymentEvidence {
  return {id:String(r.payment_id),environment:r.environment as PaymentEvidence['environment'],checkout_state:String(r.checkout_state),
    dispute_state:String(r.dispute_state),package_id:String(r.package_id),package_version:Number(r.package_version),
    credits_purchased:Number(r.credits_purchased),paddle_price_id:String(r.paddle_price_id??''),
    paddle_transaction_id:String(r.paddle_transaction_id??''),currency:String(r.currency??''),
    amount_total:String(r.amount_total??''),refunded_amount:String(r.refunded_amount??'')};
}
const fingerprint=(r:Json)=>digest([mapPayment(r),r.payment_updated_at]);
const eligible=(p:PaymentEvidence)=>p.environment==='production'&&p.checkout_state==='completed'&&p.dispute_state==='none'
  &&money(p.amount_total)!==null&&money(p.refunded_amount)!==null&&BigInt(p.amount_total)>BigInt(p.refunded_amount??'0');
const q=async(sql:CreditsSql,text:string,params:readonly unknown[]=[])=>sql.unsafe(text,params);

interface Projection { sourceMs:number|null; sourceDigest:string|null; captureMs:number; complete:boolean; result:StoredRevenue }
function project(ctx:Context, transaction:unknown, history:AdjustmentHistory):Projection {
  const p=ctx.payment;
  const complete=isCollectedAdjustmentHistory(history,p.environment,p.paddle_transaction_id);
  const captured=complete?history.startedAtMs:ctx.loadedAtMs;
  const failed=(reason:Reason):Projection=>({sourceMs:null,sourceDigest:null,captureMs:captured,complete,result:unknown(reason)});
  if(!complete)return failed('ADJUSTMENTS_INCOMPLETE');
  if(!Number.isFinite(history.startedAtMs)||!Number.isFinite(history.completedAtMs)||history.startedAtMs<ctx.loadedAtMs
    ||history.completedAtMs<history.startedAtMs)return failed('STALE_CAPTURE');
  const tx=obj(transaction);
  if(!tx||tx.id!==p.paddle_transaction_id)return failed('TRANSACTION_MISMATCH');
  const timestamps=[epoch(tx.updated_at),...history.adjustments.map(a=>epoch(a.updated_at))];
  if(timestamps.some(t=>t===null))return failed('UNVERIFIED_SOURCE_REVISION');
  const sourceMs=Math.max(...timestamps as number[]);
  if(sourceMs>history.completedAtMs+CLOCK_SKEW_MS)return failed('UNVERIFIED_SOURCE_REVISION');
  const evaluated=evaluateRevenueFromAdjustmentHistory(p,transaction,history);
  let result:StoredRevenue;
  if(evaluated.state==='known'){
    // The evaluator has validated the original USD payout arithmetic, even
    // when the returned earnings are adjusted. Do not copy any other fields.
    const original=money(obj(obj(tx.details)?.payout_totals)?.earnings),adjusted=money(evaluated.reportedUsdEarningsCents);
    if(original===null||adjusted===null||BigInt(adjusted)<=0n||BigInt(adjusted)>BigInt(original))return failed('MISSING_OR_CONTRADICTORY_TOTALS');
    result={state:'known',originalUsdEarningsCents:original,adjustedUsdEarningsCents:adjusted,observedAt:new Date(captured).toISOString()};
  }else result=unknown(evaluated.reason);
  // Digest only minimized economic result + already vetted adjustment
  // projection; omit observedAt so repeated identical captures can refresh.
  const economic=result.state==='known'?['known',result.originalUsdEarningsCents,result.adjustedUsdEarningsCents]:['unknown',result.reason];
  return {sourceMs,sourceDigest:digest([economic,p.package_id,p.package_version,p.credits_purchased,p.paddle_price_id,p.currency,p.amount_total,p.refunded_amount,history.adjustments]),captureMs:captured,complete,result};
}

/** Existing PostgreSQL injection used by billing; no production wiring. */
export class DurableRevenueEvidenceStore {
  constructor(private readonly sql:BillingSql){}
  async loadPayment(paymentId:string):Promise<Context|null>{
    if(!idIs(paymentId))return null;
    try{
      const [row]=await q(this.sql,`SELECT ${paymentColumns} FROM public.payments p WHERE p.id=$1`,[paymentId]);
      if(!row)return null;
      const context=Object.freeze({payment:Object.freeze(mapPayment(row)),localFingerprint:fingerprint(row),loadedAtMs:Date.now()});
      contexts.add(context);return context;
    }catch{return null;}
  }
  async ingest(context:Context,transaction:unknown,history:AdjustmentHistory):Promise<StoredRevenue>{
    if(!context||!contexts.has(context))return unknown('UNVERIFIED_SOURCE_REVISION');
    let candidate:Projection;
    try{candidate=project(context,transaction,history);}
    catch{candidate={sourceMs:null,sourceDigest:null,captureMs:context.loadedAtMs,complete:false,result:unknown('UNVERIFIED_SOURCE_REVISION')};}
    return this.persist(context,candidate);
  }
  /** Preferred unmounted flow: load local payment, bracket the adjustment scan
   * with transaction reads, then append the vetted projection under row lock.
   * A failed read invalidates a prior observation if the DB is available. */
  async observe(paymentId:string,config:Pick<PaddleConfig,'environment'|'apiBase'|'apiKey'>,fetchImpl:typeof fetch):Promise<StoredRevenue>{
    const context=await this.loadPayment(paymentId);
    if(!context)return unknown('NO_OBSERVATION');
    const reject=(reason:Reason)=>this.persist(context,{sourceMs:null,sourceDigest:null,captureMs:context.loadedAtMs,complete:false,result:unknown(reason)});
    if(!eligible(context.payment)||context.payment.environment!==config.environment)return reject('INELIGIBLE_LOCAL_PAYMENT');
    let read:Awaited<ReturnType<typeof collectStableRevenueRead>>;
    try{read=await collectStableRevenueRead(config,context.payment.paddle_transaction_id,fetchImpl);}
    catch{return reject('UNVERIFIED_SOURCE_REVISION');}
    if(read.state!=='stable'){
      return reject(read.reason==='ADJUSTMENTS_INCOMPLETE'?'ADJUSTMENTS_INCOMPLETE':
        read.reason==='TRANSACTION_MISMATCH'?'TRANSACTION_MISMATCH':'UNVERIFIED_SOURCE_REVISION');
    }
    return this.ingest(context,read.transaction,read.history);
  }
  private async persist(context:Context,candidate:Projection):Promise<StoredRevenue>{
    try{
      return await this.sql.begin(async tx=>{
        // Serialize observations with changes to this specific payment row;
        // never acquire/modify credit accounts, lots, grants or spend budgets.
        const [local]=await q(tx,`SELECT ${paymentColumns},clock_timestamp() AS db_now FROM public.payments p WHERE p.id=$1 FOR UPDATE`,[context.payment.id]);
        if(!local)return unknown('LOCAL_CHANGED');
        const currentFingerprint=fingerprint(local), now=sqlTime(local.db_now);
        const reject=(reason:Reason,preserveSource=false)=>{candidate={...candidate,result:unknown(reason),
          sourceMs:preserveSource?candidate.sourceMs:null,sourceDigest:preserveSource?candidate.sourceDigest:null};};
        if(currentFingerprint!==context.localFingerprint)reject('LOCAL_CHANGED');
        else if(!eligible(mapPayment(local)))reject('INELIGIBLE_LOCAL_PAYMENT');
        else if(now===null||candidate.captureMs>now+CLOCK_SKEW_MS||now-candidate.captureMs>REVENUE_EVIDENCE_FRESH_MS
          ||now-context.loadedAtMs>REVENUE_EVIDENCE_FRESH_MS)reject('STALE_CAPTURE');
        if(candidate.sourceMs!==null){
          const [prior]=await q(tx,`SELECT source_updated_at,source_digest,reason FROM revenue_evidence_private.observations
            WHERE payment_id=$1 AND source_updated_at IS NOT NULL ORDER BY source_updated_at DESC,
              CASE WHEN reason='SOURCE_CONFLICT' THEN 0 ELSE 1 END,id DESC LIMIT 1`,[context.payment.id]);
          if(prior){
            const watermark=sqlTime(prior.source_updated_at);
            if(watermark===null||candidate.sourceMs<watermark)reject('STALE_SOURCE');
            else if(candidate.sourceMs===watermark&&(prior.reason==='SOURCE_CONFLICT'||prior.source_digest!==candidate.sourceDigest))reject('SOURCE_CONFLICT',true);
          }
        }
        const known=candidate.result.state==='known'?candidate.result:null;
        if(candidate.captureMs> (now??0)+CLOCK_SKEW_MS || !Number.isFinite(candidate.captureMs))candidate.captureMs=now??Date.now();
        await q(tx,`INSERT INTO revenue_evidence_private.observations
          (payment_id,environment,local_fingerprint,source_updated_at,source_digest,capture_started_at,status,reason,
            adjustments_complete,original_earnings_usd_cents,adjusted_earnings_usd_cents)
          VALUES($1,$2,$3,$4::timestamptz,$5,$6::timestamptz,$7,$8,$9,$10,$11)`,
          [context.payment.id,local.environment,currentFingerprint,candidate.sourceMs===null?null:new Date(candidate.sourceMs).toISOString(),
            candidate.sourceDigest,new Date(candidate.captureMs).toISOString(),candidate.result.state,
            candidate.result.state==='unknown'?candidate.result.reason:null,candidate.complete,known?.originalUsdEarningsCents??null,known?.adjustedUsdEarningsCents??null]);
        return candidate.result;
      });
    }catch{return unknown('DATABASE_UNAVAILABLE');}
  }
  async current(paymentId:string):Promise<StoredRevenue>{
    return readCurrentRevenue(this.sql,paymentId);
  }
}

/** One snapshot, by itself never spend authority. A separate draft rehearsal
 * can call this through its existing transaction after locking the payment. */
export async function readCurrentRevenue(sql:CreditsSql,paymentId:string):Promise<StoredRevenue>{
    if(!idIs(paymentId))return unknown('NO_OBSERVATION');
    try{
      // One SQL snapshot; not a lock or permission to spend after this read.
      const [r]=await q(sql,`SELECT ${paymentColumns},clock_timestamp() AS db_now,
        o.local_fingerprint,o.capture_started_at,o.status AS evidence_status,o.reason,o.adjustments_complete,
        o.original_earnings_usd_cents::text AS original,o.adjusted_earnings_usd_cents::text AS adjusted
        FROM public.payments p LEFT JOIN LATERAL (
          SELECT * FROM revenue_evidence_private.observations WHERE payment_id=p.id ORDER BY id DESC LIMIT 1
        ) o ON true WHERE p.id=$1`,[paymentId]);
      if(!r||r.evidence_status===null)return unknown('NO_OBSERVATION');
      if(!eligible(mapPayment(r)))return unknown('INELIGIBLE_LOCAL_PAYMENT');
      if(r.local_fingerprint!==fingerprint(r))return unknown('LOCAL_CHANGED');
      if(r.evidence_status!=='known')return unknown(r.reason as Reason);
      const now=sqlTime(r.db_now),capture=sqlTime(r.capture_started_at);
      if(now===null||capture===null||capture>now+CLOCK_SKEW_MS||now-capture>REVENUE_EVIDENCE_FRESH_MS)return unknown('STALE_CAPTURE');
      const original=money(r.original),adjusted=money(r.adjusted);
      if(!r.adjustments_complete||original===null||adjusted===null||BigInt(adjusted)<=0n||BigInt(adjusted)>BigInt(original))return unknown('UNVERIFIED_SOURCE_REVISION');
      return {state:'known',originalUsdEarningsCents:original,adjustedUsdEarningsCents:adjusted,observedAt:new Date(capture).toISOString()};
    }catch{return unknown('DATABASE_UNAVAILABLE');}
  }
