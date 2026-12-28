# TAU Materials Science and Engineering, 2026/27 — source review only

Single-major undergraduate degree, not the chemistry double degree. Current
official handbook: [TCID 7843](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=7843)
and [timetable](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=schedule&tcid=7843),
fetched 2026-12-28 via the university's GraphQL service. Evidence includes
IMS current-year search records and faculty Terms_BA regulations. The older
faculty directory link is not used as a current-year program source.

The existing generic degree-init pipeline captured 618 evidence IDs; all are
accounted for in the spec, including source conflicts and unresolved rules.
The spec maps 40 fixed compulsory courses, 21 professional electives (11
departmental), two alternative advanced labs (choose exactly one), and
research-before-project within the professional pool. Program requirement is
178–179 weekly hours (versus a separate weighted-credit figure). Neither
unknown sources nor old cancellation records are treated as active offerings.

`draft_facts.json` is an isolated standard-format snapshot: 63 course IDs, 57
offered / 6 not offered, only TCID 7843 program views. It is NOT loaded by the
production registry or shared official facts path. It was generated using
the generic current-year refresh into a temporary output directory. The
generic offline build generated both year windows and the engineering-only
board from that output directory; no generated board is committed.

Actual offline checks on isolated facts/boards:
- PASS: coverage, courses_known, double_counting, degree_length, totals,
  board_carries_requirements, plannable.
- FAIL: mandatory_offered (new mandatory 0581-4122 and 0581-4123 absent from
  both current program timetable and current IMS; do not substitute the
  cancelled 0581-4117/4118), rules_enforced (13 after lab-window follow-up), known_gaps (6).
- SKIPPED: live freshness, end-to-end production parity.
- 0581-4231 and 0581-4321 are explicitly not taught in current year and
  returned not_offered. Both advanced lab alternatives have actual semester
  A offerings. The generic board now projects each singular rule to fourth-year A only;
  the deterministic planner evaluator separately rejects any other term.
- Humanities requires three two-hour courses, but current TCID 7739's
  handbook pool differs from the committed pool. Keep the pool unpopulated
  pending scope-correct reconciliation; no shared catalog edits.
- Corrosion replacement is not identified. The source says the unavailable
  compulsory course is replaced by further elective hours; elective cap
  treatment and weighted/weekly accounting still need clarification.

Regression suite (registry, degree schema and checks, onboarding, live
data gates and Materials draft): 168 passed initially. The lab-window follow-up
passed 71 focused Python checks and 108 TypeScript tests, including actual
planner candidate validation (either alone accepted in 4A, neither/both/wrong
term rejected in the lab-only slice). The current energy replacement is
0351-3311, 4 weekly hours and offered in year 3 A; the old cancelled ID is not
imported as placeable. Historical replacement credit is still unresolved. No paid inference, hosted DB,
production deployment or migration. This draft must not appear as a live
planner before the rule/source blockers are resolved and a full source /
UI / weekly schedule / exam / bidding / AI parity check passes.

## Current graduation-project release guard

The current edition's official 7843 program explicitly lists 0581-4122
(year 4 A) and 0581-4123 (year 4 B), each five weekly hours and five weighted
credits. The older six-hour 0581-4117 and 0581-4118 are **cancelled in this
program**, while their current-year global IMS records actually report
offerings in A and B respectively. A global offering is not program
eligibility. Neither new mandatory project has a verified current program
timetable/IMS offering.

The actual `degree.py check`/publish check runner now invokes the
`materials_current_projects` gate for exactly this catalog. It keeps both
new requirements visible, rejects old IDs in the spec or any built board,
checks the distinct five-hour scoped facts and exact listing evidence, and
requires consistent positive program timetable and current IMS data for
both terms. Obtain confirmation from the faculty of the current assigned
project offering or an officially documented alternative before modifying
the spec. Do not assume a historical equivalent or issue graduation credit.

To reproduce without touching the shared facts or committed boards:

```sh
review_dir="$(mktemp -d)"
mkdir -p "$review_dir/official"
cp data/degrees/tau/materials_engineering/2027/draft_facts.json \
  "$review_dir/official/tau_course_facts_2026.json"
python scripts/degree.py build --program materials_engineering_2027 --offline --out-dir "$review_dir"
python scripts/degree.py check --program materials_engineering_2027 --offline --out-dir "$review_dir"
```

The isolated check reads only the explicit facts and generated boards,
compares committed evidence, and writes its report under
`$review_dir/reports`. Missing isolated facts are a hard error, never a
fallback to facts for another program. Isolated checks are restricted to
offline nonpublic drafts; freshness remains skipped. The two new projects
remain unavailable, so the new gate **fails** rather than certifying
graduation. This does not resolve the separate credit/hour, advanced-lab,
research prerequisite, admission, humanities or other known gaps.

## Explicit local two-window preview harness

The isolated builder now emits a descriptive range review (178–179 semester
hours, not a single exact total/cap), 161 semester hours and 156.5 weighted
credits as reported for mandatory requirements, and separately the 40 fixed
current listings (155 semester hours / 151.5 weighted credits). Lab choice,
corrosion replacement, the source accounting conflict and weighted whole-degree
quota remain unresolved. The exact offline totals gate now fails closed.

`tests/fixtures/materials_local_preview.json` is a compact projection of the
actual two-window isolated build; it is a test fixture, not a published board.
`MaterialsLocalPreview.tsx` is an explicit local-review-only component with no
route, network, default loader or apply action. It accepts scoped generated
early/late windows only, uses the real canonical board/repository/requirements
readers and ProgressBadge, and distinguishes each fixed project requirement
from a confirmed offering. Both new projects remain visible but unavailable
(5 semester hours / 5 weighted credits each); canceled IDs are rejected.
The two lab choices appear only in late window with verified year-4-A
availability and a 1-of-2 choice. All 40 mandatory rows remain present.
The ordinary planner report remains needs_review/invalid even at high prior
hours. Tests regenerate the fixture's source projection in a disposable
directory and render the local preview in the existing React test harness.
No publication, no live loader fallback, no hosted data or inference.

Run `npm test -- --runInBand --testPathPattern=tests/api/materials_local_preview.test.ts`,
`cd web && npm test -- --runInBand features/planner/components/MaterialsLocalPreview.test.tsx`
or the Python `tests/test_materials_local_preview.py` build proof. Future real
preview navigation requires explicit product review; this component is not
reachable from production. The source approval and all other launch blockers
above remain unresolved.
