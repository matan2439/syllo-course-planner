# Data gaps pinned by the live-program gates

The exact-set pins in `tests/test_live_program_data_gates.py` (live programs) and
`tests/test_ee_live_gate_readiness.py` (EE 2027, still draft) are the machine-checked
version of this list: a gap closing (or a new one appearing) fails CI until the pin is
shrunk (or the regression is fixed). This file records, per gap, what is missing and
which official source closes it. Nothing here is filled by guessing — a field is only
written when evidence already in the repo, or an official TAU source, states it.

Last reviewed: 2026-12-24, against `main` at `fa74be6` (EE section; ME sections
reviewed 2026-12-21 against `f3cf434`).

## Closed 2026-12-21 (evidence already in the repo)

Two Years 1–2 mandatory courses had assessment evidence in the repo all along: the
same course records in `data/boards/electrical_engineering_2027.json` (repository
pool) carry `syllabus_assessment_he` sourced from the official TAU 2026 syllabus
pages, and `data/official/tau_course_facts_2026.json` confirms the same
`ims.syllabus_url` for both. Copied onto the Mechanical Years 1–2 board
(`syllabus_assessment_he`, `syllabus_source_url`, `syllabus_url`, `syllabus_links`),
with a curation-overlay entry per field so an offline rebuild keeps them:

| Course | Name | Official syllabus source |
|---|---|---|
| 0509-1815 | כימיה בסיסית להנדסה | https://ims.tau.ac.il/Tal/Syllabus/Syllabus_L.aspx?course=0509181501&year=2026 |
| 0581-1111 | מבוא למדע והנדסה של חומרים | https://ims.tau.ac.il/Tal/Syllabus/Syllabus_L.aspx?course=0581111101&year=2026 |

Assessment text for both, verbatim from the EE records: "בחינה סופית ייתכנו מטלות
נוספות רשימת המטלות המלאה תופיע בסילבוס המפורט של הקורס." (final exam; further
assignments may apply, per the detailed syllabus).

## Open: 21 Years 1–2 mandatory courses without assessment information

Pin: `KNOWN_MANDATORY_WITHOUT_ASSESSMENT` (23 → 21 on 2026-12-21).

Searched 2026-12-21 with no assessment evidence found for any of the 21:
`data/official/` (facts snapshot has names/hours/offerings and a syllabus URL, no
assessment text), `data/evidence_fixtures/`, `data/enriched_profiles/` (ME profiles
carry no `syllabus_assessment_he`), `data/parsed_json/`, `data/prerequisites/`,
`data/degrees/tau/mechanical_engineering/2027/curation.json`, and every committed
board (only the two courses above appear, in the EE repository pool).

What closes each: the course's official TAU syllabus page for the catalog year
(`https://ims.tau.ac.il/Tal/Syllabus/Syllabus_L.aspx?course=<8-digit code>01&year=2026`,
the URL pattern `data/official/tau_course_facts_2026.json` already records per course
as `ims.syllabus_url`), fetched and summarised by the existing syllabus pipeline
(`app/parsing/syllabus_summary.py`), or an enrichment run that writes
`syllabus_assessment_he` + `syllabus_source_url` onto the Years 1–2 board (plus
curation entries, as above). Until then the assessment filter simply has no datum
for these courses; do not infer one from the course name or type (a lab is not
automatically "lab report", a lecture is not automatically "final exam").

| Course | Name |
|---|---|
| 0509-1624 | אלגברה ליניארית להנדסה מכנית |
| 0509-1645 | משוואות דיפרנציאליות רגילות להנדסה מכנית |
| 0509-1646 | חשבון דיפרנציאלי ואינטגרלי 1ב' להנדסה מכנית ומדע והנדסה של חומרים |
| 0509-1647 | חשבון דיפרנציאלי ואינטגרלי 2ב' למכנית |
| 0509-1829 | פיזיקה (2) |
| 0509-1834 | מעבדה בפיזיקה |
| 0509-2805 | מבוא להסתברות וסטטיסטיקה להנדסה מכנית וחומרים |
| 0509-2843 | אנליזה הרמונית |
| 0509-2844 | פונקציות מרוכבות |
| 0509-2846 | משוואות דיפרנציאליות חלקיות |
| 0512-1205 | מבוא למעגלים מערכות ואותות חשמליים |
| 0542-1510 | גרפיקה הנדסית |
| 0542-1800 | מבוא להנדסה מכנית |
| 0542-1810 | מכניקה של חלקיקים |
| 0542-1820 | סטטיקה של גוף קשיח |
| 0542-1821 | תכנות בסיסי להנדסה מכנית |
| 0542-2110 | דינמיקה של גוף קשיח |
| 0542-2200 | מכניקת המוצקים (1) |
| 0542-2600 | תרמודינמיקה (1) |
| 0542-3804 | אנליזה נומרית להנדסה מכנית |
| 0581-1132 | מבוא למדע והנדסה של חומרים - מעבדה |

