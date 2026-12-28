# Adding a degree generically — program spec, onboarding, live gate

Goal (Matan, 2026-12-25): adding a degree with its own legality should be
filling in data against the existing planning structure, not writing
program-specific code. This is the contract; `docs/generalized-rules-engine.md`
maps the rule layer in detail.

## The generic model (already in the repo)

| Concern | Data home | Generic consumer |
| --- | --- | --- |
| Identity, status, family, source ids | `data/config/programs.json` | `shared/programs.ts` + `app/degrees/registry.py` (same validation both sides) |
| Quota, degree length, catalog-year policy | spec `total_required_credits`, `degree_years`, `catalog_year_policy` | board windows (early years 1–2, main 3..N), planner hours target |
| Mandatory courses + semester board | spec `mandatory_courses[]` (year, semester, placement) | early/main boards, planner fixed set |
| Categories, min/max courses/credits, groups | spec `categories[]` (`min_courses`, `min_credits`, `max_courses`, `max_credits`, `group`), `group_minimums` (+ `group_legacy_keys` only for a migrated program keeping its legacy key names, e.g. ME `core`) | planner category goals (incl. cap-only categories), requirement recompute, UI sidebar (`ui.sidebar_order`) |
| שאר רוח / general requirement | spec `general_requirement` (+ per-program verified catalog) | general-requirement pool, placeholders until verified |
| Double counting | spec `double_counting`, `allowed_double_counted` | consistency check |
| Course rules (overlap, windows, distinct tracks, …) | spec `course_rules[]`: 14 kinds, `params`, `source_ids`, `enforced_by` | `shared/planner/degree-rules.ts` evaluator (10 kinds today), planner severity from schema |
| Prerequisites, equivalences, substitutes | course facts + `equivalent_to` / `prerequisite_substitute` / `prerequisite_policy` rules | prerequisite enforcement (facts-driven); `equivalent_to` evaluator fails selecting two equivalents together; substitute/policy rules explain themselves in `needs_review` until a prerequisite-graph/recognition/status model exists |
| Assessment / grade history | course facts (syllabus summaries, averages) | course details; missing = stated "לא ידוע", never invented |
| Evidence + coverage | `evidence.json`, spec `coverage`, `known_gaps`, `source_conflicts` | `degree.py check` coverage/freshness/consistency/plannability |
| Live gate | registry `status: draft → live` | `degree.py publish`: build live, other live degrees byte-unchanged, every check PASS live, RELEASE.md |

## Onboarding checklist (automatic)

```
python scripts/degree.py onboarding --program <id>
```

One checklist for every program, derived from registry + spec + file
existence only (`app/degrees/onboarding.py`, pinned by
`tests/test_program_onboarding.py` incl. a synthetic degree that exists
nowhere in code). It reports, per degree: registry, quota, mandatory,
categories, general requirement, rules (unenforced ids + kinds without an
evaluator), evidence/coverage, known gaps, boards, live gate.
Exit 0 only when everything including live is done; it never opens a program.

Today: ME live 9/10 (spec rules mostly not carried to its board — the known
asymmetry), EE live 9/10 and CS live 9/10 since 2026-12-28 (unenforced rules
waived by owner decision, RELEASE.md beside each spec; CS known gaps closed
into recorded rules), IE draft 7/10 (rules, gaps, live gate; boards, verified
שאר רוח pool and registrar prerequisites are in).

## Synthetic end-to-end proof (one degree, every layer)

`tests/fixtures/synthetic_program_e2e.json` is ONE synthetic degree that
exists nowhere in `data/config` or code — registry entry, spec (grouped
min/max categories incl. a cap-only one, a group minimum, an unverified
general requirement, `mutually_exclusive` + `distinct_categories` rules)
and its facts snapshot. It crosses, with no program-specific code:

- Python (`tests/test_synthetic_program_e2e.py`): registry validation,
  onboarding 9/10 (draft), coverage targets resolving to spec homes,
  `spec_to_program` emission (group minimum, caps, general requirement,
  rules via `ui.validate_course_rules`), every live-gate consistency check
  (courses known, double counting, degree length, mandatory offered,
  totals, rules enforced, known gaps, board carries requirements), and the
  real `degree.py build` — early (Years 1–2) and main (Years 3..N) boards
  audit clean and plannable, the unverified general pool ships empty with
  its category/minimum intact, the early window keeps only placement rules.
  The built main board is pinned to
  `tests/fixtures/synthetic_program_board.json`.
- TypeScript (`tests/api/synthetic_program_e2e.test.ts`) on that exact
  board: `parseRegistry`, window-board id round-trip, general-requirement
  placeholders carrying the unverified minimum (named from the program's
  own category), `buildConstraintModel` deriving quota/mandatory/grouped
  min/max/cap-only/group-minimum categories and both rules from board
  metadata, completeness + goal ranking, plan validation (exclusion =
  error, distinct-categories = warning in a draft, error at the final
  candidate gate), cap overflow, and the rule evaluator.

