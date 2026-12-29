/**
 * OFFLINE DRAFT: read-only transaction-level evidence, not a funding gate.
 * It is deliberately not called by checkout, webhook, reconciliation or AI.
 *
 * Paddle docs:
 * https://developer.paddle.com/api-reference/transactions/get-transaction/
 * https://developer.paddle.com/changelog/2023/transaction-totals-adjusted-totals/
 * https://developer.paddle.com/changelog/2025/retained-fees-payout-totals/
 * https://developer.paddle.com/build/reports/payout-reconciliation/
 *
 * Only explicit USD payout earnings are reported. Local transaction totals
 * (possibly ILS) minus refunded_amount are NOT revenue. Final remittance,
 * taxes on the business, overhead, FX and AI spend are outside this contract.
 */
type Json = Record<string, unknown>;
type Minor = bigint;
type UnknownCode =
  | 'INELIGIBLE_PAYMENT'
  | 'TRANSACTION_MISMATCH'
  | 'MISSING_OR_CONTRADICTORY_TOTALS'
  | 'ADJUSTMENTS_INCOMPLETE'
  | 'ADJUSTMENT_REVIEW_REQUIRED'
  | 'NON_USD_OR_UNVERIFIED_PAYOUT'
  | 'RETAINED_OR_CHARGEBACK_FEE'
  | 'NO_POSITIVE_EARNINGS';

export interface PaymentEvidence {
  id: string;
  environment: 'sandbox' | 'production';
  checkout_state: string;
  dispute_state: string;
  package_id: string;
  package_version: number;
  credits_purchased: number;
  paddle_price_id: string;
  paddle_transaction_id: string;
  currency: string;
  amount_total: string;
  refunded_amount: string;
}

/** All inputs MUST originate from a trusted server-side, freshly reconciled
 * transaction and exhaustive adjustment history, never the browser. Existing
 * listAdjustments() does not prove completeness; wiring requires pagination. */
export interface PaddleRevenueEvidence {
  environment: 'sandbox' | 'production';
  transaction: unknown;
  adjustments: unknown;
  adjustmentsComplete: boolean;
}

export type RevenueSnapshot =
  | { state: 'unknown'; reason: UnknownCode }
  | { state: 'known'; packageId: string; packageVersion: number; creditsPurchased: number;
      source: 'payout_totals' | 'adjusted_payout_totals'; reportedUsdEarningsCents: string };

const unknown = (reason: UnknownCode): RevenueSnapshot => ({ state: 'unknown', reason });
const obj = (v: unknown): Json | null => typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : null;
/** Never coerce null, decimals, JSON numbers, exponent notation or overflow. */
const minor = (v: unknown): Minor | null => typeof v === 'string' && /^(0|[1-9]\d{0,17})$/.test(v) ? BigInt(v) : null;
const validInteger = (v: number) => Number.isSafeInteger(v) && v > 0;
const isoCurrency = (v: unknown) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);

function basicTotals(t: Json | null): { gross: Minor; netBeforeFee: Minor } | null {
  if (!t) return null;
  const subtotal = minor(t.subtotal), discount = minor(t.discount), tax = minor(t.tax);
  const total = minor(t.total), grand = minor(t.grand_total), grandTax = minor(t.grand_total_tax);
  if (subtotal === null || discount === null || tax === null || total === null || grand === null || grandTax === null
      || minor(t.credit) !== 0n || minor(t.credit_to_balance) !== 0n || minor(t.balance) !== 0n
      || subtotal < discount || subtotal - discount + tax !== total || total !== grand || tax !== grandTax
      || grand < tax) return null;
  return { gross: grand, netBeforeFee: grand - tax };
}

function payout(t: Json | null): { earnings: Minor; total: Minor } | null {
  if (!t || t.currency_code !== 'USD') return null;
  const base = basicTotals(t), fee = minor(t.fee), earnings = minor(t.earnings);
  if (!base || fee === null || earnings === null || base.netBeforeFee - fee !== earnings) return null;
  if (t.retained_fee !== undefined && minor(t.retained_fee) !== 0n) return null;
  return { earnings, total: base.gross };
}