## Not a gap: 3 retired prerequisite numbers without an equivalence

Pin: `KNOWN_RETIRED_EXTERNAL_PREREQS` also lists 0509-1846, 0512-2507 and 0671-1035,
which have no entry in `data/prerequisites/equivalences.json`. Verified 2026-12-21
against `data/prerequisites/tau.json` and `docs/data-audit/catalog-audit.md` §4:
none of the three needs one, because every requirement listing the retired number
also lists a current alternative in the same `any` group, so the prerequisite is
satisfiable exactly as the registrar states it:

| Retired | Required by (in our programs) | Current alternative in the same `any` group |
|---|---|---|
| 0509-1846 חשבון דיפרנציאלי ואינטגרלי 1ב | 0509-1645, 0509-1647 (ME); 0509-1745, 0509-1747 (EE) | 0509-1646 (ME) / 0509-1746 (EE) |
| 0512-2507 מבוא לפיזיקה של מוליכים למחצה | 0512-4702 | 0512-2830 |
| 0671-1035 מבוא לארכיאולוגיה של תקופות הברונזה והברזל בדרום הלבנט | 0671-1238 | 0671-1045 |

Adding equivalences for these would be redundant with the registrar's own
alternative lists; the pin stays so a *new* retired reference is a visible finding.

## Open: ME 2025 and biomedical-track 2025 are live without committed data

Pin: `KNOWN_NO_COMMITTED_DATA` = {`mechanical_engineering_2025`,
`mechanical_engineering_biomedical_track_2025`}.

Both are `status: "live"` in `data/config/programs.json`, but neither has a committed
spec (`data/degrees/tau/<base>/2025/spec.json` does not exist) or boards
(`data/boards/mechanical_engineering_2025.json`,
`data/boards/mechanical_engineering_biomedical_track_2025.json` do not exist); their
boards exist only as `board_json` in the database, and the committed 2025 files under
`data/programs/` are skeletal. CI therefore cannot gate their data quality at all.

What closes it: committing spec + boards for each program the way ME 2027 has them
(`scripts/degree.py` init/evidence/build from the official TAU program page for the
2025 catalog year, `sourceYear` 2024 — note the registry already flags their
`sourceIds.tcid` as copied from 2027 and unverified), then removing both from the
pin so the gates run on them. The alternative is a product decision to take them
off `live` until that data exists. Either way it is an owner decision, not a data
edit: no board content may be reconstructed from the database by hand.

## EE 2027 live since 2026-12-28 — remaining pinned gaps

EE went live 2026-12-28 through `degree.py publish --waive-unenforced-rules`
(owner decision recorded in `data/degrees/tau/electrical_engineering/2027/RELEASE.md`):
every live check passed except `rules_enforced`, whose 8 unenforced rules were
waived exactly as live ME leaves its faculty-regulation rules unenforced. The
semester board is now committed. Pins moved from the deleted
`tests/test_ee_live_gate_readiness.py` into `tests/test_live_program_data_gates.py`
(keyed by program id, like ME). What already passes: quota agreement (179),
Years 1-2 subtotal (92), spec/board category agreement, category fillability,
the track group minimum (12 of 82 offered pool courses), prerequisite coverage
(215/215, no dangling or self references), offered/not-offered semester
consistency, and spec-mandatory vs placed (29 courses). Category duplicates
(25 courses in several tracks) are exactly the spec's `allowed_double_counted`
list, so they are the documented multi-track encoding, not a gap. The remaining
gaps, each pinned as an exact set:

