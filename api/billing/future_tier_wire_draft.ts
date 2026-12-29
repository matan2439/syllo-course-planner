/** REVIEW ONLY. Atomic exact-body synthetic claim in the actual #265 budget
 * tables, tied to #348 earned/cash and #344 quote. No runtime or API caller,
 * no real count or send. Existing #346 meter still returns only refusal. */
import {createHash} from 'node:crypto';
import type {BillingSql,CreditsSql} from '../ai/credits';
import type {DraftQuote,ServerSelection} from './tier_quote_draft';
const URL='https://api.openai.com/v1/responses',RATE='sol-standard-2026-12-27-cushion-v1';
type KnownRevenue={state:'known';adjustedUsdEarningsCents:string;observedAt:string}|{state:'unknown'};
type Reader=(tx:CreditsSql,payment:string)=>Promise<KnownRevenue>;
type Json=Record<string,unknown>;
type Identity={quote:DraftQuote;selection:ServerSelection;operationId:string;runId:string;attemptId:string};
type Proof={body:string;wireDigest:string;countDigest:string;input:number;output:number;rate:string};
type ClaimResult={state:'claimed_synthetic_only'}|{state:'refused';reason:string};
type WireDeps={count:(payload:Json,signal?:AbortSignal)=>Promise<number>;send:typeof fetch};
type OriginalFactory=(apiKey:string,wire:typeof fetch)=>WireDeps;
type Project=(payload:unknown)=>Json;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const positive=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,17}$/.test(v);
const nonnegative=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,17})$/.test(v);
class Denied extends Error {}
function need(v:unknown,reason:string):asserts v {if(!v)throw new Denied(reason);}
async function one(tx:CreditsSql,q:string,p:readonly unknown[]=[]){
 const rows=await tx.unsafe(q,p);return rows.length===1?rows[0]:null;
}
// No exported claim function that can take raw caller count or bytes.
async function claim(sql:BillingSql,id:Identity,p:Proof,readRevenue:Reader):Promise<ClaimResult>{
 const q=id.quote,s=id.selection,op=id.operationId;
 try{
  const body=JSON.parse(p.body) as Json;
  need(p.rate===RATE&&p.wireDigest===hash(p.body)&&/^[a-f0-9]{64}$/.test(p.countDigest)
    &&body.model==='gpt-6-sol'&&body.service_tier==='default'&&body.max_output_tokens===p.output
    &&integer(p.input,1,272000)&&integer(p.output,512,4096),'WIRE_MISMATCH');
  const cost=p.input*2750+p.output*11000;
  need(integer(cost,1,300_000_000),'ATTEMPT_CAP');
  await sql.begin(async tx=>{
   await tx.unsafe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
   // Same policy row as original #265 reservation and settlement; global
   // serialization before payment/account/operation/lot locks (#284 order).
   const policy=await one(tx,`UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton RETURNING
     enabled,freeze_reason,payment_environment,operation_limit_nano_usd::text AS physical,account_exposure_limit_nano_usd::text AS account,
     global_exposure_limit_nano_usd::text AS exposure,global_total_limit_nano_usd::text AS total`);
   need(policy?.enabled===true&&policy.freeze_reason===null&&policy.payment_environment==='production'
      &&positive(policy.physical)&&positive(policy.account)&&positive(policy.exposure)&&positive(policy.total),'POLICY_UNAVAILABLE');
   const payment=await one(tx,'SELECT id::text AS id FROM public.payments WHERE id=$1 FOR UPDATE',[q.paymentId]);need(payment,'PAYMENT_MISSING');
   need(await one(tx,'SELECT user_id FROM public.credit_accounts WHERE user_id=$1 FOR UPDATE',[q.ownerId]),'ACCOUNT_MISSING');
   need(await one(tx,'SELECT operation_id FROM public.ai_operations WHERE operation_id=$1 FOR UPDATE',[op]),'OP_MISSING');
   need(await one(tx,'SELECT id FROM public.credit_lots WHERE id=$1 FOR UPDATE',[q.lotId]),'LOT_MISSING');
   // Keep reservation unfinalized until ALL future provider calls complete.
   // First-text settlement in #265 is incompatible until exact delivered
   // continuation backing is separately implemented and reviewed.
   const b=await one(tx,`SELECT x.cap::text AS cap,b.owner_id::text AS owner,b.lot_id::text AS lot,
     b.payment_id::text AS payment,b.quote_id,b.version,b.burn,b.mode,b.endpoint,b.digest,
     public.provider_budget_key(b.owner_id) AS account
     FROM revenue_evidence_private.future_earned_bindings x JOIN tier_quote_rehearsal.bindings b USING(operation_id)
     JOIN revenue_evidence_private.exposure_rehearsal_holds h USING(operation_id)
     JOIN public.ai_operations o USING(operation_id) JOIN public.ai_operation_lots ol USING(operation_id)
     JOIN public.credit_lots l ON l.id=ol.lot_id JOIN public.payments pay ON pay.id=l.payment_id
     JOIN public.profiles pr ON pr.id=b.owner_id JOIN tier_quote_rehearsal.policies pol ON pol.version=b.version
     JOIN tier_quote_rehearsal.actions act ON act.version=b.version AND act.mode=b.mode
     JOIN tier_quote_rehearsal.quotes qv ON qv.quote_id=b.quote_id
     JOIN tier_quote_rehearsal.grants g ON g.lot_id=b.lot_id
     JOIN tier_quote_rehearsal.packages pkg ON pkg.version=g.version AND pkg.package_id=g.package_id AND pkg.package_version=g.package_version
     WHERE b.operation_id=$1 AND b.quote_id=x.quote_id AND b.owner_id=x.owner_id AND b.lot_id=x.lot_id AND b.payment_id=x.payment_id
      AND b.version=x.version AND b.burn=x.burn AND b.cap=x.cap AND h.payment_id=x.payment_id AND h.reserved_nano_usd=x.cap
      AND o.user_id=b.owner_id AND o.state='reserved' AND o.funding='credits' AND o.credits=b.burn
      AND o.pricing_version=b.version AND o.endpoint=b.endpoint AND o.provider='openai' AND o.model='gpt-6-sol'
      AND ol.amount=b.burn AND ol.lot_id=b.lot_id AND l.user_id=b.owner_id AND l.source_class='purchased'
      AND l.state='active' AND l.revoke_pending=0 AND l.credits_reserved>=b.burn
      AND pay.id=b.payment_id AND pay.lot_id=b.lot_id AND pay.user_id=b.owner_id AND pay.environment='production'
      AND pay.checkout_state='completed' AND pay.dispute_state='none' AND pay.refunded_amount=0
      AND pr.payment_risk_state='normal' AND NOT pr.billing_exempt AND pol.enabled AND pol.provider='openai'
      AND pol.model='gpt-6-sol' AND pol.service_tier='default' AND b.cap=b.burn::bigint*pol.cap_per_credit
      AND act.endpoint=b.endpoint AND act.burn=b.burn AND pkg.tier_rank>=act.required_rank
      AND g.payment_id=b.payment_id AND g.owner_id=b.owner_id AND g.version=b.version
      AND pay.package_id=g.package_id AND pay.package_version=g.package_version
      AND pay.credits_purchased=l.credits_granted AND pay.credits_purchased=pkg.credits
      AND qv.version=b.version AND qv.mode=b.mode AND clock_timestamp()<qv.expires_at
      AND NOT EXISTS(SELECT 1 FROM public.payment_adjustments pa WHERE pa.payment_id=pay.id AND pa.status NOT IN ('rejected','reversed'))
      AND NOT EXISTS(SELECT 1 FROM public.billing_alerts ba WHERE ba.payment_id=pay.id AND ba.status='open')
      AND (SELECT count(*) FROM public.ai_operation_lots WHERE operation_id=b.operation_id)=1`,[op]);
   need(b&&b.owner===q.ownerId&&b.owner===s.verifiedOwnerId&&b.lot===q.lotId&&b.payment===q.paymentId
      &&b.quote_id===q.id&&b.version===q.policy&&Number(b.burn)===q.credits&&b.cap===String(q.maxProviderNanoUsd)
      &&b.mode===q.mode&&b.mode===s.requestedMode&&b.endpoint===q.endpoint&&b.endpoint===s.endpoint
      &&b.digest===q.requestDigest&&b.digest===s.requestDigest&&positive(b.cap),'BINDING_MISMATCH');
   const revenue=await readRevenue(tx,q.paymentId);
   need(revenue.state==='known'&&positive(revenue.adjustedUsdEarningsCents),'UNKNOWN_EARNED');
   const cash=await one(tx,`SELECT c.settled_net_nano_usd::text AS cash,e.max_total_nano_usd::text AS total,
     e.max_operation_nano_usd::text AS one_op,e.minimum_remainder_nano_usd::text AS remainder,e.reserved_nano_usd::text AS reserved,
     (SELECT COALESCE(sum(h.reserved_nano_usd),0)::text FROM revenue_evidence_private.exposure_rehearsal_holds h WHERE h.payment_id=c.payment_id) AS recorded
     FROM revenue_evidence_private.future_cash_receipts c JOIN revenue_evidence_private.exposure_rehearsal_budgets e USING(payment_id)
     JOIN LATERAL (SELECT * FROM revenue_evidence_private.observations WHERE payment_id=c.payment_id ORDER BY id DESC LIMIT 1) o ON true
     WHERE c.payment_id=$1 AND o.status='known' AND o.adjustments_complete AND o.source_digest=c.source_digest
      AND o.local_fingerprint=c.local_fingerprint AND o.adjusted_earnings_usd_cents=$2::bigint
      AND o.capture_started_at>=clock_timestamp()-interval '60 seconds'
      AND c.reconciled_at BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_cash_invalidations i WHERE i.payment_id=c.payment_id)
      FOR UPDATE OF e`,[q.paymentId,revenue.adjustedUsdEarningsCents]);
   need(cash&&positive(cash.cash)&&positive(cash.total)&&positive(cash.one_op)&&positive(cash.remainder)
      &&nonnegative(cash.reserved)&&cash.recorded===cash.reserved,'UNKNOWN_SETTLED_CASH');
   const cashNet=BigInt(cash.cash),earn=BigInt(revenue.adjustedUsdEarningsCents)*10_000_000n;
   const coverage=(cashNet<earn?cashNet:earn)-BigInt(cash.remainder);
   need(BigInt(b.cap)<=BigInt(cash.one_op)&&BigInt(cash.reserved)<=BigInt(cash.total)
      &&BigInt(cash.reserved)<=coverage,'CASH_EXHAUSTED');
   // Use original shared #265 tables. Future caps are per quote; physical
   // attempts stay within #265 300m ceiling and current operator limits.
   const existing=await one(tx,`SELECT r.run_id::text AS run,r.cap::text AS cap,b.closed_at,b.blocked,
      clock_timestamp()<b.lease_expires_at AS active,b.rate_version
      FROM revenue_evidence_private.future_wire_runs r JOIN public.provider_reply_budgets b USING(operation_id)
      WHERE r.operation_id=$1`,[op]);
   const physical=BigInt(policy.physical)<BigInt(b.cap)?BigInt(policy.physical):BigInt(b.cap);
   need(BigInt(cost)<=physical,'ATTEMPT_CAP');
   if(existing){
    need(existing.run===id.runId&&existing.cap===b.cap&&existing.closed_at===null&&existing.blocked===false
      &&existing.active===true&&existing.rate_version===RATE,'INACTIVE_RUN');
   }else{
    await tx.unsafe('INSERT INTO revenue_evidence_private.future_wire_runs VALUES($1,$2,$3,$4)',[op,id.runId,q.id,b.cap]);
    // No separate expenditure ledger. Native budget remains physical cap.
    await tx.unsafe(`INSERT INTO public.provider_reply_budgets(operation_id,account_key,payment_environment,run_id,lease_expires_at,rate_version,limit_nano_usd)
      VALUES($1,$2,'production',$3,clock_timestamp()+interval '5 minutes',$4,$5)`,[op,b.account,id.runId,RATE,physical.toString()]);
   }
   need(!(await tx.unsafe(`SELECT 1 FROM public.provider_reply_attempts WHERE operation_id=$1 AND state<>'settled'`,[op])).length,'PENDING_ATTEMPT');
   const spend=await one(tx,`SELECT COALESCE(sum(COALESCE(a.settled_nano_usd,a.reserved_nano_usd)),0)::text AS total,
      COALESCE(sum(COALESCE(a.settled_nano_usd,a.reserved_nano_usd)) FILTER(WHERE b.account_key=$2),0)::text AS account,
      COALESCE(sum(COALESCE(a.settled_nano_usd,a.reserved_nano_usd)) FILTER(WHERE a.operation_id=$1),0)::text AS op
      FROM public.provider_reply_attempts a JOIN public.provider_reply_budgets b USING(operation_id)`,[op,b.account]);
   // Deliberately conservative: treat ALL recorded costs as exposure for
   // new-tier admission even after delivery; never omit old/unknown costs.
   need(spend&&nonnegative(spend.total)&&nonnegative(spend.account)&&nonnegative(spend.op),'UNKNOWN_SPEND');
   const total=BigInt(spend.total)+BigInt(cost);
   need(BigInt(spend.op)+BigInt(cost)<=BigInt(b.cap)&&BigInt(spend.account)+BigInt(cost)<=BigInt(policy.account)
      &&total<=BigInt(policy.total)&&total<=BigInt(policy.exposure),'EXPOSURE_EXHAUSTED');
   const lotSpend=await one(tx,`SELECT COALESCE(sum(COALESCE(a.settled_nano_usd,a.reserved_nano_usd)),0)::text AS amount,
     count(*) FILTER(WHERE c.attempt_id IS NULL)::text AS missing_claim
     FROM public.provider_reply_attempts a JOIN revenue_evidence_private.future_earned_bindings e USING(operation_id)
     LEFT JOIN revenue_evidence_private.future_wire_claims c USING(attempt_id)
     WHERE e.lot_id=$1 AND e.payment_id=$2`,[q.lotId,q.paymentId]);
   need(lotSpend&&nonnegative(lotSpend.amount)&&lotSpend.missing_claim==='0'
      &&BigInt(lotSpend.amount)+BigInt(cost)<=BigInt(cash.reserved),'LOT_EXPOSURE_EXHAUSTED');
   need(!(await tx.unsafe('SELECT 1 FROM revenue_evidence_private.future_wire_claims WHERE attempt_id=$1 OR (operation_id=$2 AND wire_digest=$3)',[id.attemptId,op,p.wireDigest])).length,'REPLAY');
   // Final fresh payment evidence after all locks. The raw wire cannot
   // start until both durable inserts and transaction ack succeed.
   need((await readRevenue(tx,q.paymentId)).state==='known','UNKNOWN_EARNED');
   need(await one(tx,`SELECT 1 FROM revenue_evidence_private.future_cash_receipts WHERE payment_id=$1
      AND reconciled_at BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()`,[q.paymentId]),'STALE_CASH');
   need(await one(tx,`SELECT 1 FROM public.provider_reply_budgets b JOIN revenue_evidence_private.future_wire_runs r USING(operation_id)
      JOIN tier_quote_rehearsal.quotes q ON q.quote_id=r.quote_id WHERE b.operation_id=$1 AND b.run_id=$2
      AND b.closed_at IS NULL AND b.blocked=false AND clock_timestamp()<b.lease_expires_at AND clock_timestamp()<q.expires_at`,[op,id.runId]),'INACTIVE_RUN');
   await tx.unsafe(`INSERT INTO revenue_evidence_private.future_wire_claims
    (attempt_id,operation_id,run_id,wire_digest,count_digest,method,destination,provider,model,service_tier,rate_version,counted_input,output_limit,held_nano_usd)
    VALUES($1,$2,$3,$4,$5,'POST',$6,'openai','gpt-6-sol','default',$7,$8,$9,$10)`,
    [id.attemptId,op,id.runId,p.wireDigest,p.countDigest,URL,RATE,p.input,p.output,cost]);
   await tx.unsafe(`INSERT INTO public.provider_reply_attempts(attempt_id,operation_id,counted_input,output_limit,reserved_nano_usd)
    VALUES($1,$2,$3,$4,$5)`,[id.attemptId,op,p.input,p.output,cost]);
  });
  return {state:'claimed_synthetic_only'};
 }catch(e){return {state:'refused',reason:e instanceof Denied?e.message:'DATABASE_OR_ACK_UNCERTAIN'};}
}

