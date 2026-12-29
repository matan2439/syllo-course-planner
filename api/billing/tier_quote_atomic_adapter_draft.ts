/** REVIEW ONLY: server adapter for the unregistered tier_quote_atomic_draft.sql.
 * Never import in deployed routes. Callers must verify user and server context,
 * and persist an immutable quote before invoking. No provider grant returned.
 */
import type { CreditsSql } from '../ai/credits';
import type { DraftQuote, ServerSelection } from './tier_quote_draft';

export type BoundReservationResult = 'reserved_accounting_only' | 'denied' | 'insufficient';
export type BoundSettlementResult = 'delivered' | 'released' | 'already_settled' | 'denied';
export async function reserveBoundQuoteDraft(
  sql: CreditsSql, quote: DraftQuote, selection: ServerSelection, operationId: string,
  provider: string, model: string, serviceTier: string,
): Promise<BoundReservationResult> {
  // Values originate from immutable server quote and server-validated selection;
  // SQL checks against persisted quote, configuration, payment/grant and lot.
  const rows = await sql.unsafe(
    'SELECT status FROM tier_quote_rehearsal.reserve_bound_quote($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [selection.verifiedOwnerId, quote.id, operationId, quote.policy, selection.requestedMode, selection.endpoint,
      selection.requestDigest, provider, model, serviceTier, quote.credits, quote.maxProviderNanoUsd],
  );
  const status = rows.length === 1 ? rows[0].status : null;
  if (status === 'reserved_accounting_only' || status === 'denied' || status === 'insufficient') return status;
  throw new Error('unknown draft reservation acknowledgement; no provider dispatch');
}
export async function settleBoundQuoteDraft(
  sql: CreditsSql, quote: DraftQuote, selection: ServerSelection, operationId: string, delivered: boolean,
): Promise<BoundSettlementResult> {
  const rows = await sql.unsafe(
    'SELECT status FROM tier_quote_rehearsal.settle_bound_quote($1,$2,$3,$4,$5,$6,$7,$8)',
    [selection.verifiedOwnerId,operationId,quote.id,quote.policy,selection.requestedMode,selection.endpoint,selection.requestDigest,delivered],
  );
  const status=rows.length===1 ? rows[0].status : null;
  if(status==='delivered'||status==='released'||status==='already_settled'||status==='denied') return status;
  throw new Error('unknown draft settlement acknowledgement; reconcile without retrying a live send');
}
