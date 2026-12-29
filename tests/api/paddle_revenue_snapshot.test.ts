import { evaluateRevenueSnapshot, type PaymentEvidence, type PaddleRevenueEvidence } from '../../api/billing/revenue_snapshot';

const payment: PaymentEvidence = {
  id: '42', environment: 'production', checkout_state: 'completed', dispute_state: 'none',
  package_id: 'credits_small', package_version: 2, credits_purchased: 10,
  paddle_price_id: 'pri_synthetic', paddle_transaction_id: 'txn_synthetic',
  currency: 'ILS', amount_total: '4500', refunded_amount: '0',
};

function fixture() {
  return {
    id: payment.paddle_transaction_id, status: 'completed', currency_code: 'ILS',
    custom_data: { syllo_payment_id: payment.id }, items: [{ price: { id: payment.paddle_price_id }, quantity: 1 }],
    details: {
      totals: {
        currency_code: 'ILS', subtotal: '5000', discount: '1000', tax: '500', total: '4500',
        grand_total: '4500', grand_total_tax: '500', credit: '0', credit_to_balance: '0', balance: '0', fee: '300', earnings: '3700',
      },
      payout_totals: {
        currency_code: 'USD', subtotal: '1500', discount: '300', tax: '150', total: '1350',
        grand_total: '1350', grand_total_tax: '150', credit: '0', credit_to_balance: '0', balance: '0', fee: '90', earnings: '1110',
      },
      adjusted_totals: null as any, adjusted_payout_totals: null as any,
    },
  };
}
const evidence = (transaction: unknown = fixture(), adjustments: unknown = []): PaddleRevenueEvidence =>
  ({ environment: 'production', transaction, adjustments, adjustmentsComplete: true });

test('discounted non-USD customer transaction reports Paddle USD earnings, not ILS gross, and does not deduct fees twice', () => {
  expect(evaluateRevenueSnapshot(payment, evidence())).toEqual({
    state: 'known', packageId: 'credits_small', packageVersion: 2, creditsPurchased: 10,
    source: 'payout_totals', reportedUsdEarningsCents: '1110',
  });
});

test('no USD proceeds inferred from local gross, original currency fee, absent adjustment fields or unknown fee/discount', () => {
  for (const field of ['payout_totals','adjusted_totals','adjusted_payout_totals'] as const) {
    const tx = fixture(); delete (tx.details as any)[field];
    expect(evaluateRevenueSnapshot(payment, evidence(tx)).state).toBe('unknown');
  }
  for (const value of [null, '', '-1', '0.9', 90, '1e2', undefined]) {
    const tx = fixture(); (tx.details.payout_totals as any).fee = value;
    expect(evaluateRevenueSnapshot(payment, evidence(tx)).state).toBe('unknown');
  }
  const tx = fixture(); tx.details.payout_totals.currency_code = 'EUR';
  expect(evaluateRevenueSnapshot(payment, evidence(tx))).toEqual({ state: 'unknown', reason: 'NON_USD_OR_UNVERIFIED_PAYOUT' });
  const discount = fixture(); delete (discount.details.payout_totals as any).discount;
  expect(evaluateRevenueSnapshot(payment, evidence(discount)).state).toBe('unknown');
});

test('an exhaustive approved partial refund uses adjusted USD totals only if local and payout gross changes agree', () => {
  const tx = fixture();
  tx.details.adjusted_totals = { currency_code: 'ILS', grand_total: '3500' };
  tx.details.adjusted_payout_totals = {
    currency_code: 'USD', total: '1050', tax: '120', fee: '90', retained_fee: '0',
    chargeback_fee: { amount: '0', original: null }, earnings: '840',
  };
  const refund = {
    id: 'adj_synthetic', transaction_id: payment.paddle_transaction_id, action: 'refund', status: 'approved',
    currency_code: 'ILS', totals: { currency_code: 'ILS', total: '1000' },
    payout_totals: { currency_code: 'USD', total: '300', retained_fee: '0' },
  };
  const paid = { ...payment, refunded_amount: '1000' };
  expect(evaluateRevenueSnapshot(paid, evidence(tx, [refund]))).toMatchObject({ state: 'known', source: 'adjusted_payout_totals', reportedUsdEarningsCents: '840' });
  expect(evaluateRevenueSnapshot(payment, evidence(tx, [refund])).state).toBe('unknown');
  expect(evaluateRevenueSnapshot(paid, { ...evidence(tx,[refund]), adjustmentsComplete: false }).state).toBe('unknown');
  expect(evaluateRevenueSnapshot(paid, evidence(tx, [refund, refund])).state).toBe('unknown');
  expect(evaluateRevenueSnapshot(paid, evidence(tx, [])).state).toBe('unknown');
  tx.details.adjusted_payout_totals.total = '1060';
  expect(evaluateRevenueSnapshot(paid, evidence(tx,[refund])).state).toBe('unknown');
  tx.details.adjusted_payout_totals.total = '1050';
  tx.details.adjusted_payout_totals.retained_fee = '1';
  expect(evaluateRevenueSnapshot(paid, evidence(tx,[refund]))).toEqual({ state: 'unknown', reason: 'RETAINED_OR_CHARGEBACK_FEE' });
});

