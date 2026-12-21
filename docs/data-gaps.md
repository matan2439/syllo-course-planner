# Data gaps pinned by the live-program gates

The exact-set pins in `tests/test_live_program_data_gates.py` are the machine-checked
version of this list: a gap closing (or a new one appearing) fails CI until the pin is
shrunk (or the regression is fixed). This file records, per gap, what is missing and
which official source closes it. Nothing here is filled by guessing — a field is only
written when evidence already in the repo, or an official TAU source, states it.

Last reviewed: 2026-12-21, against `main` at `f3cf434`.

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
