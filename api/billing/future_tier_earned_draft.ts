/** Unmounted synthetic integration. Reuses #344 reserve and exact #270 budget
 * and hold tables + original readCurrentRevenue (pinned rehearsal dependency).
 * No live cash ingestion, verified source writer, provider grant or send. */
import type { BillingSql, CreditsSql } from '../ai/credits';
import type { DraftQuote, ServerSelection } from './tier_quote_draft';
import { DRAFT_RATE_CARD } from './tier_quote_draft';
import { reserveBoundQuoteDraft } from './tier_quote_atomic_adapter_draft';

type CurrentRevenue = {state:'known';adjustedUsdEarningsCents:string;observedAt:string} | {state:'unknown'};
type ReadCurrentRevenue = (tx:CreditsSql,paymentId:string)=>Promise<CurrentRevenue>;
type Input = {quote:DraftQuote;selection:ServerSelection;operationId:string};
type Result = {state:'recorded_accounting_only'} | {state:'refused';reason:string};
// All changes after a successful accounting reserve must roll back on refusal.
class Denied extends Error {}
function need(value:unknown,reason:string):asserts value { if(!value)throw new Denied(reason); }
const positive=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,17}$/.test(x);
const nonnegative=(x:unknown):x is string=>typeof x==='string'&&/^(0|[1-9]\d{0,17})$/.test(x);
async function one(tx:CreditsSql,q:string,p:readonly unknown[]){
 const rows=await tx.unsafe(q,p);return rows.length===1?rows[0]:null;
}