Not crossed by the synthetic proof (still manual / separately tested):
the publish flip itself (`degree.py publish`, tested in
`tests/test_degree_publish.py`), evidence-file reading and the full
`degree.py check` CLI, facts refresh / institution adapters, a *verified*
general-requirement catalog (the pool loads the program's own
`general_requirement.catalog_file` when declared -- CS שאר רוח since
2026-12-28 -- else the engineering catalog file, always filtered to the
program's `course_ids`), interest/capability
profiles (the synthetic entry declares none), and `ui.sidebar_order`
consumption (carried in spec data; board category order is spec order).

## Adding a new degree, step by step

1. `degree.py init` — draft registry entry + empty spec from the official index.
2. Fill `spec.json` from official sources only: quota, mandatory, categories
   (min/max via min_courses/min_credits/max_courses/max_credits), general requirement, rules
   with `source_ids`. Record unread sources as `known_gaps`, disagreements as
   `source_conflicts` — never resolve silently, never invent a number.
3. `degree.py evidence` + `todo` until coverage is complete.
4. `degree.py refresh --apply` — official facts (credits, offering, prerequisites).
5. `degree.py onboarding` — work the checklist down; `degree.py check --offline`
   for the full gate report.
6. `degree.py publish` — the only path to live.

## What is still manual per degree (honest list)

- Reading the official תקנון/ידיעון and mapping it to spec fields (the legal
  judgment). Evidence/coverage tooling proves nothing was skipped, it does
  not do the mapping.
- A rule kind with no pass/fail evaluator (4 of 13 today: language,
  prerequisite substitute/policy, general-requirement
  exemption) needs one generic evaluator branch + schema params, once, then
  every degree reuses it. Until then the rule is recorded
  `enforced_by: none` and blocks publish — by design. `annual`,
  `study_duration` and `load_limit` got their branches (extraction #3),
  and `cohort_restriction` got its branch too: annual span, hard/nominal
  duration, course-count caps and an explicit cohort time window are
  checked; approval/baseline/level and
  personal-eligibility conditions stay `needs_review`, and no
  `enforced_by` value was flipped — that remains an owner decision.
  `equivalent_to` got its branch too: two equivalents selected together
  fail (double count), at most one passes, no credit inferred, and the
  recorded ME rule's `enforced_by: none` is unchanged.
  All four kinds without a pass/fail evaluator (`language_requirement`,
  `prerequisite_substitute`, `general_requirement_exemption`,
  `prerequisite_policy`) explain their recorded params in `needs_review`
  and name the missing evidence, but are deliberately not evaluated
  kinds: without their data models (language of instruction; prerequisite
  graph, recognition and category quotas; program/cluster membership and
  granted exemptions; attendance/exam-eligibility, student status and
  conditional approvals) they can never pass or fail, and no approval or
  exemption is invented.
- Institution adapters: TAU sources are wired; a new university needs its
  scraper/facts adapter (program index, course facts, syllabus), after which
  degrees there onboard the same way.
- Interest/capability profiles for the AI assistant: registry `capabilities`
  are the source (extraction #2, done — see below); what remains manual is
  choosing a new program's capability list from its spec and seeding its
  topic-profile catalog, without which its courses honestly resolve unmatched.
- שאר רוח catalog per faculty (verified course list as spec data:
  `general_requirement.catalog_file`, CS done 2026-12-28; placeholders
  until a faculty's catalog is verified).

## Next generic extractions, in order

1. `enforced_by: evaluator` semantics + ME rule carriage decision (owner call).

Done: category `max_courses`/`max_credits` are first-class spec fields, carried
to the board and enforced by planner validation. The `core` group special case
is gone from `spec.py` and the consistency check — every group rides
`group_minimums`/`elective_categories` generically, and a migrated program that
must keep legacy key names declares them as spec data (`group_legacy_keys`, ME
`core` → `core_courses_total_min`/`core_categories`), with `spec_to_program`
output pinned byte-identical for ME/EE/CS. Evaluator branches for
`annual`/`study_duration`/`load_limit`/`equivalent_to`/`cohort_restriction`
are in (10 of 14 kinds evaluated, the other 4 — `language_requirement`,
`prerequisite_substitute`, `general_requirement_exemption`,
`prerequisite_policy` — explanatory only;
see `docs/generalized-rules-engine.md`), with
approval/baseline/level/personal-eligibility conditions
still `needs_review` and no `enforced_by` value flipped.
Interest-profile resolution rides the registry (extraction #2): every program
declares `capabilities` (CS's 9 derived from its spec's mandatory courses and
categories; core/elective course names are not in the repo yet, so no
databases/networks/security-style area is claimed), every capability is a known
`AcademicFocusArea` (pinned by `tests/api/interest_resolver_registry.test.ts`),
`CAPABILITY_ONTOLOGY` is derived from `ACADEMIC_FOCUS_AREAS` instead of
re-listed, and topic-profile resolver selection is by registry `base` — a known
program without a seeded catalog (CS today) or an unknown id resolves empty
rather than falling back to the ME catalog; ME/EE selection is unchanged.

### Institution and picker configuration

The picker now reads active institutions from `data/config/institutions.json`.
An optional licensed logo path is data; without it, a neutral icon is shown.
Degree family defaults are scoped by institution, so two institutions may
declare the same family slug independently. The selected institution filters
the list; an invalid explicit institution does not silently show TAU.
A build/dev/test hook generates `web/lib/shipped-program-boards.json` from
registered board file names; it does not load or bundle board content. Run
`node web/scripts/generate-program-board-manifest.cjs` after building boards
and commit the small manifest alongside them. Status/preview gates still
govern visibility.

This is a picker/registry step, **not** a new institution's end-to-end release.
Keep new institutions and degrees unpublished while institution adapters,
course identities and foreign keys, source evidence, repository/session ID
boundaries, and planner round-trips are tested. In particular a prefixed
program ID is recognized by registry validation but not all runtime paths
or Windows filesystem paths yet; no foreign program was enabled by this change.


The `same_semester` rule adds structural validation for simultaneous courses;
personal cohort conditions still need evidence. IE is draft-only until those
and the other source/readiness gaps are resolved.
