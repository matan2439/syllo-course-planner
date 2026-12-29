# Durable Paddle earnings observation — offline draft

**Not production wiring, a payment grant, provider spend authorization, tax
accounting, or legal approval.** Do not run the draft migration on hosted
databases. It lives outside the existing billing migration sequence at
`scripts/migrations/revenue_evidence/001_draft.sql`; no runner or route changes.

## Contract

1. `DurableRevenueEvidenceStore.loadPayment` selects the minimum needed local
   payment state and a fingerprint covering exact PostgreSQL `updated_at`,
   environment, checkout/dispute state, package identity, price/transaction
   identity, customer-currency total and local refund amount. The local
   in-process context is frozen and cannot be reconstructed from a browser
   payload. Only the fingerprint, payment ID and environment are persisted;
   no raw transaction/price ID, customer fields, card details, reasons or
   original Paddle response are stored here.
2. A trusted server must retrieve the matching transaction and run the
   bounded complete adjustment collector. The collector marks start/end
   timestamps and produces a genuine immutable in-process proof. A scan
   starting before the local context, malformed/missing revision timestamps,
   foreign transactions, copied proof and unsupported financial fields produce
   unknown evidence. The existing offline revenue evaluator verifies the
   Paddle-reported USD earnings and adjustment arithmetic; the store copies
   only original and adjusted exact USD cents, never local gross/price
   estimates. Unknown observations contain no earnings.
3. Each attempt locks only the payment row and rechecks its local fingerprint
   before append. Changed local state, expired capture, full refund,
   ineligible state, dispute, incomplete or contradictory evidence appends
   unknown (when the DB is available). A source timestamp watermark
   (maximum valid Paddle transaction/adjustment update timestamp) and
   minimized economic digest reject older sources; two different projections
   claiming the same revision mark that revision conflicted. Conflict is
   sticky until a strictly newer source revision. Timestamps are conservatively
   normalized to milliseconds; different sub-millisecond revisions may
   therefore conflict rather than be guessed.
4. Current read selects latest observation + local payment in a single
   query snapshot. Local fingerprint mismatch, dispute, full refund,
   unknown state, missing evidence, or capture older than 60 seconds returns
   unknown, not previous positive earnings. A fresh matching **partial** refund
   can be recorded with adjusted earnings only if the conservative evaluator
   verifies every approved adjustment and the current local refund amount.
   The read is for accounting observation; it is not an authorization or a
   lock on future changes. No credits, usage, spend budgets or grants change.
5. Append-only private schema, RLS without browser grants including
   `service_role`, no raw payment payload. Ordinary runtime must receive
   separately reviewed least privileges for reading local payment state,
   locking the selected payment, and appending/reading evidence only. Do not
   grant general payment updates merely for a lock; use a narrowly reviewed
   server role/SQL interface. The database owner can bypass RLS, so this is
   not tamper-proof. PGlite tests apply the migration twice and simulate
   interleaved callers on one connection; cross-connection locking still
   needs a controlled rehearsal.

## Remaining blockers and limitations

- The transaction argument still relies on a trusted caller fetching a fresh
  Paddle response. Pagination proves traversal, not an atomic remote
  snapshot. Build an authenticated, stable transaction/adjustment retrieval
  workflow, recheck changed revisions and payout movements, and coordinate
  event-ordering/invalidation before any consumer uses the evidence.
- Capture freshness is an intentionally strict provisional 60-second maximum
  with two-second clock tolerance. Choose and operationally validate real
  freshness, reconciliation and provider-spend policies separately. A DB outage
  cannot append an unknown row; after recovery a previous still-fresh row
  may remain visible until a new ingest or expiry. **Never dispatch based on
  this accounting read**, especially following an outage. Any future spend
  gate must atomically combine current reconciled paid backing with durable
  reservations, reject failed refreshes and prevent concurrent double spend.
- The digest protects against accidental inconsistency, not malicious operators
  or independently proving the source. No authenticated archive or external
  remittance reconciliation exists here. Late refunds, chargebacks, retained
  fees, payout costs, business costs and profit margin remain external risks.
- Payment ID/hash-linked evidence is sensitive/pseudonymous financial data.
  Foreign key restricts deletion of a payment with audit records; determine
  lawful retention, erasure, access, key/logging and archival procedures with
  counsel before collecting real observations. This draft does not authorize
  indefinite storage.

All tests use synthetic PGlite and injected fetch; no actual Paddle API,
provider API, hosted database, settings, payment or dispatch.
