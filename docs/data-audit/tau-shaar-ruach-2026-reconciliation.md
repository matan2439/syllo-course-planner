# TAU Engineering Shaar Ruach 2026/27 — review-only source reconciliation

Retrieved 2026-12-28 UTC. This audit and fixture do **not** replace the live shared catalog, activate any degree, change requirement arithmetic, or certify enrollment. The current output is a candidate membership/offerings snapshot for subsequent faculty-specific review.

## Scope and source hierarchy

- [Official program about page](https://humanities.tau.ac.il/shar_ruach/about): Engineering, Exact Sciences and Life Sciences students have a general 6 semester-hour requirement, with ordinary program courses described as 2 semester hours. That page links the current תשפ״ז handbook. All five current Engineering single-major handbooks contain the Shaar Ruach 6-hour requirement, without a separate listed Engineering course pool: ME 8715, EE 7622, IE 8913, Biomedical 7623, Materials 7843. Their section descriptions refer to the common program (some links are stale: ME refers to 2023/24 website, BME links TCID7739 with shana=2023, Materials mentions תשפ״ו); the current actual sources must set the year. ME/IE/BME explicitly exempt music-tech students, requiring separate variants.
- [Current handbook TCID 7739](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=7739), public official GraphQL endpoint `https://tochniot.tau.ac.il/graphql`, `ydtochnit` and `ydmaarechet`, filter tcid=7739, shana=2026, safa=1. Both identify tclongkey 060901010000 and the current year. Handbook says other 2-credit Humanities courses require coordination with the Shaar Ruach secretariat and meeting prerequisites. Membership in a general Humanities course is therefore not automatic eligible membership.
- [Current A listings](https://humanities.tau.ac.il/shar_ruach/courses), [current B listings](https://humanities.tau.ac.il/shar_ruach/courses_2), all five tabs each, including `?tab=4`. Both language tabs explicitly exclude Engineering students; neither contains individually coded rows. The existing four-tab-per-semester scraper did not omit an automatically eligible tab for Engineering.
- Current IMS schedule lookups used as spot checks of exact course/year/group; see fixture. The public website and handbook serve different evidence roles, and neither proves individual student eligibility.

## Reconciliation

| Source | Normalized course IDs |
| --- | ---: |
| Current 7739 official handbook | 86 (88 listings) |
| Current 7739 official timetable | 86 (88 rows; same exact base IDs) |
| Current program portal A/B all tabs | 83 (all within handbook) |
| Existing shared catalog at a4ff3790 | 88 |
| Existing intersect current handbook | 41 |
| Existing-only / handbook-only | 47 / 45 |
| Existing-only / portal-only | 47 / 42 |

The missing three portal entries are nevertheless scheduled by 7739: 0631-2015 (A, Arabic speakers only), 0662-2648 (B), 0697-1002 (B). Hold them for reconciliation rather than inferring absence or permission. Existing-only 0608-1010 is individually offered in IMS B but not in 7739: offering is not membership. Old-only 0609-1018, 0612-6041 and 0671-2215 returned explicit no matching current data. This does not establish permanent deletion from other years.

Specific issues to preserve:

- 0609-1007 / 0609-1017 appear in two groups (A group 01, B group 02). Normalize the base but retain each group and term.
- 0609-1006 portal shows A and B while current 7739 and independent IMS list only A group 01; do not advertise B as established.
- 0608-2105 and 0669-6175 have 4 hours/4 credits in the handbook and B groups. Engineering recognition of those hours cannot be assumed from the general 2-hour rule; keep source value and flag review.
- 0631-4188 is also for Arabic speakers. 0609-1013 requires an in-person attendance event. 0618-1030 has a corequisite flag; 0671-2063, 0671-2126, 0671-2537 have prerequisite flags. Check actual details before proposing placement.
- Fixture records 12 course-level review flags and 74 without such flags; **none is an individual enrollment guarantee or evidence of satisfaction of prerequisite/personal eligibility**.

## Suggested next stage

Use this year-specific candidate source as membership evidence (not the prior unversioned 88-course list), with bulletin credits, portal presentation and timetable groups represented separately. Academic recognition for 4-hour courses, 3 off-portal entries, semester disagreement, prerequisite/conditions and approved outside-pool exceptions remain explicit. Build an effective degree-specific repository and QA it offline using all five single-major specs, preserve existing saved placements (including older years), and obtain separate review/deploy approval rather than replacing the shared live pool. New BME/Materials may safely refer to this as verified current common membership and offerings evidence, but cannot claim complete eligibility, full 6-hour planning, or readiness until their own course rules/data/catalog integration and the flagged rows are handled.

Evidence fixture: `tests/fixtures/tau_shaar_ruach_2026_reconciliation.json`; offline validator tests fail closed on year/group mismatch, duplicate IDs, portal-only IDs, language tab entries, or disappearing discrepancy flags. No app runtime changes.
