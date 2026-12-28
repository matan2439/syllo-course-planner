# Site terms durable receipts — offline draft only

**Not a production migration, legal opinion, or publication.** This patch now stages default-off server route/admission wiring (see final section), but
does not activate acceptance, register a release, access a hosted database,
archive actual lawfully approved documents, or change live checkout.
Do not apply it or enable customer acceptance before the legal and operational
review in the staged acceptance prototype.

## Boundary

- `scripts/migrations/legal/001_site_terms_receipts_draft.sql` creates a
  non-public schema in a synthetic database. No approval, release or receipt
  exists on install. RLS is enabled and no browser/API roles receive access.
- Approved publication metadata is separate from acceptance. An operator will
  need a distinct, reviewed offline publication procedure for immutable document
  bytes, version/path/hash, release fingerprint and presentation version. One
  document version cannot have two hashes; one release ID cannot be republished
  with different bytes or disclosure. The approval table and the separate singleton active-release pointer are deliberately empty. Activation is a separate reviewed operator step. Prior versions remain immutable but stale workers carrying a superseded manifest cannot report acceptance or insert a fresh receipt for it through the adapter.
- `PostgresSiteTermsReceiptStore` is injected into the existing staged service.
  The service still requires a schema-valid manifest supplied by a server-only
  approval provider. The adapter independently demands that the same manifest
  is registered and its immutable document metadata re-hashes to the requested
  fingerprint. With no release or a mismatch, it throws rather than returning
  accepted or a fresh required form. Future handlers should map this generic
  failure to a fail-closed unavailable response with no sensitive logs.
- Two simultaneous workers arbitrate via the primary key `(owner_key,
  release_fingerprint)`. Within a transaction the adapter inserts with
  `ON CONFLICT DO NOTHING`, then performs a separate lookup, returning the
  winner's original PostgreSQL timestamp and method. It never updates a
  receipt. PostgreSQL READ COMMITTED gives the second statement a fresh
  snapshot; serialization/network errors are not treated as successful
  acceptance. PGlite tests exercise competing callers against its single
  connection; production cross-connection behavior still needs a controlled
  rehearsal.
- The app module exports no deployed handler, creates no connections and obtains
  no credentials. Runtime should receive a least-privileged, server-only role:
  SELECT on the active pointer, release/document metadata and receipts, INSERT on receipts only.
  Provision that role and its explicit RLS policies separately after review;
  the draft intentionally grants nothing. A database owner can bypass RLS or
  alter schema/triggers, so these controls are not a tamper-proof audit system.
- Receipt data comprises a purpose-specific HMAC owner key, release fingerprint,
  database acceptance timestamp and affirmative-submit method. Raw account IDs,
  email, IP, user-agent, guest token, challenge, signature and prompts are not
  stored. The HMAC key is **pseudonymous personal data**, not anonymous.
  Guest and account domains remain distinct and no consent transfer is allowed.
  Key rotation or loss can affect matching; choose a scoped secret and approved
  rotation/reacceptance procedure before activation. Never expose raw secrets
  or pseudonymous keys to browsers or logs.
- The release/document records retain immutable versions and hashes but do not
  retain the actual published legal bytes. A reviewed archive must independently
  serve the exact versioned bytes at the pinned same-origin paths and verify
  downloaded content against the approved manifest before registration and at
  deployment. Pin and retain the exact checkbox/disclosure presentation too.
  Archive failure must stop publication/acceptance.

## Decisions still required before activation

Counsel must review purpose, necessity, evidence, data-controller disclosures,
legal basis, storage location/access, duration, deletion/erasure handling
and dispute/legal-hold exceptions for account and guest receipts separately.
The draft does not define a retention period, authorize perpetual storage,
or decide what to do when a user deletes an account. A privacy-reviewed
retention/erasure process must exist before collecting real receipts.
Append-only triggers and foreign keys enforce ordinary operation invariants;
a narrowly controlled, auditable retention/erasure procedure may need a
separate migration/privilege after counsel approval. Approve backups, restore
testing, key handling, logging controls and incident response before enabling.

Test locally against synthetic PGlite data; never register real legal
documents or run this migration against production without separate approval.

## Default-off server route and paid admission fixture (draft)

The staged `api/site-terms.ts` handler now has explicit draft rewrites for
`GET/POST /api/legal/site-terms` and `GET /legal/archive/:version`.
**Do not activate:** there are no approved actual document bytes, release
registration or configured rollout values. The client dialog and its
status/acceptance contracts remain unmounted pending counsel and UX review.
Absent exact rollout opt-in, status returns `{rollout:"off"}` without auth or
database access, all mutations/archive paths refuse, and existing paid
admission behavior is unchanged. Server opt-in requires matching operator
approved fingerprint, scoped high-entropy owner HMAC secret and canonical
HTTPS origin as well as the registered active pointer. Never enable the
server before reviewed client integration, otherwise paid users would be
blocked with no new acceptance UI.

