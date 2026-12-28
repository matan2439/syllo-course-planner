# Site terms acceptance — staged, not active

This slice implements an unmounted, compact Hebrew/English form, a shared
versioned contract, and an offline service with a synthetic in-memory receipt
store. It does not change /terms, /privacy, landing, checkout, auth or current
customer access. No draft is activatable by this change; no real legal release,
route or database migration is included. All fixtures are synthetic.

## Flow after counsel and operator approval

1. Create an immutable legal-release manifest with the approved terms and
   privacy notice version, actual SHA-256 of the exact approved bytes,
   corresponding immutable same-origin archive paths, release ID and the
   approved text of the acceptance control (presentation version). Serve and
   retain those versions; counsel must decide whether notice-only changes
   require re-presentation. The privacy link is informational, not blanket
   consent to data processing, marketing, or disclosure.
2. Route GET status and explicit JSON POST to a server-owned receipt service.
   Resolve an existing server-verified Supabase account or server-issued guest
   cookie, never a client body owner. Avoid invoking the planner data adoption
   operation for legal checks. The guest cookie identifies a browser only, not
   a person. Treat a present but invalid/transient account session carefully:
   require re-resolution instead of silently accepting for a guest.
3. Configure a dedicated stable server-only HMAC key, not the billing secret.
   Bind the signed, expiring form challenge to the resolved owner and exact
   release. Strict request validation and server time; no IP, user agent,
   raw account ID or guest cookie in the receipt. A guest form/receipt never
   authorizes an account and vice versa. Check current release again before a
   commit across rotating releases/rollouts.
4. Implement a server-only durable adapter with unique (owner_key,
   release_fingerprint), insert-if-absent semantics (including concurrent
   requests), no unauthenticated REST access, reviewed retention and
   deletion rules. Use local synthetic DB rehearsal and separate approval
   before any hosted write/migration. The memory prototype is intentionally
   not deployable storage. Determine lawful retention of historic receipts
   and what happens after account deletion or guest cookie expiry.
5. Add same-origin/CSRF, JSON content-type, body-size and rate checks; no-cache
   responses, no challenges or receipts in logs. Return appropriate HTTP
   statuses for stale/malformed/unavailable requests and ensure all paid or
   other gated entry points enforce the same authoritative current release,
   without treating storage/network failure as acceptance.
6. Mount only at the counsel-approved user entry points. Fetch owner-specific
   state on initial entry and auth transitions; remove stale forms on owner
   change; display the form only when required. Save on explicit checked
   submit, show any failure and retry/refresh, and only dismiss as approved
   after a matching server receipt. A release change or needed reacceptance
   presents a fresh unchecked form. No browsing or localStorage-based blanket
   acceptance, no acceptance by a checkbox merely being visible or checked.
   Decline/defer stays a meaningful choice (no grant), with future gating
   restricted to the reviewed features; never obstruct access to the legal
   documents, privacy requests, refund requests, support, or account controls.
   No acceptance of existing users by migration.
7. Activate after final legal sign-off, archive validation, database approval,
   endpoint integration, multi-worker/concurrency, direct-API bypass and real
   browser keyboard/focus, screen-reader, mobile, dark mode and owner-switch
   tests. Paid checkout has distinct disclosure and refund/consumer protections;
   this flow never substitutes for them or opens Paddle Live. Do not alter
   refund rights or access to purchased entitlements without counsel guidance.

## Prototype guarantees and limits

- Server status GET does not write a receipt. A published manifest is validated
  and draft/absent manifests refuse acceptance.
- An affirmative strict request must match the supplied release, hashes,
  presentation and owner-bound form challenge; malformed, stale and expired
  submissions refuse to write. Records are idempotent for the same owner and
  release, including simultaneous submissions within a process.
- Each accepted record captures release, document refs, affirmative method,
  pseudonymous owner key and server timestamp. Receipt data and challenge are
  independent of checkout acceptance. No raw identity is returned.
- Native dialog uses an unchecked checkbox; links open separately, decline
  does not accept, network failure is not acceptance, new challenge resets
  and old response is ignored after change. No persistent browser flag.
- These properties are tested offline, NOT proof of actual account issuance,
  operational security, immutable archive delivery, durable database,
  legal enforceability or complete server-side coverage.