1. **22 of 29 mandatory courses without assessment information**
   (`KNOWN_MANDATORY_WITHOUT_ASSESSMENT`). All 21 Years 1-2 mandatory courses
   (same builder root cause as the 21 ME courses above) plus 0512-3513
   (מעגלים אלקטרוניים אנלוגיים) and 0512-3561. Seven main-board mandatory
   courses carry `syllabus_assessment_he`. What closes each: the course's
   official TAU syllabus page through the existing syllabus pipeline, as for
   the ME list above. Do not infer an assessment from the course name or type.
2. **12 retired external prerequisite numbers**
   (`KNOWN_RETIRED_EXTERNAL_PREREQS`). Four have an approved equivalence
   (0509-1824, 0509-1843, 0509-1845, 0512-3632); six need none because every
   requirement listing them also lists a current alternative in the same "any"
   group (0509-1846, 0512-2507, 0512-2509, 0512-2526, 0512-2531, 0671-1035).
   Two are genuinely unresolved, already recorded under `unresolved` in
   `data/prerequisites/equivalences.json`: 0512-4262 (sole prerequisite of
   0512-4263 עיבוד וניתוח וידיאו; listed in the 2025/26 catalog, not offered
   this year, no current course found) and 0555-2250 (in the "all" group of
   0555-3240 התפשטות גלים ברקמות ביולוגיות; only a similar-name lead,
   0555-2106, with no official statement). What closes those two: an official
   TAU statement of equivalence or a registrar update; until then those two
   electives cannot be shown prerequisite-satisfiable from current catalog
   data.

