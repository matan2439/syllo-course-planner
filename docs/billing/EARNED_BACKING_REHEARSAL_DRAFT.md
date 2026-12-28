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
