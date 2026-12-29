# Per-package Paddle USD earnings evidence — offline draft

This draft is **not** a pricing change, sales enablement, new charge, payout
reconciliation implementation or AI dispatch authorization. No database
migration, hosted reads, Paddle API calls or new endpoint. All fixtures are
synthetic and amounts are not actual Syllo prices.

## Why the current records are insufficient

At main `1f1504d023f1d113b2b08963d5283dd15f7a8be5`:

- `minimizeEntity` in `api/billing/paddle.ts` stores
  `details.totals`, but drops `details.payout_totals`,
  `details.adjusted_totals` and `details.adjusted_payout_totals`.
  `process_event.ts` persists the original customer-currency totals in
  `payments.totals`; `amount_total` comes from customer grand total.
- `payments.refunded_amount` sums only locally applied approved refunds in
  customer currency. It does not capture all chargebacks, fees, taxes, FX,
  payout-level adjustments or unprocessed refund evidence.
- `reconcile.ts` feeds authenticated Paddle objects into the same event
  processor, but does not persist a verified payout earnings snapshot.
  `listAdjustments` discards pagination metadata and requests just the first
  50 adjustments. Repeated event identifiers deliberately dedupe. Neither
  an absent local adjustment nor a repeated successful reconciliation event
  proves complete, current financial evidence.
- An ILS customer total, list price or customer-currency fee cannot establish
  spendable USD backing. A discount or customer credit may reduce the amount
  paid, and a package can be refunded later.

Official documentation:
[Transaction details](https://developer.paddle.com/api-reference/transactions/get-transaction/),
[adjusted totals](https://developer.paddle.com/changelog/2023/transaction-totals-adjusted-totals/),
[retained fees](https://developer.paddle.com/changelog/2025/retained-fees-payout-totals/),
[adjustments](https://developer.paddle.com/api-reference/adjustments/list-adjustments/),
[payout reports](https://developer.paddle.com/build/reports/payout-reconciliation/).
Paddle supplies payout-currency earnings and adjustments; remittance reports
also include movements such as rebates, SWIFT fees and precision adjustments.
Transaction earnings therefore are not actual cash received or accounting profit.

## Conservative evidence contract

`evaluateRevenueSnapshot` is a pure unmounted function. It checks a completed
production payment against a freshly retrieved trusted Paddle transaction:
exact checkout identity, transaction ID, one quantity-one matching price,
customer currency and original grand total. It requires explicit customer and
USD payout breakdowns that reconcile discounts, tax, fees, balance and no
customer credit; no floating-point math or exchange-rate guess. Only
Paddle-reported USD earnings are returned, in exact cents, with package/version
and credit count. Original customer gross is never used as USD revenue.

Caller must have fetched **all** adjustment pages, verified transaction
association/deduplication, and reconciled local refund amount. For the first
slice, only approved plain refunds with explicit USD adjustment totals,
zero retained/chargeback fee, and agreeing original/adjusted customer and
payout gross can return known adjusted earnings. Unresolved/reversed/rejected
refunds, credits, tax adjustments, chargebacks, retained fees, unsupported
currency, missing values, contradictory rounding, noncash credits, unknown
data or no positive earnings all return unknown. Unknown is not zero, a
guaranteed loss estimate, or authorization to guess. Future implementation
can expand supported cases only after reconciling official field semantics
against representative authenticated fixtures.

## Remaining activation blockers

Before this can inform spend admission, implement separately reviewed durable
snapshot ingestion, authoritative pagination, timestamp/freshness and event
ordering, once-per-transaction attribution, immutable source provenance and
reconciliation against payout movements. Handle reversals, retained fees,
chargebacks and late refunds; freeze exposure when reconciliation is incomplete.
A complete list is an internal caller invariant, not a flag accepted from a
browser. The current source has no implementation of that invariant. USD
earnings snapshots are not guarantees against later chargebacks or future
expenses. Missing exposure must fail closed.

Per-package pricing must cover worst-case permitted AI input/output/tool
attempts, refunds/reversals, applicable payout costs and other expenses,
plus a chosen profit buffer. A separate durable atomic budget guard must
enforce aggregate paid backing and prevent double-spending across concurrent
operations. Never pass these evidence results directly into an AI call or
treat today's earnings as lifetime profit. No launch-ready or profitable
status is inferred here.
