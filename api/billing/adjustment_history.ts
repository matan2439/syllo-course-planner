/**
 * OFFLINE DRAFT: read-only collection of a single transaction's complete Paddle
 * adjustment history. Existing paddleApi.listAdjustments and live reconciliation
 * are intentionally unchanged.
 * https://developer.paddle.com/api-reference/about/pagination/
 * https://developer.paddle.com/api-reference/adjustments/list-adjustments/
 */
import type { PaddleConfig, PaddleEnvironment } from './paddle';
import { evaluateRevenueSnapshot, type PaymentEvidence, type RevenueSnapshot } from './revenue_snapshot';

type Json = Record<string, unknown>;
type HistoryConfig = Pick<PaddleConfig, 'environment' | 'apiBase' | 'apiKey'>;
type IncompleteReason = 'INVALID_REQUEST' | 'REQUEST_FAILED' | 'INVALID_RESPONSE'
  | 'FOREIGN_OR_DUPLICATE_ADJUSTMENT' | 'INVALID_CURSOR' | 'PAGE_LIMIT_EXCEEDED' | 'COUNT_CONTRADICTION';

export const ADJUSTMENT_PAGE_SIZE = 50;
export const MAX_ADJUSTMENT_PAGES = 20;
const MAX_URL_LENGTH = 1024;
const idIs = (value: unknown, prefix: 'txn' | 'adj'): value is string =>
  typeof value === 'string' && value.length === 30 && new RegExp('^' + prefix + '_[a-z0-9]{26}$').test(value);
const record = (v: unknown): Json | null => typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : null;
const text = (v: unknown): string | null => typeof v === 'string' ? v : null;

type Adjustment = Readonly<{
  id: string; transaction_id: string; action: string | null; status: string | null;
  currency_code: string | null; created_at: string | null; updated_at: string | null;
  totals: Readonly<{ total: string | null; currency_code: string | null }> | null;
  payout_totals: Readonly<{ total: string | null; currency_code: string | null;
    retained_fee: string | null; chargeback_fee?: Readonly<{ amount: string | null }> | null }> | null;
}>;
type CompleteHistory = Readonly<{ state: 'complete'; adjustmentsComplete: true;
  environment: PaddleEnvironment; transactionId: string; pagesRead: number; startedAtMs: number; completedAtMs: number; adjustments: readonly Adjustment[] }>;
type IncompleteHistory = Readonly<{ state: 'incomplete'; adjustmentsComplete: false; reason: IncompleteReason; pagesRead: number }>;
export type AdjustmentHistory = CompleteHistory | IncompleteHistory;

// In-process proof. A copied/serialized object or handmade boolean is not
// proof. A future durable snapshot adapter needs its own provenance contract.
const completedHistories = new WeakSet<CompleteHistory>();
const incomplete = (reason: IncompleteReason, pagesRead: number): IncompleteHistory =>
  Object.freeze({ state: 'incomplete', adjustmentsComplete: false, reason, pagesRead });

function projectAdjustment(a: Json, id: string, transactionId: string): Adjustment {
  const totals = record(a.totals), payout = record(a.payout_totals), chargeback = record(payout?.chargeback_fee);
  // Do not retain customer IDs, reasons or unrelated fields; unknown financial
  // fields remain unknown and malformed chargeback data never becomes absent.
  return Object.freeze({
    id, transaction_id: transactionId, action: text(a.action), status: text(a.status), currency_code: text(a.currency_code),
    created_at: text(a.created_at), updated_at: text(a.updated_at),
    totals: totals ? Object.freeze({ total: text(totals.total), currency_code: text(totals.currency_code) }) : null,
    payout_totals: payout ? Object.freeze({
      total: text(payout.total), currency_code: text(payout.currency_code), retained_fee: text(payout.retained_fee),
      ...(payout.chargeback_fee === undefined ? {} : {chargeback_fee: chargeback ? Object.freeze({amount: text(chargeback.amount)}) : null}),
    }) : null,
  });
}

function parseNext(value: unknown, origin: string, transactionId: string, lastId: string, cursors: ReadonlySet<string>): URL | null {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || value.trim() !== value) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.origin !== origin || url.protocol !== 'https:' || url.pathname !== '/adjustments'
      || url.username || url.password || url.hash) return null;
  const params = url.searchParams;
  // Any changed or added filter, even a valid Paddle status filter, can skip
  // financial records. Follow the API URL only after exact validation.
  const expected = { transaction_id: transactionId, per_page: String(ADJUSTMENT_PAGE_SIZE), order_by: 'id[ASC]', after: lastId };
  if ([...params.keys()].length !== Object.keys(expected).length) return null;
  for (const [key, required] of Object.entries(expected)) {
    if (params.getAll(key).length !== 1 || params.get(key) !== required) return null;
  }
  if (!idIs(lastId, 'adj') || cursors.has(lastId)) return null;
  return url;
}

/** Trusted server config + injected fetch only. No ambient fetch, credentials
 * lookup or route mounting. This proves traversal, not an atomic Paddle
 * snapshot; freshness and concurrent adjustments still need reconciliation. */
