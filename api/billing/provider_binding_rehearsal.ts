/**
 * OFFLINE integration rehearsal between separately unmerged #265 / #270.
 * No app callers, no paid transport, no dispatch capability. "recorded" means
 * a synthetic accounting result only. No provider authorization is returned.
 */
import type { BillingSql, CreditsSql } from '../ai/credits';
import { recordEarnedBackingTx } from './earned_backing_rehearsal';
import { readCurrentRevenue, REVENUE_EVIDENCE_FRESH_MS } from './durable_revenue_evidence';

type Identity = {userId:string;operationId:string;runId:string};
type Attempt = Identity & {attemptId:string;inputTokens:number;requestedOutput:number};
type Result = {state:'recorded'} | {state:'refused';reason:string};
const RATE='sol-standard-2026-12-27-cushion-v1';
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const idOk=(id:Identity)=>!!id&&uuid(id.userId)&&uuid(id.runId)&&typeof id.operationId==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(id.operationId);
const positive=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,17}$/.test(v);
const nonnegative=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,17})$/.test(v);
class Refusal extends Error {}
function requireThat(condition:unknown,reason:string):asserts condition { if(!condition)throw new Refusal(reason); }
const one=async(tx:CreditsSql,q:string,p:readonly unknown[]=[])=>{
  const rows=await tx.unsafe(q,p);
  return rows.length===1?rows[0]:null;
};
async function transaction(sql:BillingSql,fn:(tx:CreditsSql)=>Promise<void>):Promise<Result>{
  try{
    await sql.begin(async tx=>{
      await tx.unsafe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await fn(tx);
    });
    return {state:'recorded'};
  }catch(e){return {state:'refused',reason:e instanceof Refusal?e.message:'DATABASE_UNAVAILABLE'};}
}

/** Take the global #265 policy row FIRST, before any payment/account/op/lot
 * lock. Its own functions update that row; #270 uses payment→account→op→lot.
 * No lock ordering or authorization assumptions on a caller-supplied price.
 */
async function policy(tx:CreditsSql){
  const p=await one(tx,`SELECT operation_limit_nano_usd::text AS limit,enabled,freeze_reason,payment_environment
    FROM public.provider_budget_policy WHERE singleton FOR UPDATE`);
  requireThat(p&&p.enabled===true&&p.freeze_reason===null&&p.payment_environment==='production'
    &&positive(p.limit)&&BigInt(p.limit)<=300_000_000n,'POLICY_UNAVAILABLE');
  return p.limit;
}

/** The only operation bound comes from the locked exact #265 policy. The
 * #270 hold, #265 run, and immutable identity binding commit together,
 * otherwise none do. A commit-ack loss refuses; callers must never retry to
 * obtain permission. Duplicate operation IDs retain the first hold unchanged.
 */
export async function rehearseBoundRun(sql:BillingSql,id:Identity):Promise<Result>{
  if(!idOk(id))return {state:'refused',reason:'INVALID'};
  return transaction(sql,async tx=>{
    const limit=await policy(tx);
    const result=await recordEarnedBackingTx(tx,{userId:id.userId,operationId:id.operationId,worstCaseNanoUsd:limit});
    requireThat(result.state==='recorded',result.state==='refused'?result.reason:'NOT_BACKED');
    const opened=await one(tx,'SELECT public.open_provider_reply_run($1,$2,$3) AS status',[id.userId,id.operationId,id.runId]);
    requireThat(opened?.status==='opened','PROVIDER_RUN_REFUSED');
    const binding=await one(tx,`INSERT INTO revenue_evidence_private.provider_run_rehearsal_bindings
      (operation_id,run_id,account_key,payment_id,lot_id,limit_nano_usd,payment_environment,rate_version)
      SELECT h.operation_id,b.run_id,b.account_key,h.payment_id,p.lot_id,b.limit_nano_usd,b.payment_environment,b.rate_version
      FROM revenue_evidence_private.exposure_rehearsal_holds h JOIN public.payments p ON p.id=h.payment_id
      JOIN public.provider_reply_budgets b USING(operation_id)
      JOIN public.ai_operation_lots ol ON ol.operation_id=h.operation_id AND ol.lot_id=p.lot_id
      WHERE h.operation_id=$1 AND b.run_id=$2 AND p.user_id=$3
        AND b.account_key=public.provider_budget_key($3::uuid) AND b.payment_environment='production'
        AND b.limit_nano_usd=h.reserved_nano_usd AND b.limit_nano_usd=$4::bigint AND b.rate_version=$5
      RETURNING operation_id`,[id.operationId,id.runId,id.userId,limit,RATE]);
    requireThat(binding?.operation_id===id.operationId,'BINDING_MISMATCH');
  });
}

/** Exercise the draft provider reservation only after rechecking the same
 * immutable owner/run/payment/lot/cap identity, and fresh currently retained
 * earned backing. Calls the existing exact SQL token guard. Never returns
 * a provider hold/token budget or actual dispatch authorization.
 */
