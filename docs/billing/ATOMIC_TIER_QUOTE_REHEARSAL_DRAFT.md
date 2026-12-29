# Atomic quote / whole-lot reservation rehearsal (review only)

This is a **separate unregistered rehearsal**, not a migration runner or live
billing route. The SQL in scripts/rehearsals/tier_quote_atomic_draft.sql is
installed only in disposable synthetic PostgreSQL. It inserts no production
policy, entitlement, grant or quote; a policy is disabled by default. Test
fixtures explicitly seed provisional settings. No DB, Paddle, model or
customer data calls. No offer/rights/price changes or public advertising.

## Actual gap closed in the rehearsal

The #342 counterexample proved reserve_ai_credits may allocate a multi-credit
operation across unrelated lots and treats an unchanged owner/operation ID as
a replay even if route/amount changes. That legacy primitive cannot simply be
used for future cumulative tier rights. Here a private policy version specifies
provider/model/tier, per-credit ceiling, package version/quantity/tier and
action route/required tier/burn. Future entitlement grants require explicit
separate purchase evidence and a package version >2; no old v1/v2 rights are
reinterpreted, and old paid credits remain usable via their existing path.

A privileged server persists the #342 quote (canonical parsed-request/context
digest, verified owner, one eligible grant/lot/payment, explicit mode and
route, immutable policy/version, exact burn and cap, expiry). Quote/grant
identity is append-only; binding identity is append-only except a narrowly
scoped transaction-local settlement marker. The reserve function:

1. Locks actual payment then credit account, matching the existing refund
   mutation order. Locks the quote and reads policy/action/grant and exact lot.
   Rechecks ownership and **both** payment↔lot links, package/version/quantity,
   current positive available balance, one eligible purchased lot, clean
   production payment status, no revoked/pending refund/dispute/alert,
   expiry, mode/endpoint/version/model/service tier, burn and ceiling.
2. Inserts the actual ai_operations row, unique quote→operation binding,
   single ai_operation_lots allocation and exact increments to lot/account
   reservations atomically; a duplicate, changed replay or rollback cannot
   consume additional credits or grant another authorization. Any ambiguous
   commit requires reconciliation, not a new provider attempt.
3. Returns only **reserved_accounting_only**. No provider dispatch grant,
   no attempt authorization, no wire request, no output to a customer.

Private review-only triggers demonstrate that the unchanged legacy FIFO
reserve and direct ai_usage debit cannot touch a *future-grant* lot without
the binding. They reject abandoned/stale/altered standalone old finalization
for a new quote. A bound settlement wrapper matches owner/quote/mode/version/
route/digest and exact lot, uses real finalize_ai_credits or release_ai_credits
with a temporary marker in the same transaction, and never charges twice.
The existing release/refund path is not disallowed; release after revocation
preserves actual ledger revocation semantics. Quote use is never reset.
Delivery authority must come from the future real server delivery path, not
a supplied browser boolean. The test marker is not a privilege boundary:
production roles and access to those private tables/functions must be audited.
The synthetic clean-payment rule deliberately refuses ambiguous partial
refunds; legally retained paid rights must be preserved with a reviewed
backing and consumer policy before mounting, not silently withdrawn.
Legacy rights are not repriced or migrated.

## Scope of evidence and remaining blockers

PGlite tests apply the existing billing SQL and this draft twice and exercise
the real ledger and row locks, exact allocation, replay, rollback, same-owner
concurrency, old rights, direct legacy paths, missing/stale/forged quotes,
client permissions, and actual pending revocation. PGlite is one physical
connection; interleaved calls do **not** prove independent backend lock waits,
deadlock freedom or crash durability. An opt-in PR-only workflow scoped to the
review parent branch runs a standalone script spawning a private Unix-socket
PostgreSQL cluster (no DSN/network) and verifies real competing backend waits,
commit/rollback, same-quote races and refund-first. Until that job succeeds
independent backend evidence is pending; production cross-process tests,
including both refund orders, exact commit acknowledgement loss, role tests
and query/load tests remain required.

#265 caps a one-credit reply at a provisional $0.30 and binds a provider run
and attempt, #270 holds payment-scoped earned backing and assumes a whole
payment/lot, #297 demonstrates unlinked provider SQL is insufficient. This
new binding supplies exact immutable quote/operation/payment/lot/policy/
mode/cap identity for a future integrated guard. **It does not revise those
drafts or authorize provider requests.** Their predicates and whole-operation
cap must be parameterized from this binding, and provider run/attempt/earned
cash/operation evidence must be bound atomically at the lowest actual wire
boundary, never use direct/unlinked SQL or browser quote as authorization.
Must prove exact same-byte tokenizer count, rates, cache/output/tier/host, all
model paths, retries and uncertainty, global/account/cash exposure after
failure/refunds, legal review, actual merchant proceeds and cash backing.

Existing production server role might lack access to the new private schema;
the new triggers need explicit audited privileges without exposing table
writes or privileged settlement marker, and actual owner verification and
payment grant fulfillment. Privileged direct writes are not a security model.
No production role selected or migration authorized. Do not apply this SQL
or mount new routes. The current live purchase gate and old entitlement
path remain unchanged. The illustrative prices, action weights, quantities,
and $0.25 envelope in #342 are not a launch decision or profit guarantee.

Reproduce local synthetic tests:
```bash
node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --runTestsByPath tests/api/tier_quote_atomic_draft.test.ts
npm run typecheck
```