export async function collectAdjustmentHistory(config: HistoryConfig, transactionId: string,
  fetchImpl: typeof fetch, maxPages = MAX_ADJUSTMENT_PAGES): Promise<AdjustmentHistory> {
  const origin = config.environment === 'production' ? 'https://api.paddle.com'
    : config.environment === 'sandbox' ? 'https://sandbox-api.paddle.com' : null;
  const keyPrefix = config.environment === 'production' ? 'pdl_live_' : 'pdl_sdbx_';
  if (!origin || config.apiBase !== origin || typeof config.apiKey !== 'string'
      || !config.apiKey.startsWith(keyPrefix) || config.apiKey.trim() !== config.apiKey
      || !idIs(transactionId, 'txn') || typeof fetchImpl !== 'function'
      || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > MAX_ADJUSTMENT_PAGES) return incomplete('INVALID_REQUEST', 0);
  let url = new URL('/adjustments', origin);
  url.searchParams.set('transaction_id', transactionId);
  url.searchParams.set('per_page', String(ADJUSTMENT_PAGE_SIZE));
  url.searchParams.set('order_by', 'id[ASC]');
  const adjustments: Adjustment[] = [];
  const ids = new Set<string>(), cursors = new Set<string>();
  let lastId: string | null = null, expectedTotal: number | null = null;
  const startedAtMs = Date.now();
  const deadline = AbortSignal.timeout(30_000);
  for (let pagesRead = 1; pagesRead <= maxPages; pagesRead++) {
    let body: Json | null;
    try {
      const response = await fetchImpl(url.href, {
        method: 'GET', headers: { Authorization: 'Bearer ' + config.apiKey, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
      });
      if (response.status !== 200 || !response.ok || response.redirected
          || (response.url && response.url !== url.href)) return incomplete('REQUEST_FAILED', pagesRead);
      body = record(await response.json());
    } catch {
      // Do not emit upstream body, URL, raw IDs, secrets or error strings.
      return incomplete('REQUEST_FAILED', pagesRead);
    }
    const meta = record(body?.meta), pg = record(meta?.pagination), data = body?.data;
    if (!pg || !Array.isArray(data) || !Number.isSafeInteger(pg.per_page)
        || Number(pg.per_page) < 1 || Number(pg.per_page) > ADJUSTMENT_PAGE_SIZE
        || data.length > Number(pg.per_page) || typeof pg.has_more !== 'boolean'
        || typeof pg.next !== 'string' || pg.next.length > MAX_URL_LENGTH
        || (pg.has_more && data.length === 0)) return incomplete('INVALID_RESPONSE', pagesRead);
    // Only has_more completes a scan. Optional available exact small count is
    // advisory contradiction evidence, not the stopping rule (-1 unavailable).
    if (pg.estimated_total !== undefined) {
      const count = pg.estimated_total;
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < -1 || count > 100001) return incomplete('INVALID_RESPONSE', pagesRead);
      if (count > maxPages * ADJUSTMENT_PAGE_SIZE) return incomplete('PAGE_LIMIT_EXCEEDED', pagesRead);
      if (count >= 0) {
        if (expectedTotal !== null && expectedTotal !== count) return incomplete('COUNT_CONTRADICTION', pagesRead);
        expectedTotal = count;
      }
    }
    for (const value of data) {
      const a = record(value);
      if (!a || !idIs(a.id, 'adj') || a.transaction_id !== transactionId || ids.has(a.id)
          || (lastId !== null && a.id <= lastId)) return incomplete('FOREIGN_OR_DUPLICATE_ADJUSTMENT', pagesRead);
      ids.add(a.id); lastId = a.id;
      adjustments.push(projectAdjustment(a, a.id, transactionId));
    }
    if (expectedTotal !== null && (adjustments.length > expectedTotal
        || (pg.has_more && adjustments.length >= expectedTotal)
        || (!pg.has_more && adjustments.length !== expectedTotal))) return incomplete('COUNT_CONTRADICTION', pagesRead);
    if (!pg.has_more) {
      // Paddle also returns next on terminal pages. Never follow it.
      const complete: CompleteHistory = Object.freeze({ state: 'complete', adjustmentsComplete: true,
        environment: config.environment, transactionId, pagesRead, startedAtMs, completedAtMs: Date.now(), adjustments: Object.freeze(adjustments) });
      completedHistories.add(complete);
      return complete;
    }
    if (pagesRead === maxPages) return incomplete('PAGE_LIMIT_EXCEEDED', pagesRead);
    const next: URL | null = lastId ? parseNext(pg.next, origin, transactionId, lastId, cursors) : null;
    if (!next || !lastId) return incomplete('INVALID_CURSOR', pagesRead);
    cursors.add(lastId); url = next;
  }
  return incomplete('PAGE_LIMIT_EXCEEDED', maxPages);
}

export function isCollectedAdjustmentHistory(history: AdjustmentHistory, environment: PaddleEnvironment,
  transactionId: string): history is CompleteHistory {
  return !!history && history.state === 'complete' && completedHistories.has(history)
    && history.environment === environment && history.transactionId === transactionId;
}

/** Offline wrapper: exact same transaction and environment, genuine collector
 * proof only. The pre-existing raw evaluator remains unmounted. */
export function evaluateRevenueFromAdjustmentHistory(payment: PaymentEvidence, transaction: unknown,
  history: AdjustmentHistory): RevenueSnapshot {
  if (!isCollectedAdjustmentHistory(history, payment.environment, payment.paddle_transaction_id)) {
    return { state: 'unknown', reason: 'ADJUSTMENTS_INCOMPLETE' };
  }
  return evaluateRevenueSnapshot(payment, { environment: history.environment, transaction,
    adjustments: history.adjustments, adjustmentsComplete: history.adjustmentsComplete });
}