export function evaluateRevenueSnapshot(payment: PaymentEvidence, evidence: PaddleRevenueEvidence): RevenueSnapshot {
  const localGross = minor(payment.amount_total), localRefund = minor(payment.refunded_amount);
  if (payment.environment !== 'production' || evidence.environment !== 'production'
      || payment.checkout_state !== 'completed' || payment.dispute_state !== 'none'
      || !validInteger(payment.package_version) || !validInteger(payment.credits_purchased)
      || !payment.package_id || !payment.paddle_price_id || !payment.paddle_transaction_id
      || !isoCurrency(payment.currency) || localGross === null || localGross <= 0n
      || localRefund === null || localRefund > localGross) return unknown('INELIGIBLE_PAYMENT');

  const tx = obj(evidence.transaction), details = obj(tx?.details);
  const item = Array.isArray(tx?.items) && tx.items.length === 1 ? obj(tx.items[0]) : null;
  const price = obj(item?.price), custom = obj(tx?.custom_data);
  if (!tx || tx.id !== payment.paddle_transaction_id || tx.status !== 'completed'
      || tx.currency_code !== payment.currency || custom?.syllo_payment_id !== payment.id
      || price?.id !== payment.paddle_price_id || item?.quantity !== 1
      || !details) return unknown('TRANSACTION_MISMATCH');
  const customerTotals = obj(details.totals);
  const base = basicTotals(customerTotals);
  if (!base || customerTotals?.currency_code !== payment.currency || base.gross !== localGross) {
    return unknown('MISSING_OR_CONTRADICTORY_TOTALS');
  }

  if (evidence.adjustmentsComplete !== true || !Array.isArray(evidence.adjustments)) return unknown('ADJUSTMENTS_INCOMPLETE');
  const seen = new Set<string>();
  let refunds = 0n;
  let payoutRefunds = 0n;
  for (const value of evidence.adjustments) {
    const a = obj(value);
    // This first slice does not claim to account for pending/reversed/refused
    // refunds, credits, tax adjustments, chargebacks, warnings or unknown actions.
    if (!a || typeof a.id !== 'string' || !a.id || seen.has(a.id)
        || a.transaction_id !== tx.id || a.action !== 'refund' || a.status !== 'approved'
        || a.currency_code !== payment.currency) return unknown('ADJUSTMENT_REVIEW_REQUIRED');
    seen.add(a.id);
    const t = obj(a.totals), p = obj(a.payout_totals);
    const gross = minor(t?.total), usd = minor(p?.total);
    if (gross === null || gross <= 0n || t?.currency_code !== payment.currency
        || usd === null || p?.currency_code !== 'USD') return unknown('ADJUSTMENT_REVIEW_REQUIRED');
    if (minor(p.retained_fee) !== 0n || (p.chargeback_fee !== undefined && minor(obj(p.chargeback_fee)?.amount) !== 0n)) {
      return unknown('RETAINED_OR_CHARGEBACK_FEE');
    }
    refunds += gross;
    payoutRefunds += usd;
  }
  if (refunds !== localRefund || refunds > localGross) return unknown('ADJUSTMENTS_INCOMPLETE');

  const original = payout(obj(details.payout_totals));
  if (!original) return unknown('NON_USD_OR_UNVERIFIED_PAYOUT');
  // Null adjusted totals can mean no adjustments (per Paddle changelog).
  // Missing/undefined fields are different: no evidence.
  if (details.adjusted_totals === undefined || details.adjusted_payout_totals === undefined) {
    return unknown('MISSING_OR_CONTRADICTORY_TOTALS');
  }
  const adjusted = obj(details.adjusted_payout_totals);
  const adjustedCustomer = obj(details.adjusted_totals);
  let earnings = original.earnings;
  let source: 'payout_totals' | 'adjusted_payout_totals' = 'payout_totals';
  if (adjusted !== null || adjustedCustomer !== null || seen.size > 0) {
    if (!adjusted || !adjustedCustomer || adjustedCustomer.currency_code !== payment.currency
        || minor(adjustedCustomer.grand_total) !== localGross - localRefund
        || adjusted.currency_code !== 'USD') return unknown('MISSING_OR_CONTRADICTORY_TOTALS');
    if (minor(adjusted.retained_fee) !== 0n || minor(obj(adjusted.chargeback_fee)?.amount) !== 0n) {
      return unknown('RETAINED_OR_CHARGEBACK_FEE');
    }
    const total = minor(adjusted.total), tax = minor(adjusted.tax), fee = minor(adjusted.fee), value = minor(adjusted.earnings);
    if (total === null || tax === null || fee === null || value === null
        || total !== original.total - payoutRefunds || total - tax - fee !== value
        || value > original.earnings || (seen.size === 0 && value !== original.earnings)) {
      return unknown('MISSING_OR_CONTRADICTORY_TOTALS');
    }
    earnings = value;
    source = 'adjusted_payout_totals';
  } else if (details.adjusted_totals !== null || details.adjusted_payout_totals !== null) {
    return unknown('MISSING_OR_CONTRADICTORY_TOTALS');
  }
  if (earnings <= 0n) return unknown('NO_POSITIVE_EARNINGS');
  return { state: 'known', packageId: payment.package_id, packageVersion: payment.package_version,
    creditsPurchased: payment.credits_purchased, source, reportedUsdEarningsCents: earnings.toString() };
}
