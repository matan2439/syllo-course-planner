# Review-only atomic degree-level elective claim proof

Stacked on #303. The existing early/main window repositories version
independently: two admissions of the same voluntary elective for the same
owner can both succeed. This proof is confined to
`tests/api/helpers/degree_claim_review.ts` and an ephemeral PGlite database.
It adds **no registered migration, application import, production database
access, saved-board migration, or live eligibility**.

## Contract demonstrated

For a *verified single voluntary elective only*, the canonical key is
(owner, institution, degree/catalog ID, course ID), not a window ID.
A trusted scope-status row is locked before reading both window boards and
the claim index. Unknown scope/status, stale status revision, unverified
placement, unrecognized repeat policy, or inconsistent historical index
fails closed. The incoming request cannot supply the verified eligibility
record or an arbitrary replacement board.

On a verified new admission, the existing actual
`BoardRepository.nextRecord` transition performs the target-window CAS
and mints its version. The canonical unique claim and new window board
record are then stored in the **same SQL transaction**. A storage failure
after claim insertion rolls both back. A second request for the same
canonical course in another window receives `already_claimed`, and an
exact request replay returns the first receipt without another mutation.
This is one *projected elective slot*, not earned credits, proof of
personal enrollment or satisfaction of the degree's specialization/hours.

The prototype intentionally requires a trusted current eligibility
determination for the chosen semester. For BME 0555-2910 that determination
would require the verified programming prerequisite (0509-1820) completed
before the selected semester, or a verified accepted basic-programming
equivalent. The test's status rows are entirely synthetic; they do not
assert actual student completion or assign waiver authority.

Before writing anything, the transaction compares every saved window
placement of the target course with the canonical claim row. Historical
duplicates, an old single placement not yet indexed, or a claim without
the matching board placement require explicit reconciliation. Existing
boards remain untouched. The prototype does not silently pick a winner.

The current source explicitly allows ME 0542-2500 in semester 4 **or** 5,
and both existing catalog windows auto-place that compulsory alternative.
It is not a voluntary-elective admission: this narrow guard returns
`separate_rule_required`, preserving both existing records for separate
review. Annual spans likewise remain outside this guard. Do not apply
a global one-occurrence rule to annual or documented alternate placement
without their own authoritative semantics.

## Verification and limit

43 API tests passed (7 new PGlite/source tests and 36 existing repository
and cross-window blocker tests). The new tests verify:

- Two concurrent calls (early/main) launched together produce exactly
  one successful version `bv_1`, one `already_claimed`, and one
  persisted canonical claim; exact replay is non-mutating.
- Same-numbered claims are isolated by different owners and institutions.
- An injected exception after the claim INSERT and before board write
  rolls both back; the other window can subsequently commit `bv_1`.
- Stale board CAS/version and stale status revision, missing/unverified
  status, and unverified semester eligibility fail without mutation;
  successful current-version admission retains unrelated saved courses.
- Historical duplicates and unindexed old placements stay unchanged.
  ME 0542-2500 alternative and annual test policy remain unsupported.

PGlite runs one connection; the test executes real SQL constraints and
transactions with concurrent submitted calls, not independent-connection
production lock scheduling. Independent connection/process simulation,
with the exact production schema and transaction adapters, is still needed.

## Production integration remains blocked

Both authoritative Apply and manual add/move/remove, saved-plan restore,
and status/completion changes would need the same authenticated owner,
trusted institution/degree mapping, versioned cross-window state and
canonical atomic lock/claim protocol. The unique claim constraint and
board/receipt writes must share their actual transaction; implementing a
standalone preflight or checking only the current window would reintroduce
the race. Cross-window move/release needs one atomic transaction with both
window expected versions and the canonical claim; deletion, course
completion, optional repeats/retakes and legacy reconciliation are separate
unimplemented operations in this prototype. Existing annual and compulsory
alternative rules are explicitly not changed. The BME compound selected two
track/core rule, degree hours metric and all other release gates remain
unchanged; #303 discovery remains detached and unplaceable.
