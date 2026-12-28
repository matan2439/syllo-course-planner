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
