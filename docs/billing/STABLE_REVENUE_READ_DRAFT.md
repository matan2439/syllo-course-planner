# Stable transaction read around full adjustment traversal — offline draft

No production endpoint, API call, migration, pricing or dispatch authority.
The official [Paddle GET transaction](https://developer.paddle.com/api-reference/transactions/get-transaction/)
returns a `data` transaction with status, identity, `updated_at` and details
including customer-currency totals, payout totals and adjusted totals.
The official [pagination reference](https://developer.paddle.com/api-reference/about/pagination/)
governs adjustment traversal.

`collectStableRevenueRead` uses only an explicit injected server transport
and exact canonical production/sandbox HTTPS origin. The URL is fixed to
GET /transactions/{validated txn ID}; redirects and response URL changes
are refused. It reads a completed transaction, scans all adjustment pages
using the existing strict collector, then reads the same transaction again.
It compares the exact source revision string and deterministic projection
of transaction ID, checkout payment ID, matching one-item package price and
quantity, currency, status, and relevant original/adjusted payout/transaction
amount fields. Changes with the same timestamp still reject the bracket.
No raw customer IDs, addresses, methods, descriptions, URLs, card data or
unrelated custom metadata escape the helper. Failed/malformed/foreign
transaction responses, missing revisions or required totals containers,
incomplete scans, redirect or deadline return unknown, never partial proof.
One shared 30-second timeout bounds the bracket (each fetch also gets a
15-second timeout); trusted fetch must respect AbortSignal.

`DurableRevenueEvidenceStore.observe` is the preferred **unmounted** path:
load local context, check eligible payment/environment, bracket the remote
reads, then hand only the minimized projection and genuine collector proof
to the existing revenue evaluator and locked append-only observation store.
A failed bracket or scan appends unknown if the DB is available, clearing
previous accounting evidence. The legacy synthetic injection `ingest`
remains unmounted and is not authorization to consume live evidence. No
migration was changed. All tests use fake fetch and synthetic in-memory
PostgreSQL only.

**Still not an atomic remote snapshot or spend authority.** A new/pending
adjustment, status update or other race may occur without a changed
transaction revision, after the last read, or outside the observed pages.
Before commercial use: reconcile stable observations with actual Paddle
balance/remittance movements, handle unsupported retained fees/disputes and
late reversals, review deployment credentials/least privilege, legal
retention, and test real multi-connection locks. Then require a durable
atomic paid-backing reservation against worst-case provider cost, taxes,
fees and refund/chargeback risk; no paid dispatch or profit claim based on
these accounting observations. A failed DB write cannot durably invalidate
old evidence; no future spend path may rely on it after a failed refresh.
