# TAU Biomedical Engineering 2026/27 draft: second source pass

No activation, no production data, no live model calls. The exact single-major
program is TCID 7623. Official sources are the [current program](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=7623),
[program data](https://tochniot.tau.ac.il/graphql), current timetable, IMS current
group listings and syllabus pages pinned in `evidence.json`, and
[linked engineering regulations](https://engineering.tau.ac.il/sites/engineering.tau.ac.il/files/media_server/Engineering/yedion/Terms_BA.pdf).
All course/section facts are scoped to 2026, not silently replaced by 2025.

## Results

- 754 evidence records: 356 initial program/timetable, 364 extracted policy
  units from 13 faculty regulation pages (0 unread), 23 current IMS group
  listings, 11 exact-group public syllabus pages. Of those pages seven were
  published and four explicitly unpublished. Missing prerequisites/assessment
  weights remain null, not interpreted as zero.
- 8 new typed rules have known limitations, deliberately marked unenforced.
  The exact track requirement is 2 selected tracks each with 4 courses
  (all 3 respective core courses included), plus 2 more electives. The
  biomechanics track has a 17.5-hour condition. None of this is reduced
  to a generic distinct-category count that can wrongly pass.
- 36 mandatory course IDs, totaling 144 semester hours, have only 137.5
  weighted credits. The official program says 190 semester hours and
  approximately 184–190 weighted credits, which are not interchangeable.
  The 0555-4450 row has 4 hours and no weighted credit; do not fill it.
- The current public 0555-2407-01 (A) and 0555-3170-01 (B) prerequisite
  texts contain 0509-1845 and 0555-2250, respectively. Both IDs are not
  in this ordinary degree plan; equivalence requires official proof.
  0555-3190-01 (A) names 0555-2106; 0555-3190-03 (B) has no published
  syllabus. Do not copy the A result to B.
- The linked faculty regulations include some historical-year policy
  material. Full rule-by-rule applicability review remains open; no
  annual historical threshold was applied to current students.

## Actual isolated generic build (offline)

Downloaded official current program/timetable caches and nine bounded IMS
course search pages, ran `refresh_course_data.refresh` into an isolated
facts file, then the actual `scripts/degree.py build --program
biomedical_engineering_2027 --offline --out-dir <isolated-dir>`.
The actual generic build successfully placed 25 early + 11 main mandatory
courses, with all mandatory courses offered. Main repository 47 electives,
early repository 0: this is a blocker, since creative engineering lab is
officially eligible in early years. All-window nanosatellite restriction is
also not implemented: source allows term 8 only; initial main board offered
both semester B columns. Do not treat successful JSON output as usable planning.

The real generic `courses_known` and `totals` checks fail because of missing
weighted credits for 0555-4450; `check_mandatory_offered` passes. The generic
double-counting check rejects overlapping elective membership. The generic
rules gate correctly rejects the eight unenforced rules. Current humanities
pool still requires separately verified scope.

Repeated isolated builds with identical offline inputs produced byte-identical
main, early and legacy boards (SHA-256 f52d18fc2b82413471cee16ae9cb391475c88af62650433e49ae77bfb089393f,
16658668e06e37c357e0487b329b9bf2c517ca46dab49104f26aceed6f8fe78b,
5a571a2232225c156809f0ba35112f9ba44f4a4db529870f3bc0ac783cb73053).
Generated boards intentionally not committed because known release gates remain
red. Generic onboarding 6/10; previous 7/10 counted a zero-rule draft as done,
while this pass explicitly encodes missing enforcement. 45 focused pytest tests
passed (including four program-specific source and readiness tests).

## Early elective and overlapping membership contract

The current handbook lists 0555-2910 in years 1 and 2 as well as the late
elective pool. Both current semester A group 01 and semester B group 02
syllabi list 0509-1820 (Python); the program places Python in year 1 semester
A and accepts another basic programming course conditional on verification.
Do not assume an incoming student has already satisfied the prerequisite,
especially for study semester 1.

The real official-year extraction identifies precisely one course in the 47
elective pool as early-eligible (0555-2910) and all four category views drop
out in the real window filter. A hypothetical standalone category containing
that lab survives the filter but the real double-counting gate rejects it.
Removing the lab from the main pool would instead remove its legitimate
late-year placement and shared quota accounting. A correct implementation
needs a non-counting placement view of a canonical degree course, persisted
cross-window identity/history, one quota count, and program-specific
prerequisite proof. No duplicate-counting waiver or enabling flag was added.

A second source-bound counterexample consists of ten common course members of
all three tracks, none of them designated core. An ordinary minimum count
and distinct-category matching would accept that set, although not one
required core course is met. The exact compound rule cannot be replaced by
those two generic conditions. Both new regressions passed, bringing focused
tests to 47. All runtime enforcement stays blocked.
