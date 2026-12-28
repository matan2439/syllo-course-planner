# TAU Industrial Engineering 2026/27: interest evidence readiness

**Review only.** The draft is not ready to enable. This slice does not change
the registry, agent prompts/tools, planner, board, syllabus assertions, or
program release status. It leaves ME/EE/CS behavior identical.

Run `python scripts/audit_ie_interest_catalog.py` for a deterministic JSON
report; `python -m pytest -q tests/test_ie_interest_catalog.py` verifies
the real committed sources and deliberately corrupted variants.

The source is the existing official TAU program GraphQL capture for
TCID 8913, year 2026 (public program:
https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=8913).
Section 14 explicitly lists eight electives under **מקבץ תפעול מערכות**;
section 15 lists nine under **מקבץ ניהול**; section 16 lists nine under
**מקבץ מערכות מידע**. All 26 listings match the spec exactly. The section
heading is preferred to the slightly different program-body label מחשבים
ומערכות מידע; the existing conflict is not resolved here. These are elective
clusters, not a claim of separate accredited specializations.

The 38 mandatory courses (sections 6–13) and 26 elective courses are
covered, excluding humanities and reserved slots. The report records section
and course listing evidence IDs, exact title, official cluster memberships,
and TCID-specific offering status (59 offered, 5 not offered). Missing
offerings do not fall back to another degree. Forty courses have narrow
literal title hints across operations/logistics, organizational management,
information systems, human factors, economics/finance/marketing,
data/statistics and ML/AI. Twenty-four have no reviewed direct hint
(**unknown**, not negative evidence). Official membership is independent:
for example 0542-4125 environmental engineering belongs to operations but
does not thereby teach logistics; 0571-4153 explicitly names logistics but is
not offered in the current year. A course title that merely repeats the
degree name is not evidence of management.

**Next integration gate:** the current registry lists only manufacturing,
probability/statistics and ML/AI. New interest areas need a scoped canonical
ontology, user phrase aliases and degree-specific clarification/tool schemas
before they affect decisions. The globally shared focus vocabulary currently
appears in live ME/EE/CS schema/clarification paths, so unscoped addition is
not justified. Use the existing normalized-profile and resolver adapters in
a later scoped change, preserving the distinction between official cluster
affinity, title hints, and verified content statements. For ranking or
capability assertions require current official syllabus content and the
existing validated source-span evidence contract, not these title hints.
No grades, workload, job-market estimates, or course equivalences have been
created.

No live model, DB, registration, or catalog access occurred. The separate
IE same-semester draft and shared humanities correction are unaffected; the
curriculum unit, official term, assessment, rule, and personal cohort
blockers remain. A title hint cannot make an unavailable course selectable
or bypass those blockers.

## Scoped preview resolver prototype

The committed `interest-catalog-review.json` is an exact deterministic
snapshot of the audited source, with a parity regression against the actual
spec/evidence/facts. A hidden draft can explicitly opt in to
`scopedDraftInterestChoices` and `buildScopedDraftInterestEvaluation` at the
existing offline generate-plan evaluation entry. The registry's exact program
ID, institution, source year and tcid must agree, and the existing editable
preview allowlist must permit the hidden draft. Both production environment
gates deny it. The ordinary API and canonical focus/tool enums are unchanged.

The preview chooses title areas and official elective clusters separately.
The resolver accepts only explicit scoped IDs, reports unrecognized IDs and
unsupported profile fields, preserves missing course IDs and exact source
offering status, and returns literal title hints and cluster membership
separately. It cannot return numerical fit/rank, user avoidance inference,
syllabus competency, grading, market data, or registration eligibility.
Unmatched title evidence means unknown, not absence. It never interprets
silence as interest.

This is intentionally not wired to the live model prompt or plan optimizer:
the existing canonical tools and clarification options are global, and
ranking requires validated syllabus-content spans and scoped, explicit user
interaction. A later integration must carry a selected program and catalog
year through those contracts, constrain model/tool schemas to its vocabulary,
treat course cluster membership only as official grouping, handle changed
preferences, and re-evaluate actual IE scheduling and cohort intake. No
catalog, degree status, assessment, or source discrepancy is waived.

Reconciliation note (main 3072370d): the independently approved canonical IE ontology and numeric resolver now come from main. This older review-only title-evidence adapter remains a disconnected, explicitly allowlisted nonnumeric diagnostic; it neither overrides approved focus areas nor activates a degree. Distinguish title evidence from verified syllabi.
