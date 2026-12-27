# Site terms durable receipts — offline draft only

**Not a production migration, legal opinion, or publication.** This patch does
not mount a route, enforce acceptance, register a release, access a hosted
database, archive actual lawfully approved documents, or change checkout.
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
