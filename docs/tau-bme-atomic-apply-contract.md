# BME hidden Apply: concrete transaction admission contract (review only)

Status: BLOCKED, design only. Read against combined hidden review commit
`d6dc639a4aaab36a5ff3f12e03c5aa5197f6385f` (#314). This is not a migration,
database operation, runtime feature, public degree release, or proof that any
existing deployment's two database URLs refer to the same physical database.
Retain the unconditional hidden BME 422 in `api/ai/apply-plan.ts` (including
replay). Draft UI must still explain that Apply is not available.

## Why the current stores cannot provide this invariant

* `api/ai/student_workspace_store.ts:110–132,214–223` selects the account DB
  via `databaseUrl()` (workspace references auth.users) and saves
  `student_workspace_documents` via independent CAS, keyed by owner_hash and
  scope_key. `api/ai/bme_track_choice.ts` reads exactly
  `degree_tracks:biomedical_engineering_2027`; revision 0/null means absent,
  not a confirmed pair. The strict snapshot schema and source key
  `tau:7623:2026:4-4-2:v1` must remain.
* `api/ai/apply_runtime.ts` selects the planner DB independently, preferring
  SYLLO_PLANNER_DATABASE_URL over DATABASE_URL. The planner transaction
  `api/ai/postgres/postgres_authoritative_apply_store.ts` is not the workspace
  transaction. Two different physical databases cannot share an advisory
  lock or ordinary ACID transaction. Same project-ref, equal-looking URLs or
  same PostgreSQL server is not proof of the same database/transaction.
* Even if physically colocated, `validateAuthoritativeCandidate` currently
  reads board, academic context and choice through independent store/pool
  calls; the Apply transaction locks only owner_hash + requested window ID,
  and idempotent receipt replay occurs before validation. A second read or
  compare immediately before write cannot close the race; a nested
  independent begin is not the existing transaction.
* `postgres_board_repository.ts` uses the same window-scoped lock, not a
  canonical-degree lock. `student-workspace.ts` restore calls repo.commit,
  including replay; `student_semesters.ts` separately saves added columns.
  `postgres/adopt_owner.ts` copies boards/contexts to account per window
  while workspace adoption separately moves documents. Both can defeat a
  claim guard or reuse a stale revision if left unchanged. Proposal
  supersession and academic-context writes also need a coherent snapshot.
  No unreviewed browser write, manual save, restore, added-semester path,
  import, deletion, adoption, or development bypass may remain able to
  mutate a BME board outside the chosen admission boundary. Audit all callers
  of repository.commit and direct SQL board writes before enabling any one.
* Related evidence: #306 real independent PostgreSQL sessions proved a
  hypothetical canonical claim/board transaction with lock contention
  (run 52365981702, 48 selected tests). It did not exercise these production
  stores or choice revisions. #309 / #311 verify source-bound track allocation
  and choice/fingerprint/reload in hidden preview; they do not prove
  atomic Apply.

## Recommended minimal architecture (not implemented)

Make the **planner database** the single authority for hidden BME academic
choice + admission + both board windows + proposal/context + receipt.
This supports the existing dedicated planner DB option without cross-DB
two-phase commit. An account DB copy may be read-only historical audit
evidence; it must not be a second writable authority or a fallback when
planner storage is unavailable. Do not create or mirror a customer record
under this review.

Proposed review-only schema/interface additions (names illustrative, exact
DDL/migration review required):
1. A planner-owned canonical choice relation keyed by
   (owner_hash, institution_id, canonical_program_id), with nonnegative
   bigint revision, explicit source_catalog_key, strict normalized pair
   or clear, and a document-generation/epoch token (owner adoption and
   cutover must not make an old revision number valid again). No account
   database FK; use the same server-resolved owner and ownerStorageKey as
   planner_boards, not a browser-supplied hash. Index/constraints verify
   exact known scope, unique distinct pairs and source version. A missing
   row means unknown and fails closed. All writes use CAS. Read and save
   routes use this authority; preserve Hebrew conflict reload/reconfirm.
2. Canonical admission lock key computed from a domain-separated,
   unambiguous tuple of owner_hash, institution_id = tau, canonical program
   = biomedical_engineering_2027. Only catalog-registered BME windows are
   admitted. Do not trust a regex-derived arbitrary window name; bind actual
   early and main board identities with server metadata. Use the same
   transaction lock in every BME board and choice mutation, including
   first insert (no row yet). Lock acquisition order: canonical lock,
   legacy per-window locks in sorted order if needed during transition,
   proposal/context/choice and board rows consistently in known order,
   claims/receipt. Never allow an old window-only writer while enabling this.
3. A degree-wide voluntary elective claim indexed uniquely by
   (owner_hash,institution_id,canonical_program_id, normalized_course_id)
   with source window and board version. Only officially eligible voluntary
   same-numbered courses, initially 0555-2910 creative lab, explicitly
   source-bound to TCID 7623 / 2026. Derive course IDs/semester eligibility
   server-side, not from claims provided by browser. Existing board rows
   and authoritative completed/currently-taking statuses are still checked
   in the transaction: an absent claim is NOT evidence of absent historical
   placement. Incomplete/unresolved history refuses a new admission. Legacy
   duplicates are retained, flagged and not auto-deduped or silently counted;
   backfill/correction is a separately reviewed decision. Annual sequences
   and compulsory alternative semester placements (ME 0542-2500) are NOT
   this rule. Do not promote or cross-apply BME-specific course policy
   to active ME/EE/CS/IE.
4. Proposal binding must retain explicit authoritative choice epoch/revision,
   strict catalog key + sorted tracks, and corresponding canonical
   context/board snapshot digest (both relevant window versions and complete
   course status) with existing profileVersion, academicStatusDigest,
   candidateIdentity, constraintFingerprint, TTL and supersession.
   Fingerprint remains a server-derived integrity check, not a substitute
   for transaction-held versions; pin the reviewed catalog/rule digest used
   by validator. Existing kind absence leaves legacy fingerprints unchanged.
   Receipt stores as-committed choice/snapshot binding plus operation identity
   so replay can be distinguished from a fresh admission. All schema changes
   must be version/capability checked; do not change the global v1 readiness
   check in a way that breaks active programs. No registered migration here.

An alternative colocated design may lock the exact existing account
workspace row through the same Apply transaction and use one database
connection, with shared mutation locks including missing-row inserts and
adoption. It only works if deployment proves physical colocation/schema
permissions as an explicit prerequisite; if separate DBs are supported it
must refuse BME Apply on that configuration. Do not perform any probe on a
hosted DB merely to decide between architectures. The planner-owned
approach avoids coupling admission to auth.users.

## Concrete RPC/service transaction (contract, not mounted)

Define a server-internal application service (or reviewed restricted RPC
with equivalent semantics), e.g. applyBmeCandidate(requestOwner,
registeredWindowId, proposalId, candidateId, expectedBoardVersion,
expectedProfileVersion, expectedAcademicStatusDigest, expectedChoiceToken,
idempotencyKey, confirmRemovals). The request values are hints/expected
versions, not authoritative choice or plan content. Never accept raw course
placements, owner hash, institution, source key, or claim set as proof.
Any RPC must be inaccessible to anon/public client roles and not expose
other owners; server verifies ownership and uses constrained permissions.
No network/LLM call under lock.

    BEGIN (one physical PostgreSQL session);
    derive exact owner/institution/canonical degree/window from server;
    acquire canonical transaction lock;
    load choice and authoritative snapshot through THIS transaction;
    lock existing registered window board rows and relevant context/proposal;
    validate receipt-operation identity and exact replay prerequisites;
    reject absent, malformed, cleared, stale, conflicted or wrong-owner choice;
    reject inconsistent/missing snapshot, stale board/profile/context,
      expired/superseded proposal, non-applyable candidate or identity mismatch;
    use transaction-loaded inputs + pinned catalog for pure validation;
    compare recomputed fingerprint and explicit choice binding;
    verify exact 4+4+2 distinct allocation and 40 semester-hour floor
      (main only, never weighted-credit substitution); unresolved biomechanics
      source contradiction and provisional humanities block affected decisions;
    derive additions/removals from authoritative candidate vs saved windows;
    validate prerequisites, status, removals and cross-window elective claims;
    reject new claim conflicts, historical dangerous duplicates or unknowns;
    write updated claims + board CAS + receipt in one transaction;
    COMMIT;

Pure validator boundary: refactor existing authoritative candidate helper to
accept explicit immutable tx-derived academic context, committed windows,
choice and exact reviewed catalog; no get*Store calls in that boundary.
Do not use existing-error diff to turn unmodeled/contradictory track rule,
unknown status, or cross-window duplicate into a pass. Final BME main
allocation must not treat creative lab twice. Early elective eligibility
is solely the exact official programming prerequisite and verified placement
term; do not require a late track allocation to place early lab, nor
expose the other 46 late-only courses early. Continue to block early Apply
as well until its source and admission gates are complete.

Choice save/clear must take the same canonical lock, check exact expected
choice token, validate document, mint next revision and invalidate affected
proposal eligibility atomically. If choice wins first the old Apply fails;
if Apply wins first save can change choice only afterwards, leaving existing
saved plan untouched but visibly needing revalidation, never a falsely
certified plan. Stale/uncertain saves are not retried on behalf of the user.
Do not transfer a choice to another owner with an unchanged token during
guest adoption. Adopt both windows and choice atomically in the authority
or fail closed; account/guest collision is a review case, never combine
boards/choices automatically to satisfy the rule.

Replay policy: existing legacy store returns receipt before seeing current
constraints. BME must not run that path. Same operation identity+binding
may return the previously committed receipt without new writes, explicitly
as historical result if status advanced; do not present it as the current
board or an approved current plan. Safer first implementation refuses stale
choice/window/context replay with conflict and requires authoritative
reload. Exact same current receipt may replay only with matching owner,
canonical scope, candidate, idempotency key and committed version. A
different request with same idempotency key conflicts. On timeout/uncertain
commit do not synthesize success or retry with a fresh key; resolve exact
receipt or explicitly return unknown and require reload. All rejection
paths leave board/claims/receipt unchanged.

## Cutover and required acceptance evidence

No customer data, migrations, paid inference, runtime registration or
launch in this review. First review the physical placement and exact
migration/RLS/grant policy. Before activation reconcile any hidden
workspace document with planner-owned canonical record under a coordinated
write freeze; verify owner identity, pair/source and revision epoch;
missing/conflicting records need explicit re-confirmation. Never copy
active-program records. Backfill only known verified voluntary claims by
scanning saved BME windows, report duplicate/unknown histories without
deleting or modifying original records. Inventory all writers and block
old mutation routes. Test upgrade/rollback (schema and routing) on
disposable database; rollback means disable BME Apply and preserve all
records, never revert to weaker write route.

Acceptance on disposable independent actual PostgreSQL sessions (not yet
run for this contract): same owner early/main same course race with observed
blocking backend and exactly one commit; choice clear/confirm vs Apply
race in both orders; stale epoch after adoption; no row on first insert;
stale CAS both board windows; stale context/profile/fingerprint, malformed
scope/unknown choice and biomechanics contradiction; rollback after claim
or board write including receipt; uncertain response + exact replay vs
conflicting replay; restore/manual/adoption paths cannot bypass lock;
owner/institution/program separation; existing duplicate preserved,
annual/compulsory alternative unaffected; active ME/EE/CS/IE regression;
schema capability missing -> fail closed. Extend #306's real PG proof only
after actual transaction-owned service exists. No fabricated test count.
Until all these steps plus independent source/readiness blockers are
verified, the hidden BME 422 and UI gate are the correct behavior.
