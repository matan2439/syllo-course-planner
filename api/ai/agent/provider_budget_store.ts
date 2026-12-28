/**
 * Draft durable SQL adapter for provider authorization. No runtime wiring,
 * actual model calls or database config here. The metering handler must pass
 * its server-verified user and freshly reserved operation ID, never body IDs.
 */
import type { CreditsSql } from '../credits';
import { SOL_LIMITS } from './response_budget';

type Refusal =
  | 'invalid' | 'disabled' | 'not_entitled' | 'duplicate_attempt' | 'blocked' | 'pending' | 'budget_exhausted' | 'unknown_run' | 'inactive_run';

export interface ProviderRunIdentity {
  userId: string;
  operationId: string;
  /** Fresh server-generated opaque UUID, once for the active metered operation. */
  runId: string;
}

export interface ProviderAttemptIdentity extends ProviderRunIdentity {
  /** A fresh server-generated UUID for one wire attempt; never re-authorize a replay. */
  attemptId: string;
}

export type ProviderAuthorization =
  | { dispatchAllowed: true; hold: ProviderAttemptIdentity & { outputLimit: number; reservedNanoUsd: number } }
  | { dispatchAllowed: false; status: Refusal };

export type ProviderSettlement =
  | { status: 'settled' | 'replayed' | 'conflict'; settledNanoUsd: number }
  | { status: 'uncertain' | 'disabled' | 'unknown_attempt' };

const REFUSALS: ReadonlySet<string> = new Set([
  'invalid','disabled','not_entitled','duplicate_attempt','blocked','pending','budget_exhausted','unknown_run','inactive_run',
]);

function numeric(v: unknown): number {
  // postgres.js bigint is a string; never coerce null/fraction/unknown shapes.
  if ((typeof v !== 'number' && typeof v !== 'string') ||
      (typeof v === 'string' && !/^\d+$/.test(v))) throw new Error('Invalid provider budget row');
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid provider budget row');
  return n;
}

function resultRow(rows: Array<Record<string, unknown>>) {
  if (rows.length !== 1 || typeof rows[0].status !== 'string') throw new Error('Missing provider budget authorization');
  return rows[0];
}

export interface ProviderBudgetStore {
  open(id: ProviderRunIdentity): Promise<'opened' | 'invalid' | 'disabled' | 'not_entitled' | 'duplicate_run'>;
  close(id: ProviderRunIdentity): Promise<'closed' | 'disabled' | 'unknown_run'>;
  authorize(identity: ProviderAttemptIdentity, exactInputTokens: number, requestedOutput?: number): Promise<ProviderAuthorization>;
  uncertain(identity: ProviderAttemptIdentity): Promise<'uncertain' | 'settled' | 'disabled' | 'unknown_attempt'>;
  settle(identity: ProviderAttemptIdentity, response: unknown): Promise<ProviderSettlement>;
}

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): string | null => typeof v === 'string' ? v : null;
const intOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647 ? v : null;

/**
 * Throws on database errors or malformed confirmations; caller MUST dispatch
 * only on a positive, fresh authorization. If an acknowledgment is lost,
 * the hold may already exist and no second attempt is permitted for that op.
 */
export function createProviderBudgetStore(sql: CreditsSql): ProviderBudgetStore {
  return {
    async open(id) {
      const row = resultRow(await sql.unsafe('SELECT public.open_provider_reply_run($1,$2,$3) AS status',
        [id.userId,id.operationId,id.runId]));
      if (row.status === 'opened' || row.status === 'invalid' || row.status === 'disabled' ||
          row.status === 'not_entitled' || row.status === 'duplicate_run') return row.status;
      throw new Error('Unknown provider run authorization');
    },
    async close(id) {
      const row = resultRow(await sql.unsafe('SELECT public.close_provider_reply_run($1,$2,$3) AS status',
        [id.userId,id.operationId,id.runId]));
      if (row.status === 'closed' || row.status === 'disabled' || row.status === 'unknown_run') return row.status;
      throw new Error('Unknown provider run close status');
    },
    async authorize(id, tokens, output) {
      if (intOrNull(tokens) !== tokens || (output !== undefined && intOrNull(output) !== output)) {
        return { dispatchAllowed: false, status: 'invalid' };
      }
      const row = resultRow(await sql.unsafe(
        'SELECT status, output_limit, reserved_nano_usd FROM public.reserve_provider_reply_attempt($1,$2,$3,$4,$5,$6)',
        [id.userId,id.operationId,id.runId,id.attemptId,tokens,output ?? null]));
      if (row.status === 'held') {
        const outputLimit = numeric(row.output_limit);
        const reservedNanoUsd = numeric(row.reserved_nano_usd);
        if (outputLimit < SOL_LIMITS.minOutput || outputLimit > SOL_LIMITS.outputCeiling || (output !== undefined && outputLimit > output) ||
            reservedNanoUsd !== tokens * SOL_LIMITS.maxInputNanoUsdPerToken + outputLimit * SOL_LIMITS.outputNanoUsdPerToken ||
            reservedNanoUsd > SOL_LIMITS.budgetNanoUsd) throw new Error('Invalid provider budget hold');
        return { dispatchAllowed: true, hold: { ...id, outputLimit, reservedNanoUsd } };
      }
      if (!REFUSALS.has(String(row.status))) throw new Error('Unknown provider authorization');
      return { dispatchAllowed: false, status: row.status as Refusal };
    },
    async uncertain(id) {
      const row = resultRow(await sql.unsafe(
        'SELECT public.mark_provider_reply_uncertain($1,$2,$3,$4) AS status',
        [id.userId,id.operationId,id.runId,id.attemptId]));
      if (row.status !== 'uncertain' && row.status !== 'settled' && row.status !== 'disabled' && row.status !== 'unknown_attempt') {
        throw new Error('Unknown provider uncertainty state');
      }
      return row.status;
    },
    async settle(id, response) {
      const r = object(response) ? response : {};
      const u = object(r.usage) ? r.usage : {};
      const details = object(u.input_tokens_details) ? u.input_tokens_details : {};
      // Missing cache count = no discount. Present but invalid cache metadata
      // must NOT be laundered into missing or zero. -1 is explicitly invalid.
      const cache = Object.prototype.hasOwnProperty.call(details,'cached_tokens')
        ? intOrNull(details.cached_tokens) ?? -1 : null;
      const row = resultRow(await sql.unsafe(
        'SELECT status, settled_nano_usd FROM public.settle_provider_reply_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [id.userId,id.operationId,id.runId,id.attemptId,stringOrNull(r.model),stringOrNull(r.service_tier),
          intOrNull(u.input_tokens),intOrNull(u.output_tokens),cache,stringOrNull(r.status)],
      ));
      if (row.status === 'settled' || row.status === 'replayed' || row.status === 'conflict') {
        return { status: row.status, settledNanoUsd: numeric(row.settled_nano_usd) };
      }
      if (row.status === 'uncertain' || row.status === 'disabled' || row.status === 'unknown_attempt') {
        return { status: row.status };
      }
      throw new Error('Unknown provider settlement');
    },
  };
}