Not a gap: 0512-4001 (פרוייקט שלב א') has 0 weekly hours / 0 credits in the
official facts snapshot (`data/official/tau_course_facts_2026.json`, program
7622), pinned as `KNOWN_ZERO_HOUR_MANDATORY` like ME's 0542-1800.

## 2026-12-28: verified, group-scoped early assessment slice (ME + EE)

The public official IMS syllabus pages were read again on 28 Dec 2026 and
matched on course number, group 01, academic year 2026/27 and the committed
early-board semester. Only assignment types explicitly listed by the source
are carried. Neither grading weights nor other groups/terms are verified.

| Program | Scope | Listed assignment types |
| --- | --- | --- |
| ME | 0542-1510-01 A | Final exam |
| ME | 0542-1810-01 B | Final exam |
| ME | 0542-1820-01 B | Final exam |
| EE | 0509-1118-01 A | Final exam + quiz |
| EE | 0509-1724-01 A | Final exam + quiz |
| EE | 0509-2801-01 A | Final exam |
| EE | 0509-2843-01 A | Final exam |
| EE | 0509-1820-01 A | Final exam |

Each official source URL is stored in its board row and matching guarded
curation entry. The source text states additional assignments may apply.
18 ME and 17 EE mandatory records still lack verified assessment evidence.
The old EE curation (198 fields, 18 course IDs) is preserved byte-for-byte
in `data/degrees/tau/electrical_engineering/2027/curation_pending_scope_review.json`
for review. It had not reached the actual committed early board. The current
EE builder failed on 0509-1820 because the fact it asserted was missing had
already converged; the replacement active curation deliberately carries only
the five verified EE rows' scoped facts, with 0509-1820 scoped against its
actual built value. 0512-3561-01's current page is semester A, but the board
places it in B; its assessment remains unknown. Archive entries may be
restored only after their exact source and term are verified, not by copying
all previous summary fields.

An isolated seeded offline EE rebuild reproduces the amended early board
byte-for-byte. The main and parsed EE boards have only a pre-existing board
hash difference in this rehearsal and are not replaced. An isolated ME
early-window pipeline reproduces the three scoped records but has unrelated
legacy drift (45 structural paths with the gitignored local inputs absent);
the complete ME offline baseline build also fails on an unrelated stale
prerequisites_url curation for 0512-1204. Neither rebuilt ME nor rebuilt
late EE artifacts replace the committed boards. The committed patch changes
only the five assessment/source fields on eight placed rows and their board
hashes. It does not change official hours, eligibility, requirements, course
placement, grade weights, general requirements or release flags.

## 2026-12-28: second bounded scoped assessment batch

A single read of each of 12 distinct current official group-01 IMS pages
verified the following 10 board placements, from nine distinct syllabi.
The assessment is the public assignment list, not a complete grade formula.

| Program | Course group 01; 2026/27 semester | Listed assignment types |
| --- | --- | --- |
| ME | 0509-1624 A | Final exam + quiz |
| ME | 0509-1646 A | Final exam + quiz |
| ME | 0542-1821 A | Final exam |
| ME | 0509-1645 B | Final exam + quiz |
| ME | 0509-1647 B | Final exam + quiz |
| ME, EE | 0509-2844 A | Final exam |
| EE | 0509-1117 A | Final exam |
| EE | 0509-1746 A | Final exam + quiz |
| EE | 0509-1745 B | Final exam + quiz |

12 ME and 13 EE mandatory records remain unknown. 0509-1747-01 and
0509-1829-01 public pages specify semester A, not the EE board's B, so
EE retains unknown assessment. 0509-2846-01 had no public course/term/
assignment data; no alternatives or earlier years were inferred. The ME
0509-1829 A page did match the placement, but is left for a later batch
to honor the 10-row cap. The archived legacy EE curation is unchanged;
only verified board fields and guarded active entries are added.

## 2026-12-28: consolidated remaining ME/EE assessment audit

The final bounded pass used 18 public group-01 syllabus pages, 10 current
official course listings, and 11 explicitly linked alternative group
syllabi. A listing alone is not assessment evidence. Alternate sources
below matched the listed group, course number, 2026/27 and board semester
in the public syllabus itself; no other group's assessment is inferred.
Only public assignment labels are carried, not grading formulas.

| Program | Course and exact group / semester | Listed assignment |
| --- | --- | --- |
| ME | 0509-1829-01 A | Final exam |
| ME | 0509-2805-01 A | Final exam |
| ME | 0509-2843-12 B | Final exam |
| ME | 0512-1205-01 B | Final exam |
| ME | 0542-2110-01 A | Final exam |
| ME | 0542-2200-01 A | Final exam |
| ME | 0542-2600-02 B | Final exam |
| ME | 0542-3804-01 B | Final exam |
| ME | 0581-1132-01 B | Lab report |
| EE | 0509-1747-04 B | Final exam + quiz |
| EE | 0509-1829-10 B | Final exam |
| EE | 0512-2510-01 B | Final exam |
| EE | 0512-2532-01 B | Final exam |
| EE | 0512-2830-01 A | Final exam |
| EE | 0512-2832-01 A | Final exam |
| EE | 0512-3561-06 B | Final exam |

Three ME and six EE mandatory records remain unknown, requiring published
current-term assessment evidence, never old-semester inference:

| Program | Course | Observed blocker |
| --- | --- | --- |
| ME, EE | 0509-1834 | Group 01 and listed alternate lab groups 02 A / 07 B had no public course/term/assignment data. |
| ME, EE | 0509-2846 | Group 01 and linked group 04 B had no public course/term/assignment data. |
| ME | 0542-1800 | Public group 01 had no specific assignment list. Zero official hours is independently documented, not an assessment inference. |
| EE | 0512-2508 | Group 01 A does not match B placement; linked group 03 B had no public course/term/assignment data. |
| EE | 0512-2525 | Group 01 A does not match B placement; linked group 04 B had no public course/term/assignment data. |
| EE | 0512-2835 | Group 01 and linked group 04 B had no public course/term/assignment data. |
| EE | 0512-3513 | Group 01 had no public course/term/assignment data; the bounded pass stopped without inferring an alternative. |

Earlier group-01 semester-A mismatches were resolved only with independently
verified exact semester-B alternative lecture groups, not by transferring
group-01 values. The archived EE curation is unchanged. Board placements,
requirements, hours, filters and release flags are unchanged.

## Repository assessment sweep 2026-12-29 (launch gate item 1)

All 74 unique repository courses without `syllabus_assessment_he` across the
ME (39), EE (57) and CS (13) boards were checked against official IMS sources
for 2026: course-search page for the running groups, then every group's
syllabus page through the existing parser. Closed 2, both CS, from a published
non-01 group (group 01 unpublished): 0366-2123 (group 04) and 0366-2132
(group 03), verbatim "Final Exam Students may be required to submit additional
assignments Full requirements as stated in full syllabus" — CS is now 132/143.
The remaining 72 are pinned exact-set with reasons in
`tests/test_repository_assessment_gaps.py`: 38 not offered in 2026 (IMS:
"אין נתונים מתאימים", including the 33 shared שער רוח courses and 0542-4275,
which the facts snapshot still lists as offered) and 34 offered but with
"טרם פורסם הסילבוס" on every group's page. Nothing was inferred or taken from
a previous year; re-check the unpublished set in a few weeks, not daily.