The draft 002 migration adds immutable private UTF-8 text archives, with
payload size limit and no browser grants. It inserts no text. The runtime
checks hashes of both exact archived documents before any acceptance status,
checks the manifest fingerprint independently, binds each challenge to a
verified account/release, and uses the existing transactional receipt store.
It never resolves a guest/adopts a guest receipt. GET/status/archive browsing
cannot accept, POST requires exact configured origin and JSON; an owner
switch or changed release makes the old form invalid. Approved archived
version paths serve verified bytes as plain text with nosniff and restrictive
CSP. This does not authorize an archive format or actual legal publication.

When explicitly enabled, paid AI credit reservation and provider scope
recheck account receipt; new checkout requires acceptance before Paddle
transaction creation. Failed/unavailable legal state never buys/sends an AI
operation or creates a checkout. Existing checkout legal gate, purchase
disclosures and immediate-service consent remain separate. History, balance,
refund requests, account operations, webhook processing and reconciliation
are not conditioned on platform assent. An already-started service is not
retroactively invalidated.

Tests use only synthetic PGlite records and mocked HTTP handlers: default
off/no DB or auth IO, absent approval, missing/wrong archive bytes, exact
archive text, cross-origin/guest rejection, unselected or owner-injected
form rejection, owner-bound idempotent acceptance, stale release requiring
fresh assent, paid meter and checkout refusal, continuation of history
access and accepted meter admission. No hosted migration, real receipt,
provider/Paddle request, or production environment setting was made.

Remaining: counsel-approved exact text, archive format, privacy/retention,
erasure and access rights, privileged publication procedure and database
permissions, secret storage/rotation, client gate mounting in paid-use and
purchase controls (account-switch, stale-version and focus/keyboard
rehearsal), actual staging and live rollout approval. Do not enable the
server until these are complete.

## Draft account UI integration (still OFF)

`SiteTermsGate` mounts the existing affirmative dialog in the current
conversation/course paid panels and the purchase-choice controls only when
`NEXT_PUBLIC_SITE_TERMS_ROLLOUT=enabled`. The absent flag performs no status
fetch and preserves existing controls. The server flag remains independently
off and authoritative; its off response bypasses the modal. This does not
authorize activating either flag. Signed-out users do not fetch or leave
receipts; switching verified client account remounts the gate, cancels old
status requests and invalidates the old dialog. The server verifies the
actual authenticated account independently. Accepted server state bypasses
the form, changed release or HTTP 428 rechecks the server, rejection/decline
blocks paid controls, and a failed status cannot grant access. Purchase
history/refund controls and checkout processing are outside the gate.
Purchases retain their separate per-transaction disclosure and consent.

Synthetic UI tests cover off, server off, already accepted, explicit
unchecked assent, changed release, refusal/decline, status failure, and
account-switch with delayed POST response. Native-browser modal/focus,
multiple concurrently mounted paid surfaces, and actual server/client
configuration remain launch QA items.

**PR #269 integration:** reviewed head 376a70c6f6b1467ac96a9703a2c817d89925133e.
It independently edits `web/features/billing/ai_access.tsx` and
`web/features/billing/BuyCredits.tsx` (also `api/billing.ts` on the earlier
server slice). The imports and AiPaywall branch are straightforward to
reconcile, but BuyCredits' request/phase/purchase-control changes overlap
the resume implementation: do not blindly choose either file. Preserve
#269's single-open, localized preview, consent and existing-transaction
resume logic while adding the gate and the 428 status refresh for fresh
purchase, not for payment completion. #269 introduces
`PricingPurchasePanel.tsx`; this branch does not have that file, so the
new direct pricing purchase surface must also be wrapped/tested after
integration. Review whether resume can CREATE a new paid transaction;
the legal server gate must cover new spending while not blocking history,
status, refund or already-paid delivery. No main merge or #269 change is
part of this draft. Do not activate until counsel, archive, retention
and role/secret approval plus these integration checks are complete.

### Checkout resume integration (draft, rollout still off)

The purchase dialog opened by both the account and pricing pages shares the
same receipt gate. The owned-link GET verifies eligibility and supplies only
the existing package for a localized quote. The POST rechecks the payment,
current disclosure and immediate-service consent before the active account
receipt admission; no provider lookup or checkout opening may occur before
admission. On a receipt-required refusal, the dialog discards both consent
checks, re-verifies the same original link (if present), and obtains a fresh
localized quote. It does not create a replacement transaction. Payment
history, completed-payment status and refund requests remain independent of
receipt admission. Real checkout, live legal registration and hosted DB
migrations are still outside this draft.