export interface SyntheticWireDeps {
 sql:BillingSql; id:Identity; readRevenue:Reader;
 originalFactory:OriginalFactory; countProjection:Project;
 syntheticCount:(body:Json)=>unknown;
 /** No real HTTP transport parameter. This callback only manufactures
  * synthetic provider response objects after the durable exact-wire claim. */
 syntheticGenerate:(body:Json)=>Promise<Json>;
 rateVersion:string;
 onClaim?:(result:ClaimResult)=>void;
}
/** Original #265 exact count→send ticket. Intercept its *actual* serialized
 * outgoing bytes at fixed wire seam; before fake generation, persist claim.
 * Never use this with live endpoint/credential/provider or current routes.
 */
export function createSyntheticFutureWire(deps:SyntheticWireDeps):WireDeps{
 let counted:{digest:string;tokens:number}|null=null;
 let claimed=false;
 const uncertain=async()=>{await deps.sql.unsafe('SELECT public.mark_provider_reply_uncertain($1,$2,$3,$4)',
    [deps.id.quote.ownerId,deps.id.operationId,deps.id.runId,deps.id.attemptId]);};
 const wire:typeof fetch=async(input,init)=>{
  const url=String(input),body=init?.body;
  need(init?.method==='POST'&&typeof body==='string'&&init.redirect==='error','WIRE_MISMATCH');
  const parsed=JSON.parse(body) as Json;
  if(url===URL+'/input_tokens'){
   const tokens=deps.syntheticCount(parsed);
   if(integer(tokens,1,272000))counted={digest:hash(body),tokens};
   return new Response(JSON.stringify({object:'response.input_tokens',input_tokens:tokens}),{headers:{'content-type':'application/json'}});
  }
  need(url===URL&&counted&&!claimed,'COUNT_UNKNOWN');
  const proof=counted;counted=null;
  need(hash(JSON.stringify(deps.countProjection(parsed)))===proof.digest,'COUNT_BODY_MISMATCH');
  need(integer(parsed.max_output_tokens,512,4096),'OUTPUT_UNKNOWN');
  const result=await claim(deps.sql,deps.id,{body,wireDigest:hash(body),countDigest:proof.digest,input:proof.tokens,
    output:parsed.max_output_tokens,rate:deps.rateVersion},deps.readRevenue);
  deps.onClaim?.(result);
  need(result.state==='claimed_synthetic_only','CLAIM_REFUSED');
  claimed=true;
  try{
   const response=await deps.syntheticGenerate(parsed);
   const usage=response.usage as Json|undefined;
   const cached=(usage?.input_tokens_details as Json|undefined)?.cached_tokens;
   const rows=await deps.sql.unsafe('SELECT status FROM public.settle_provider_reply_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [deps.id.quote.ownerId,deps.id.operationId,deps.id.runId,deps.id.attemptId,
      response.model??null,response.service_tier??null,usage?.input_tokens??null,usage?.output_tokens??null,cached??null,response.status??null]);
   if(rows.length!==1||rows[0].status!=='settled')throw Error('terminal usage uncertain');
   return new Response(JSON.stringify(response),{headers:{'content-type':'application/json'}});
  }catch(e){await uncertain().catch(()=>{});throw e;}
 };
 return deps.originalFactory('synthetic-no-real-provider-key',wire);
}
