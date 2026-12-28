/**
 * OFFLINE DRAFT: rehearsal of a payment-scoped exposure reservation, never a
 * provider dispatch capability. No callers, runtime enable flag or policy
 * values. Policy rows are explicitly seeded in synthetic tests only.
 *
 * Existing provider budget guard independently reserves exact token costs.
 * This prototype accounts for a whole operation's worst-case bound once,
 * conservatively never releasing it (even on failure or a refund).
 */
import type { BillingSql, CreditsSql } from '../ai/credits';
import { readCurrentRevenue, REVENUE_EVIDENCE_FRESH_MS } from './durable_revenue_evidence';

type RehearsalResult = {state:'recorded'} | {state:'refused';reason:
  'INVALID'|'NOT_PAID_RESERVATION'|'UNKNOWN_BACKING'|'MISSING_POLICY'|'DUPLICATE'|'UNACCOUNTED_HISTORY'|'EXPOSURE_EXHAUSTED'|'DATABASE_UNAVAILABLE'};
const refuse=(reason:Extract<RehearsalResult,{state:'refused'}>['reason']):RehearsalResult=>({state:'refused',reason});
const positive=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,17}$/.test(v);
const nonnegative=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,17})$/.test(v);

/** Inputs are server-side identities of an already-reserved operation, not
 * browser values. Single purchased lot is the deliberately narrow first
 * contract; mixed/noncash lots, old unknown usage and refunds fail closed. */
export async function rehearseEarnedBacking(sql:BillingSql, input:{userId:string;operationId:string;worstCaseNanoUsd:string}):Promise<RehearsalResult>{
  if(typeof input?.userId!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.userId)
    ||typeof input.operationId!=='string'||! /^[A-Za-z0-9:_-]{1,128}$/.test(input.operationId)
    ||!positive(input.worstCaseNanoUsd))return refuse('INVALID');
  try{
    return await sql.begin(async tx=>{
      // Require fresh statement snapshots after waiting on the payment lock.
      await tx.unsafe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      return recordEarnedBackingTx(tx,input);
    });
  }catch{return refuse('DATABASE_UNAVAILABLE');}
}

/** Offline-only transaction seam. Caller must already have opened a READ
 * COMMITTED transaction and propagate failures to rollback. Never dispatch.
 * The standalone wrapper preserves the original behavior above. */