export async function reserveFutureEarnedDraft(sql:BillingSql,input:Input,readRevenue:ReadCurrentRevenue):Promise<Result>{
 const {quote:q,selection:s,operationId:op}=input;
 try{
  await sql.begin(async tx=>{
   await tx.unsafe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
   // #344 locks payment→account→quote/config/grant/lot, rechecks exact
   // immutable grant and quote, and inserts one exact operation/lot allocation.
   const status=await reserveBoundQuoteDraft(tx,q,s,op,'openai',DRAFT_RATE_CARD.model,DRAFT_RATE_CARD.serviceTier);
   need(status==='reserved_accounting_only',status);
   const bound=await one(tx,`SELECT b.payment_id::text AS payment,b.lot_id::text AS lot,b.owner_id::text AS owner,
     b.quote_id,b.version,b.burn,b.cap::text AS cap,l.credits_consumed
     FROM tier_quote_rehearsal.bindings b JOIN public.ai_operations o USING(operation_id)
     JOIN public.ai_operation_lots ol USING(operation_id) JOIN public.credit_lots l ON l.id=ol.lot_id
     JOIN public.profiles p ON p.id=b.owner_id
     WHERE b.operation_id=$1 AND o.user_id=b.owner_id AND o.state='reserved' AND o.funding='credits'
     AND o.credits=b.burn AND o.pricing_version=b.version AND ol.amount=b.burn AND ol.lot_id=b.lot_id
     AND p.payment_risk_state='normal' AND NOT p.billing_exempt
     AND (SELECT count(*) FROM public.ai_operation_lots WHERE operation_id=b.operation_id)=1`,[op]);
   need(bound&&bound.payment===q.paymentId&&bound.lot===q.lotId&&bound.owner===q.ownerId&&bound.quote_id===q.id
     &&bound.version===q.policy&&Number(bound.burn)===q.credits&&bound.cap===String(q.maxProviderNanoUsd)&&positive(bound.cap),
     'BINDING_MISMATCH');
   const payment=String(bound.payment);
   // Original #270 reader checks latest durable observation, local
   // fingerprint, adjustment completeness and staleness under payment lock.
   const revenue=await readRevenue(tx,payment);
   need(revenue.state==='known'&&positive(revenue.adjustedUsdEarningsCents),'UNKNOWN_EARNED');
   // Earned payout is not cash. Require separately reconciled settled evidence
   // for this exact payment and the same local/source observation. No writer is
   // provided; only synthetic fixtures seed this table. No gross-sale math.
   const cash=await one(tx,`SELECT c.settled_net_nano_usd::text AS cash,o.id::text AS observation
      FROM revenue_evidence_private.future_cash_receipts c
      JOIN LATERAL (SELECT id,status,source_digest,local_fingerprint,adjusted_earnings_usd_cents
       FROM revenue_evidence_private.observations WHERE payment_id=c.payment_id ORDER BY id DESC LIMIT 1) o ON true
      WHERE c.payment_id=$1 AND o.status='known' AND o.source_digest=c.source_digest
      AND o.local_fingerprint=c.local_fingerprint AND o.adjusted_earnings_usd_cents=$2::bigint
      AND c.reconciled_at<=clock_timestamp() AND c.reconciled_at>=clock_timestamp()-interval '60 seconds'
      AND NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_cash_invalidations i WHERE i.payment_id=c.payment_id)`,
      [payment,revenue.adjustedUsdEarningsCents]);
   need(cash&&positive(cash.cash)&&positive(cash.observation),'UNKNOWN_SETTLED_CASH');
   // Retain #270's immutable single-payment exposure budget/history; no
   // separate budget that could double count the same payment. Unknown
   // historical released/delivered usage is never treated as zero.
   const history=await one(tx,`SELECT COUNT(*) FILTER(WHERE h.operation_id IS NULL OR h.payment_id<>$2::bigint)::text AS unaccounted,
     COALESCE(SUM(ol.amount) FILTER(WHERE o.state='delivered' AND h.operation_id IS NOT NULL AND h.payment_id=$2::bigint),0)::text AS consumed
     FROM public.ai_operation_lots ol JOIN public.ai_operations o USING(operation_id)
     LEFT JOIN revenue_evidence_private.exposure_rehearsal_holds h USING(operation_id)
     WHERE ol.lot_id=$1 AND o.state IN ('delivered','released')`,[q.lotId,payment]);
   need(history&&history.unaccounted==='0'&&history.consumed===String(bound.credits_consumed),'UNACCOUNTED_HISTORY');
   const policy=await one(tx,`SELECT max_total_nano_usd::text AS total,max_operation_nano_usd::text AS per_op,
     minimum_remainder_nano_usd::text AS remainder,reserved_nano_usd::text AS reserved
     FROM revenue_evidence_private.exposure_rehearsal_budgets WHERE payment_id=$1 FOR UPDATE`,[payment]);
   need(policy&&positive(policy.total)&&positive(policy.per_op)&&positive(policy.remainder)&&nonnegative(policy.reserved),'MISSING_POLICY');
   const ledger=await one(tx,`SELECT COALESCE(SUM(reserved_nano_usd),0)::text AS recorded FROM
     revenue_evidence_private.exposure_rehearsal_holds WHERE payment_id=$1`,[payment]);
   need(ledger&&ledger.recorded===policy.reserved,'UNKNOWN_HISTORY');
   const cashCap=BigInt(cash.cash),earnedCap=BigInt(revenue.adjustedUsdEarningsCents)*10_000_000n;
   const coverage=(cashCap<earnedCap?cashCap:earnedCap)-BigInt(policy.remainder);
   const cap=coverage<BigInt(policy.total)?coverage:BigInt(policy.total);
   const requested=BigInt(bound.cap);
   need(cap>0n&&requested<=BigInt(policy.per_op)&&BigInt(policy.reserved)+requested<=cap,'EXPOSURE_EXHAUSTED');
   const updated=await one(tx,`UPDATE revenue_evidence_private.exposure_rehearsal_budgets SET reserved_nano_usd=reserved_nano_usd+$2::bigint
     WHERE payment_id=$1 AND reserved_nano_usd+$2::bigint<=LEAST(max_total_nano_usd,$3::bigint)
     AND $2::bigint<=max_operation_nano_usd
     AND clock_timestamp() <= $4::timestamptz+interval '60 seconds' RETURNING payment_id`,
     [payment,bound.cap,cap.toString(),revenue.observedAt]);
   need(updated,'EXPOSURE_EXHAUSTED');
   await tx.unsafe(`INSERT INTO revenue_evidence_private.future_earned_bindings
     (operation_id,quote_id,payment_id,lot_id,owner_id,version,burn,cap,observation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
     [op,q.id,payment,q.lotId,q.ownerId,q.policy,q.credits,bound.cap,cash.observation]);
   await tx.unsafe(`INSERT INTO revenue_evidence_private.exposure_rehearsal_holds
     (operation_id,payment_id,reserved_nano_usd,observed_at) VALUES($1,$2,$3,$4)`,[op,payment,bound.cap,revenue.observedAt]);
  });
  return {state:'recorded_accounting_only'};
 }catch(e){return {state:'refused',reason:e instanceof Denied?e.message:'DATABASE_OR_ACK_UNCERTAIN'};}
}
