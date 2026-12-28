# Hidden BME selected-track allocation, 2026/27

Stacked on refreshed hidden consolidation #298 (d3ae8eab), not production.
No student choice, live status, deployment, database operation or inference
is authorized by this branch.

## Official requirement

Source: [TAU BME TCID 7623, 2026/27](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=7623).
The exact current program and listing evidence is already pinned in the BME
degree's evidence.json. In particular, source facts
tau:7623:2026:rama:5:hesber:39f45f8c1f60 and the three track sections
15, 21 and 22 specify two of three specializations, four distinct
courses within each selected track including its three mandatory core
courses, and two extra elective courses from the eligible pool (which may
be in unchosen tracks). Ten counted elective identities and 40 semester
hours are required. Weighted grade credits are a different metric.

The 47 elective IDs now have **one countable category** (10 courses).
Membership in each specialization lives solely in the new structured
`selected_track_allocation` rule, not multiple countable categories.
The old category `min_credits=40` was removed because it compared the
wrong weighted metric; the exact 40-semester-hour minimum now lives in the
typed rule, using the official per-course shaotuni values. All 47
course hours are source-pinned and consistent across the repeated listings.
No generic degree total/metric waiver was made.

The shared evaluator consumes only an explicit `selectedDegreeTrackIds`
choice, never user interest or implicit selection. It reserves every
mandatory track core before finding distinct assignments for the remaining
track slots, then two distinct remaining eligible electives. It returns a
deterministic allocation witness and total semester hours. Search is bounded;
an exhausted bound is needs_review. Missing explicit choice, unknown or
ambiguous conditions cannot pass a final candidate. A course in an unchosen
track may be an extra elective but cannot satisfy an unchosen-track quota.
The real planner's existing final candidate gate rejects unresolved degree
rules. Active ME/EE/CS use their existing rule kinds unchanged; the new
kind is degree-wide completeness, not a placement error on a partial plan.

## Exact biomechanics contradiction

Source facts:
- tau:7623:2026:rama:22:hesber:c89780b6d9aa names required track courses
  0555-2407, 0555-3140, 0555-4711 and the 17.5-hour condition.
- Their course listing rows each specify 4 semester hours; the greatest
  listed fourth option is 0542-4722 at 5 hours. Thus the three mandatory
  cores total 12, and four courses can total at most **17** hours.
- tau:7623:2026:rama:5:hesber:39f45f8c1f60 still requires four courses
  per selected track.

This is a catalog-wide source contradiction, not student underperformance.
Choosing biomechanics yields needs_review naming 17 versus 17.5. We do
not assume a fifth assigned track course, reassign an additional elective
to the track, infer weighted credits, or lower the stated threshold.
A registrar/source clarification is needed.

## Remaining gates

The rule is deliberately not marked enforced_by evaluator for launch:
authoritative confirmed choice still needs persistence/wire integration
and ambiguous biomechanics remains blocked. #303/#305/#306 canonical
cross-window admission remains review-only; no early elective placement
was enabled here. Other conditional variants, syllabus prerequisites,
cohort rotations, total metric and humanities eligibility remain unchanged.
All BME status/capabilities remain draft. This branch makes the evaluator
and single canonical requirement model executable, not a degree ready
for production.

## Verification

The branch-only CI workflow runs source-bound API, existing ME/EE/CS rules,
planner candidate/model regressions, API typecheck and Python source/spec
checks. Do not claim a passing result until the recorded run is complete.
