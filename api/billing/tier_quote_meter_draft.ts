/**
 * REVIEW ONLY: adapter for the actual conversation/course-planner meter seam.
 * No mounted route imports this module. NEVER returns MeteredOperation or
 * provider authority. Even an exact accounting reservation is not dispatch.
 */
import { randomUUID } from 'crypto';
import type { CreditsSql } from '../ai/credits';
import type { openMeteredOperation, MeterRefusal } from '../ai/metering';
import type { OwnerRequestLike, OwnerResponseLike } from '../ai/session_owner';
import { DRAFT_RATE_CARD, type DraftQuote, type ServerSelection } from './tier_quote_draft';
import { reserveBoundQuoteDraft, settleBoundQuoteDraft } from './tier_quote_atomic_adapter_draft';

type TrustedContext = Readonly<{ quote: DraftQuote; selection: ServerSelection }>;
export interface DraftMeterDeps {
  /** Isolated synthetic accounting only; OFF by default. Not a launch switch. */
  rehearseAccountingOnly?: true;
  sql: CreditsSql;
  verifyUser: (req: OwnerRequestLike, res: OwnerResponseLike) => Promise<string | null>;
  /** SERVER validated immutable request/context digest + persisted quote.
   * Existing live schemas do NOT supply this. Never read raw request mode,
   * user, quote, digest, lot or package fields as authorization. */
  trustedContext: (req: OwnerRequestLike) => Promise<TrustedContext | null>;
  /** Must journal for reconciliation when commit acknowledgement is uncertain.
   * No retry, delivery, provider call, or automatic release based on ambiguity. */
  onUncertain: (operationId: string, phase: 'reserve' | 'release') => void;
}

export function createFutureTierRehearsalMeter(deps: DraftMeterDeps): typeof openMeteredOperation {
  const refuse = (refused: MeterRefusal = 'unavailable') => ({ refused });
  return async (req, res, opts) => {
    if (deps.rehearseAccountingOnly !== true) return refuse();
    let ctx: TrustedContext | null;
    let user: string | null;
    try {
      user = await deps.verifyUser(req, res);
      if (!user) return refuse('auth_required');
      ctx = await deps.trustedContext(req);
      if (!ctx) return refuse();
    } catch { return refuse(); }
    const { quote, selection } = ctx;
    if (selection.verifiedOwnerId !== user || quote.ownerId !== user ||
        selection.endpoint !== opts.endpoint || quote.endpoint !== opts.endpoint ||
        selection.requestedMode !== quote.mode || selection.requestDigest !== quote.requestDigest ||
        opts.model !== DRAFT_RATE_CARD.model) return refuse();

    // #344 SQL independently checks immutable quote/version/mode/endpoint/
    // digest/burn/cap under the existing payment/account/lot locks. Match
    // explicit immutable lot and payment here too: never trust a forged
    // projection or derive a future grant from legacy catalog rights.
    try {
      const rows = await deps.sql.unsafe(
        'SELECT lot_id::text AS lot, payment_id::text AS payment FROM tier_quote_rehearsal.quotes WHERE quote_id=$1 AND owner_id=$2',
        [quote.id,user]);
      if (rows.length !== 1 || rows[0].lot !== quote.lotId || rows[0].payment !== quote.paymentId) return refuse();
    } catch { return refuse(); }

    const operationId = randomUUID();
    let reserved;
    try {
      reserved = await reserveBoundQuoteDraft(deps.sql, quote, selection, operationId, 'openai', opts.model, DRAFT_RATE_CARD.serviceTier);
    } catch {
      deps.onUncertain(operationId,'reserve');
      return refuse();
    }
    if (reserved !== 'reserved_accounting_only') return refuse(reserved === 'insufficient' ? 'insufficient' : 'unavailable');

    // No provider client, grant or fallback exists in this adapter. A confirmed
    // accounting-only reservation is unstarted; return it via the real bound
    // settlement, rather than pretend the customer consumed an AI answer.
    // #265/#270/#297 cannot authorize this future operation; see draft doc.
    try {
      const settled = await settleBoundQuoteDraft(deps.sql,quote,selection,operationId,false);
      if (settled !== 'released') deps.onUncertain(operationId,'release');
    } catch { deps.onUncertain(operationId,'release'); }
    return refuse();
  };
}
