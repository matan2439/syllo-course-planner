# Payment-scoped exposure rehearsal (offline only)

No application route, migration runner, provider, Paddle, or launch flag is
connected to this code. The result `recorded` is not dispatch authorization.
The private draft tables are accessible only to a privileged synthetic test
connection; no production role has been selected. We do not know the actual
owner's cash/risk ceiling or final remittance; all seeded policy numbers are
hypothetical test fixtures, not recommended prices or commercial settings.

## Scope

One already reserved paid reply allocated wholly to one purchased lot, with
both relational payment links and ownership verified, normal payment risk,
production completed payment, fresh complete adjusted USD earnings evidence,
and an explicit rehearsal policy specifying total, per operation and minimum
remaining risk/margin bounds. An unknown or reduced observation cannot create
a reservation using a previous higher number. No assumptions from local
buyer-currency gross. Old finished operations, released requests with unknown
cost, legacy direct consumption and inconsistent accounting fail closed.

Under the same transaction, take the existing adjustment path's payment lock
before account/operation/lot locks. Re-read the current accounting projection
under the payment lock (existing evidence ingestion takes that lock too).
Compare the immutable hold sum and counter; conditional counter increment
enforces the smaller of explicit max exposure and adjusted reported earnings
minus the hypothetical remainder. Append an operation-ID unique immutable
hold in the same transaction. Insertion failure rolls back the increment.
Replay does not return a new success; cancellation/refund never automatically
releases cost exposure. No charge/grant mutation or actual provider settlement.

Per-operation maximum here is a supplied rehearsal bound, never a browser
value or an estimate from provider response. The separate #265 provider token
budget draft must be reviewed independently. A future reviewed integration
must derive this whole-operation bound from that exact immutable cost policy,
and require it before *all* provider dispatches, not let a caller choose a cheap
number. This prototype is not wired to that other branch and does not copy its
provider attempt/settlement ledger.

## Evidence limits / before commercial launch

PGlite uses one connection. Promise.all competes for one payment and proves
the SQL transaction/counter/journal contract in this fixture, not actual
multi-connection scheduling, isolation, deadlock freedom or crash durability.
Before mounting, rehearse independent PostgreSQL connections, webhook lock
ordering and account restrictions; test committed hold acknowledgement loss.
A remote refund/chargeback may arrive after a successful local reservation,
and reported adjusted payout earnings do not prove actual remittance. Existing
holds are retained pessimistically so a later reduced cap may block future
work but cannot unspend money. Actual cash/remittance proof, approved global
and per-account exposure, fees/tax/chargeback risk, legacy provider usage
reconciliation, legal/data retention and database roles remain mandatory.
No earnings or break-even guarantee is implied.

## Cross-draft operation binding rehearsal

This independently stacked review draft uses #270's source and **only the
pinned #265 SQL** from commit
`95395e09c37d89a8168af43ec8af8051f8ec1c17`. It does not merge those branches
or register migrations. The amount accepted for the full operation is no
longer supplied by the rehearsal caller: it comes from the locked #265
operation policy, up to its exact 300,000,000 nano-USD ceiling. Locks follow
provider-policy first, payment → account → operation → lot next. The original
#270 wrapper now delegates through an offline transaction seam so the earned
hold, exact #265 run, and immutable owner/run/payment/lot/cap/rate binding can
commit atomically. A denied run or failed binding insert rolls all of them back.

The separate attempt rehearsal rechecks locked relational identity, the same
policy bound/rate/environment, the hold journal and current adjusted USD
evidence before using the actual #265 SQL reservation. It checks capture
freshness again after reservation, before COMMIT. It returns only an accounting
test result, not an authorization or output limit. Unknown / changed evidence,
mismatched ownership or lot, unlinked run, refund, stale policy, expired /
blocked run or uncertain attempts fail closed. Settled or uncertain attempts
never automatically release the full payment-level exposure.

Reproduce without combining branches (the script verifies the pinned file's
SHA-256); both drafts' SQL apply only to PGlite, with synthetic fixture policy:

```sh
git show 95395e09c37d89a8168af43ec8af8051f8ec1c17:scripts/migrations/billing/006_provider_budget_draft.sql > /tmp/syllo-provider-budget-draft.sql
node --import tsx scripts/rehearsals/provider-earned-linkage.ts /tmp/syllo-provider-budget-draft.sql
```

10/10 pinned integration scenarios and 15/15 existing durable revenue regression
tests passed locally, both standalone and root TypeScript passed. PGlite here
is one connection: stacked draft #283 independently proved the prior
payment-level lock schedules on PostgreSQL, **not** concurrency of this
new global-policy-first bridge. Real independent-session integration and
different lock/settlement schedules remain untested. Most importantly the
existing #265 SQL functions still permit standalone provider-ledger opens /
reservations if called directly; the bridge denies such unlinked runs but
does not revoke those paths. Production integration must enforce the same
binding at every wire dispatch and eliminate all direct/bypass authorization,
validate real full token counts, approved account/global cash exposure,
reconciliation, roles and legal policy. No provider dispatch, legal
acceptance, settings, commercial launch or guarantee of profitability follows
from this rehearsal.


## Independent-session test for the linked rehearsal

This separate stacked test-only draft exercises the exact #284 bridge and
pinned #265 migration in a fresh disposable PostgreSQL cluster, on a private
Unix socket with no TCP listener or supplied DSN or app credentials. Actual
distinct backend PIDs and `pg_blocking_pids()` verify that each tested competing
transaction waits before the holder commits or rolls back. This job runs only
against the unmerged #284 branch.

It covers two open races (same payment cap, same operation but different run),
competing-run rollback and actual binding insertion failure, concurrent
attempts, lock-only observation invalidation, real synthetic refund processor in
both orders, and uncertainty becoming committed while another attempt waits.
A final negative test intentionally invokes the existing separately unmounted
#265 SQL run and attempt directly in the isolated fixture: if these calls can
record a hold without #270 backing, the test verifies that the #284 bridge
rejects the unlinked run. This demonstrates a remaining bypass to close before
runtime integration; it does not send any provider request or claim to fix the
bypass.

Reproduce from an isolated checkout containing the pinned #265 object:
```sh
git show 95395e09c37d89a8168af43ec8af8051f8ec1c17:scripts/migrations/billing/006_provider_budget_draft.sql > /tmp/syllo-offline-provider.sql
node --import tsx scripts/rehearsals/provider-earned-linkage-pg.ts /usr/lib/postgresql/16/bin /tmp/syllo-offline-provider.sql
```
The harness validates the exact SHA-256 of the separate provider migration.
No migration runner, runtime authorization, wire call, hosted DB, production
setting or actual checkout is involved. CI must report the actual assertion
results; these schedules do not prove arbitrary schedules or crash recovery,
cash-backed proceeds, authorized roles or that every runtime dispatch is bound.