export async function rehearseBoundAttempt(sql:BillingSql,id:Attempt):Promise<Result>{
  if(!idOk(id)||!uuid(id.attemptId)||!Number.isInteger(id.inputTokens)||id.inputTokens<0||id.inputTokens>272000
    ||!Number.isInteger(id.requestedOutput)||id.requestedOutput<512||id.requestedOutput>4096)
    return {state:'refused',reason:'INVALID'};
  return transaction(sql,async tx=>{
    const limit=await policy(tx);
    const bound=await one(tx,`SELECT x.payment_id::text AS payment_id,x.lot_id::text AS lot_id
      FROM revenue_evidence_private.provider_run_rehearsal_bindings x
      WHERE x.operation_id=$1 AND x.run_id=$2 AND x.account_key=public.provider_budget_key($3::uuid)
        AND x.limit_nano_usd=$4::bigint AND x.payment_environment='production' AND x.rate_version=$5`,
      [id.operationId,id.runId,id.userId,limit,RATE]);
    requireThat(bound&&positive(bound.payment_id)&&positive(bound.lot_id),'BINDING_MISMATCH');
    // Explicitly preserve the payment/account/op/lot order under policy lock.
    const pay=await one(tx,'SELECT user_id::text AS owner,lot_id::text AS lot_id FROM payments WHERE id=$1 FOR UPDATE',[bound.payment_id]);
    requireThat(pay?.owner===id.userId&&pay.lot_id===bound.lot_id,'BINDING_MISMATCH');
    requireThat(await one(tx,'SELECT user_id FROM credit_accounts WHERE user_id=$1 FOR UPDATE',[id.userId]),'BINDING_MISMATCH');
    requireThat(await one(tx,'SELECT operation_id FROM ai_operations WHERE operation_id=$1 AND user_id=$2 FOR UPDATE',[id.operationId,id.userId]),'BINDING_MISMATCH');
    requireThat(await one(tx,'SELECT id FROM credit_lots WHERE id=$1 AND user_id=$2 AND payment_id=$3 FOR UPDATE',
      [bound.lot_id,id.userId,bound.payment_id]),'BINDING_MISMATCH');

    const valid=await one(tx,`SELECT 1 AS ok FROM revenue_evidence_private.provider_run_rehearsal_bindings x
      JOIN revenue_evidence_private.exposure_rehearsal_holds h ON h.operation_id=x.operation_id AND h.payment_id=x.payment_id
        AND h.reserved_nano_usd=x.limit_nano_usd
      JOIN public.provider_reply_budgets b ON b.operation_id=x.operation_id AND b.run_id=x.run_id
        AND b.account_key=x.account_key AND b.payment_environment=x.payment_environment
        AND b.limit_nano_usd=x.limit_nano_usd AND b.rate_version=x.rate_version
      JOIN public.ai_operations o ON o.operation_id=x.operation_id AND o.user_id=$2
      JOIN public.profiles pr ON pr.id=o.user_id AND pr.payment_risk_state='normal' AND pr.billing_exempt=false
      JOIN public.ai_operation_lots ol ON ol.operation_id=o.operation_id AND ol.lot_id=x.lot_id AND ol.amount=1
      WHERE x.operation_id=$1 AND (SELECT count(*) FROM public.ai_operation_lots WHERE operation_id=x.operation_id)=1
        AND public.provider_budget_paid_backing(x.operation_id,x.payment_environment,o.state='reserved')`,
      [id.operationId,id.userId]);
    requireThat(valid?.ok===1,'BINDING_MISMATCH');
    const money=await one(tx,`SELECT max_total_nano_usd::text AS total,max_operation_nano_usd::text AS operation,minimum_remainder_nano_usd::text AS remainder,
      reserved_nano_usd::text AS reserved,(SELECT COALESCE(sum(reserved_nano_usd),0)::text
        FROM revenue_evidence_private.exposure_rehearsal_holds h WHERE h.payment_id=b.payment_id) AS recorded
      FROM revenue_evidence_private.exposure_rehearsal_budgets b WHERE payment_id=$1 FOR UPDATE`,[bound.payment_id]);
    requireThat(money&&positive(money.total)&&positive(money.operation)&&positive(money.remainder)&&nonnegative(money.reserved)&&money.recorded===money.reserved,
      'UNKNOWN_BACKING');
    const current=await readCurrentRevenue(tx,bound.payment_id);
    requireThat(current.state==='known','UNKNOWN_BACKING');
    requireThat(BigInt(limit)<=BigInt(money.operation)&&BigInt(money.reserved)<=BigInt(money.total)&&BigInt(money.reserved)+BigInt(money.remainder)<=BigInt(current.adjustedUsdEarningsCents)*10_000_000n,
      'EXPOSURE_EXHAUSTED');
    const attempt=await one(tx,`SELECT status,reserved_nano_usd::text AS reserved FROM public.reserve_provider_reply_attempt($1,$2,$3,$4,$5,$6)`,
      [id.userId,id.operationId,id.runId,id.attemptId,id.inputTokens,id.requestedOutput]);
    requireThat(attempt?.status==='held','PROVIDER_ATTEMPT_REFUSED');
    requireThat(positive(attempt.reserved)&&BigInt(attempt.reserved)<=BigInt(limit),'PROVIDER_BOUND_MISMATCH');
    const fresh=await one(tx,"SELECT clock_timestamp() <= $1::timestamptz + ($2::integer * interval '1 millisecond') AS ok",
      [current.observedAt,REVENUE_EVIDENCE_FRESH_MS]);
    requireThat(fresh?.ok===true,'UNKNOWN_BACKING');
  });
}