test('blocks pending/reversed/chargeback/tax/unknown adjustments and adjustment evidence from a different transaction', () => {
  for (const a of [
    { status: 'pending_approval' }, { status: 'reversed' }, { action: 'chargeback' }, { action: 'chargeback_warning' },
    { action: 'credit' }, { action: 'tax' }, { transaction_id: 'wrong' }, { status: 'rejected' },
  ]) {
    const adjustment = { id: 'adj_synthetic', transaction_id: payment.paddle_transaction_id, currency_code: 'ILS',
      action: 'refund', status: 'approved', totals: { total: '1000', currency_code: 'ILS' }, payout_totals: { total: '300', currency_code: 'USD', retained_fee: '0' }, ...a };
    expect(evaluateRevenueSnapshot(payment, evidence(fixture(), [adjustment]))).toEqual({ state: 'unknown', reason: 'ADJUSTMENT_REVIEW_REQUIRED' });
  }
});

test('completed sandbox, disputed, zero-price, customer credits, mismatched transaction/checkout and multi-item are not funding evidence', () => {
  for (const p of [{environment:'sandbox'}, {dispute_state:'warning'}, {amount_total:'0'}, {credits_purchased:0}, {currency:'USD'}, {package_version:0}]) {
    expect(evaluateRevenueSnapshot({ ...payment, ...p } as PaymentEvidence, evidence()).state).toBe('unknown');
  }
  for (const change of [
    (t: ReturnType<typeof fixture>) => { t.custom_data.syllo_payment_id = '43'; },
    (t: ReturnType<typeof fixture>) => { t.items.push(t.items[0]); },
    (t: ReturnType<typeof fixture>) => { t.items[0].quantity = 2; },
    (t: ReturnType<typeof fixture>) => { t.details.totals.credit='100'; },
    (t: ReturnType<typeof fixture>) => { t.details.payout_totals.balance='1'; },
    (t: ReturnType<typeof fixture>) => { t.details.payout_totals.earnings='999999'; },
  ]) {
    const tx = fixture(); change(tx);
    expect(evaluateRevenueSnapshot(payment, evidence(tx)).state).toBe('unknown');
  }
});

test('explicit zero net after a complete refund is never available for spending, and chargeback or retained fees block', () => {
  const tx = fixture();
  tx.details.adjusted_totals = { currency_code: 'ILS', grand_total: '0' };
  tx.details.adjusted_payout_totals = {
    currency_code: 'USD', total: '0', tax: '0', fee: '0', retained_fee: '0',
    chargeback_fee: { amount: '0', original: null }, earnings: '0',
  };
  const refund = {
    id: 'adj_full', transaction_id: payment.paddle_transaction_id, action: 'refund', status: 'approved',
    currency_code: 'ILS', totals: { currency_code: 'ILS', total: '4500' },
    payout_totals: { currency_code: 'USD', total: '1350', retained_fee: '0' },
  };
  const p = { ...payment, refunded_amount: '4500' };
  expect(evaluateRevenueSnapshot(p, evidence(tx, [refund]))).toEqual({ state: 'unknown', reason: 'NO_POSITIVE_EARNINGS' });
  tx.details.adjusted_payout_totals.chargeback_fee.amount = '1';
  expect(evaluateRevenueSnapshot(p, evidence(tx, [refund]))).toEqual({ state: 'unknown', reason: 'RETAINED_OR_CHARGEBACK_FEE' });
  tx.details.adjusted_payout_totals.chargeback_fee.amount = '0';
  refund.payout_totals.retained_fee = '1';
  expect(evaluateRevenueSnapshot(p, evidence(tx, [refund]))).toEqual({ state: 'unknown', reason: 'RETAINED_OR_CHARGEBACK_FEE' });
});

test('Paddle may return an explicit unadjusted adjusted_totals object; must agree with original payout', () => {
  const tx = fixture();
  tx.details.adjusted_totals = { currency_code: 'ILS', grand_total: '4500' };
  tx.details.adjusted_payout_totals = {
    currency_code: 'USD', total: '1350', tax: '150', fee: '90', retained_fee: '0',
    chargeback_fee: { amount: '0', original: null }, earnings: '1110',
  };
  expect(evaluateRevenueSnapshot(payment, evidence(tx))).toMatchObject({state:'known', source:'adjusted_payout_totals', reportedUsdEarningsCents:'1110'});
  tx.details.adjusted_payout_totals.fee = '0';
  tx.details.adjusted_payout_totals.earnings = '1200';
  expect(evaluateRevenueSnapshot(payment, evidence(tx)).state).toBe('unknown');
});