export async function recordEarnedBackingTx(tx:CreditsSql,input:{userId:string;operationId:string;worstCaseNanoUsd:string}):Promise<RehearsalResult>{
  if(typeof input?.userId!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.userId)
    ||typeof input.operationId!=='string'||! /^[A-Za-z0-9:_-]{1,128}$/.test(input.operationId)
    ||!positive(input.worstCaseNanoUsd))return refuse('INVALID');
  // Preliminary identity only; every field is rechecked under locks.
  const rows=await tx.unsafe(`SELECT l.payment_id::text AS payment_id
    FROM public.ai_operations o JOIN public.ai_operation_lots ol USING(operation_id)
    JOIN public.credit_lots l ON l.id=ol.lot_id
    WHERE o.operation_id=$1 AND o.user_id=$2`,[input.operationId,input.userId]);
  if(rows.length!==1||!positive(rows[0].payment_id))return refuse('NOT_PAID_RESERVATION');
  const paymentId=rows[0].payment_id;
  // Match existing adjustment path: payment BEFORE account, then op/lot.
  // Revenue ingestion takes the same payment lock. Re-read in subsequent
  // statements; the budget counter update also has an atomic cap predicate.
  const [pay]=await tx.unsafe(`SELECT user_id::text AS user_id,lot_id::text AS lot_id,credits_purchased,environment
    FROM public.payments WHERE id=$1 FOR UPDATE`,[paymentId]);
  if(!pay||pay.user_id!==input.userId||pay.environment!=='production'||!positive(pay.lot_id))return refuse('NOT_PAID_RESERVATION');
  const [account]=await tx.unsafe('SELECT user_id FROM public.credit_accounts WHERE user_id=$1 FOR UPDATE',[input.userId]);
  if(!account)return refuse('NOT_PAID_RESERVATION');
  const [op]=await tx.unsafe(`SELECT user_id::text AS user_id,state,funding,credits FROM public.ai_operations
    WHERE operation_id=$1 FOR UPDATE`,[input.operationId]);
  const [profile]=await tx.unsafe('SELECT payment_risk_state,billing_exempt FROM public.profiles WHERE id=$1',[input.userId]);
  if(!op||op.user_id!==input.userId||op.state!=='reserved'||op.funding!=='credits'||Number(op.credits)!==1
    ||!profile||profile.payment_risk_state!=='normal'||profile.billing_exempt!==false)return refuse('NOT_PAID_RESERVATION');
  const lots=await tx.unsafe(`SELECT l.id::text AS lot_id,l.payment_id::text AS payment_id,l.user_id::text AS user_id,
    l.source_class,l.state,l.credits_granted,l.credits_reserved,l.credits_consumed,l.revoke_pending,ol.amount
    FROM public.ai_operation_lots ol JOIN public.credit_lots l ON l.id=ol.lot_id
    WHERE ol.operation_id=$1 FOR UPDATE OF l`,[input.operationId]);
  const lot=lots[0];
  if(lots.length!==1||lot.lot_id!==pay.lot_id||lot.payment_id!==paymentId||lot.user_id!==input.userId
    ||lot.source_class!=='purchased'||lot.state!=='active'||Number(lot.amount)!==1||Number(lot.credits_reserved)<1
    ||Number(lot.revoke_pending)!==0||Number(lot.credits_granted)!==Number(pay.credits_purchased))return refuse('NOT_PAID_RESERVATION');
  const duplicate=await tx.unsafe('SELECT 1 FROM revenue_evidence_private.exposure_rehearsal_holds WHERE operation_id=$1',[input.operationId]);
  if(duplicate.length)return refuse('DUPLICATE');
  // Historic released requests may have cost money too. No unknown old
  // finished usage silently becomes zero — this is not backfill logic.
  const [history]=await tx.unsafe(`SELECT
    COUNT(*) FILTER (WHERE h.operation_id IS NULL)::text AS unaccounted,
    COALESCE(SUM(ol.amount) FILTER(WHERE o.state='delivered' AND h.operation_id IS NOT NULL),0)::text AS accounted_consumed
    FROM public.ai_operation_lots ol JOIN public.ai_operations o USING(operation_id)
    LEFT JOIN revenue_evidence_private.exposure_rehearsal_holds h USING(operation_id)
    WHERE ol.lot_id=$1 AND o.state IN ('delivered','released')`,[lot.lot_id]);
  // Also refuse legacy direct consumption not represented by an operation.
  if(!history||history.unaccounted!=='0'||history.accounted_consumed!==String(lot.credits_consumed))return refuse('UNACCOUNTED_HISTORY');
  const [policy]=await tx.unsafe(`SELECT max_total_nano_usd::text AS total,max_operation_nano_usd::text AS operation,
      minimum_remainder_nano_usd::text AS remainder,reserved_nano_usd::text AS reserved
    FROM revenue_evidence_private.exposure_rehearsal_budgets WHERE payment_id=$1 FOR UPDATE`,[paymentId]);
  if(!policy||!positive(policy.total)||!positive(policy.operation)||!positive(policy.remainder)||!nonnegative(policy.reserved))return refuse('MISSING_POLICY');
  const [ledger]=await tx.unsafe(`SELECT COALESCE(SUM(reserved_nano_usd),0)::text AS recorded
    FROM revenue_evidence_private.exposure_rehearsal_holds WHERE payment_id=$1`,[paymentId]);
  if(!ledger||ledger.recorded!==policy.reserved)return refuse('UNKNOWN_BACKING');
  const backing=await readCurrentRevenue(tx,paymentId);
  if(backing.state!=='known')return refuse('UNKNOWN_BACKING');
  // One cent = 10,000,000 nano-USD. No buyer-currency gross or implicit fee assumption.
  const available=BigInt(backing.adjustedUsdEarningsCents)*10_000_000n-BigInt(policy.remainder);
  const requested=BigInt(input.worstCaseNanoUsd);
  if(requested>BigInt(policy.operation)||available<=0n)return refuse('EXPOSURE_EXHAUSTED');
  const effectiveCap=available<BigInt(policy.total)?available:BigInt(policy.total);
  if(BigInt(policy.reserved)+requested>effectiveCap)return refuse('EXPOSURE_EXHAUSTED');
  const updated=await tx.unsafe(`UPDATE revenue_evidence_private.exposure_rehearsal_budgets
    SET reserved_nano_usd=reserved_nano_usd+$2::bigint
    WHERE payment_id=$1 AND reserved_nano_usd+$2::bigint <= LEAST(max_total_nano_usd,$3::bigint)
      AND $2::bigint<=max_operation_nano_usd
      AND clock_timestamp() <= $4::timestamptz + ($5::integer * interval '1 millisecond')
      RETURNING payment_id`,[paymentId,input.worstCaseNanoUsd,effectiveCap.toString(),backing.observedAt,REVENUE_EVIDENCE_FRESH_MS]);
  if(updated.length!==1)return refuse('EXPOSURE_EXHAUSTED');
  // Same transaction as counter increment; any insertion failure rolls it back.
  await tx.unsafe(`INSERT INTO revenue_evidence_private.exposure_rehearsal_holds
    (operation_id,payment_id,reserved_nano_usd,observed_at) VALUES($1,$2,$3,$4)`,
    [input.operationId,paymentId,input.worstCaseNanoUsd,backing.observedAt]);
  return {state:'recorded'};
}
