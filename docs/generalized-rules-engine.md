# Generalized rules engine — mapping and first layer

Roadmap stage 2 (after launch gate, EE live + ME TAU; before CS, Technion,
BGU/Hebrew). Goal: a new program is added by writing its spec data, not by
adding program-specific code. This document maps how program rules are
represented today (main `c6a33e6`), what is already data-driven, what is still
hardcoded per program, and the smallest safe extraction. No program is opened
to live by this work; every program still passes its own live gate
(data completeness, quota consistency, planner tests) before opening.

## How rules are represented today

| Layer | Where | Shape |
| --- | --- | --- |
| Spec (source of truth) | `data/degrees/<inst>/<base>/<year>/spec.json`, schema `app/degrees/spec.py` | `DegreeSpec`: mandatory courses, categories (`min_courses`, `min_credits`, `group`), `group_minimums`, general requirement, `course_rules[]` (`rule_id`, `kind` of 13, `course_ids`, free-form `params`, `source_ids`, `enforced_by: board\|none`, `note`), known gaps, coverage |
| Spec → builder | `spec_to_program` in `app/degrees/spec.py` | Rebuilds the legacy enriched-program dict; `course_rules` are emitted **only if** `ui.validate_course_rules` is set |
| Boards | `data/boards/<program>.json`, `..._years_1_2_...json` | `metadata.degree_rules` (verbatim spec rules), `metadata.program_requirements_categories` (categories + group minimums), repository courses |
| Early window | `scripts/build_early_years_board.py` | Carries only `mutually_exclusive` / `year_restriction` / `offering_window` rules |
| Evaluator | `shared/planner/degree-rules.ts` | Pure, generic `evaluateDegreeRules(rules, context)` → pass / fail / needs_review per rule |
| Planner | `api/ai/planner_model.ts`, `planner_validate.ts`, `planner_goals.ts` | Categories + group minimums become `CategoryReq` goals; degree-rule severity comes from the schema (`degreeRulePlannerSeverity`: placement kinds fail as errors, `distinct_categories` fail = warning); goals are generic over the constraint model |
| Checks | `app/degrees/checks/consistency.py` | `check_rules_enforced` (any `enforced_by: none` fails), board-carries-requirements, totals, plannability |

## Already data-driven (no per-program code)

- **Evaluator**: 10 of 14 kinds are interpreted generically —
  `mutually_exclusive` (overlap pairs, incl. reported external counterparts),
  `equivalent_to` (same course under different numbers, e.g. ME
  0542-1510 ≡ 0509-1510: selecting two equivalents together fails as a
  double count, at most one passes; it grants no credit),
  `distinct_categories` (category minimum with distinct-track matching, e.g.
  EE core 4-from-4, lab route), `year_restriction`, `offering_window`
  (incl. `max_courses`), `annual` (the course occupies its whole consecutive
  `semesters` span; a partial span fails), `study_duration`
  (`max_semesters` is a hard cap that fails; nominal `semesters`/`years`
  exceeded is advisory `needs_review` because an approved extension may
  cover it), and `load_limit` (course-count caps over the listed courses,
  `scope: degree` or per semester; a minimum load fraction and a cap over
  an unidentified course set such as graduate level stay `needs_review` —
  no baseline, approval or level data is invented), and
  `cohort_restriction` (a selected cohort course placed outside an explicit
  `semesters`/`years` window fails; an unselected one passes; personal
  eligibility — cohort/program membership, average, recommended-plan
  completion, registration — stays `needs_review`). Unknown params block
  pass but never fail; unknown kinds are `needs_review`, never a
  fabricated pass. The other 4 kinds are deliberately not evaluated:
  `language_requirement`, `prerequisite_substitute`,
  `general_requirement_exemption` and `prerequisite_policy` each explain
  their recorded params in `needs_review` but can never pass or fail
  without their missing data models (language of instruction; prerequisite
  graph, substitute recognition and category-quota accounting; program/
  cluster membership and granted exemptions; attendance/exam-eligibility,
  student status and conditional approvals).
- **Category and group minimums**: spec categories + `group_minimums`
  (ME `core: 6`, EE `track: 12`) flow to board metadata and become planner
  goals and requirement results (`requirements_recompute.ts`,
  `program_requirements.py`) without program branches.
- **Planner goals**: hours target, mandatory set, category minima and load
  caps all come from the board/model; "185" survives only in comments.
- **Degree length**: `spec.degree_years` (3–6) sets board windows.

## Still hardcoded or asymmetric

1. **Rule carriage is opt-in per program.** EE sets
   `ui.validate_course_rules: true`, so all 21 spec rules ride its boards and
   reach the evaluator, planner validation and UI. ME does not set it, so its
   14 spec rules — including two the evaluator could already check
   (`window-0542-2500`, `year-0509-4010`) — never reach a board. The flag
   lives in the untyped `ui` dict, named like a UI concern.
2. **No typed rule schema on the TS side.** `DegreeRule.kind` is `string` and
   `params` is `Record<string, unknown>`; the 13-kind registry exists only as
   a Python `Literal`, and per-kind param shapes exist only as branches
   inside the evaluator. Nothing can classify a rule (evaluated / compound /
   malformed / unsupported) without running it.
3. **`enforced_by` has no evaluator value.** It is `board | none`, so rules
   the shared evaluator demonstrably enforces (the five EE overlap pairs)
   still read `none` and fail `check_rules_enforced`. Updating that is a
   release-gate semantics decision (see `docs/ee-rules-triage.md`).
4. **Kind lists are duplicated as literals**: early-window kinds in
   `build_early_years_board.py`, offering-window handling in
   `app/degrees/offering_windows.py` and `check_rules_enforced`. (The
   `distinct_categories`-is-a-warning rule in `planner_validate.ts` now reads
   `COMPLETENESS_DEGREE_RULE_KINDS` / `degreeRulePlannerSeverity` from the
   schema, with an equivalence test against the legacy inline split.)
5. ~~**`core` group is special-cased**~~ — removed: groups are generic in
   `spec.py` and the consistency check; ME declares its legacy key names as
   spec data (`group_legacy_keys`), output pinned byte-identical.
6. **Category `min_credits` is emitted but enforced nowhere** (the
   board-carries check flags it); minimums are course-count only.
7. **4 kinds have no pass/fail evaluator** (`prerequisite_substitute`,
   `general_requirement_exemption`, `language_requirement`,
   `prerequisite_policy`). All four now have explanatory branches: they
   state their recorded params (e.g. the CS one-way core-instead-of-
   elective substitution, the ME music_tech שאר רוח exemption, the
   before-or-concurrent and conditional-study prerequisite policies) and
   name the missing evidence in `needs_review`, instead of the generic
   unsupported-kind message. They stay classified `unsupported_kind`, so
   the inventory counts below are unchanged. They are blocked on missing
   student/data models (approvals, exemptions granted, language of
   instruction, prerequisite graph), not on code shape — see the EE
   triage table. The `annual`/`study_duration`/`load_limit`/
   `cohort_restriction` branches check only what the placement context
   evidences; their approval/baseline/level/personal-eligibility
   conditions remain uncheckable, so the recorded EE/ME rules of those
   kinds stay `needs_review` when selected and no `enforced_by` value
   changed. The `equivalent_to` branch likewise flipped no `enforced_by`:
   the one recorded rule (ME `equiv-0542-1510-0509-1510`, `params: {}`)
   classifies `evaluated` and passes on an empty/one-course plan, but ME
   rules still do not ride its live board. The four explanatory kinds
   explain themselves but never certify, and no `enforced_by` value
   changed for them either.
8. **Program-keyed code outside rules**: interest-profile resolver selection
   (`generate_plan_interest_evaluation.ts`, falls back to ME), EE explorer
   page imports, program registry/defaults and the EE servable flag. A CS
   program needs entries in each, though none of them is rule logic.

## Current rule inventory (pinned by tests)

| Program | Rules | Evaluated | Compound (unmodeled params) | Unresolved alternative | Malformed | Unsupported kind | On board |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EE 2027 | 21 | 12 (core, labs, 5 overlap pairs, `year-0509-4010`, `year-0512-3000`, `window-0512-4013`, both cohort) | 4 (both duration, both load) | 0 | 2 (4506 self-reference, year-progression) | 3 | main 21, early 11 |
| ME 2027 | 14 | 5 (`annual-0542-3792`, `cohort-excellence-…`, `equiv-0542-1510-0509-1510`, `window-0542-2500`, `year-0509-4010`) | 4 (both duration, both load) | 0 | 1 (year-progression) | 4 | none |
| CS 2027 | 4 | 0 | 1 (`merhivei-daat-max-one` degree cap) | 0 | 1 (year-two-gate) | 2 | none |

## This change: schema layer only, zero behavior change

`shared/planner/degree-rule-schema.ts` adds the missing typed contract
without touching the evaluator or any existing file:

- `DEGREE_RULE_KINDS` (14, mirrors `app/degrees/spec.py`),
  `EVALUATED_DEGREE_RULE_KINDS` (10), `EARLY_WINDOW_DEGREE_RULE_KINDS` (5),
  `SUPPORTED_RULE_PARAMS` per evaluated kind.
- `validateDegreeRule` / `classifyDegreeRule` / `summarizeDegreeRules`:
  structural validation plus the five-way classification above. Shape checks
  mirror the evaluator's malformed branches one-for-one.
- `tests/api/degree_rule_schema.test.ts` pins the EE/ME inventory above,
  proves classification agrees with `evaluateDegreeRules` on every real rule
  (unsupported/malformed/unresolved always `needs_review`; compound never
  passes; evaluated passes on an empty plan), names the unmodeled params that
  block pass, and pins today's board carriage (EE verbatim on both boards,
  ME absent) so flipping ME cannot happen by accident.

What a user sees differently on the live site: nothing. This is the contract
layer the next steps build on.

## Next steps, in order (estimate)

1. **Consume the schema** (in progress): `planner_validate` now reads
   severity and classification from the schema
   (`degreeRulePlannerSeverity`, annotated `degreeRuleResults`) with
   equivalence tests proving zero behavior change. Remaining in this step:
   the UI reads classification instead of its own kind labels where it
   decides state, and mirror `EARLY_WINDOW_DEGREE_RULE_KINDS` in Python from
   one source (or generate one side from the other) with a cross-language
   sync test.
2. **Decide ME rule carriage + `enforced_by` semantics** (decision, then
   1 PR): flipping ME `validate_course_rules` is a visible behavior change
   (two rules start warning/failing in the planner); adding an
   `enforced_by: evaluator` value lets `check_rules_enforced` pass honestly
   for the overlap pairs. Both need the owner's call.
3. ~~**Remove the `core` special case**~~ — done via `group_legacy_keys` spec
   data (legacy key names declared per group, no group name in code),
   `spec_to_program` output hash-pinned identical for ME/EE/CS.
4. **New kinds one at a time**, each gated on its data model:
   `annual` / `study_duration` / `load_limit` are done (board-shape and
   course-count caps; load baseline + approvals and course-level data
   remain unmodeled), and `equivalent_to` is done (double-selection of
   equivalents fails; no credit is inferred), `cohort_restriction` is done
   (explicit window checked; personal eligibility needs an intake-cohort
   model), and the remaining four kinds (`language_requirement`,
   `prerequisite_substitute`, `general_requirement_exemption`,
   `prerequisite_policy`) have explanatory branches only. Promoting any of
   them to pass/fail is gated on its data model (language of instruction;
   prerequisite graph + recognition + category quotas; membership +
   granted exemptions; attendance/exam-eligibility + student status +
   conditional approvals). Each is a small PR: schema params + evaluator
   branch + golden tests on real spec data.
5. **CS program as the generalization proof**: spec + categories + rules
   only; any new program-keyed code it forces is the remaining hardcoded
   surface to extract. Still behind its own live gate before opening.


### Same-semester course groups

`same_semester` has distinct course IDs and a nonempty, unique positive
`semesters` ordinal list. It rejects a proven split or out-of-window placement;
historical or incomplete placement evidence requires review. Extra params
block a pass, even when the structural condition succeeds. IE's official
concurrent lecture/lab rule has an unmodeled cohort allocation, so it is
not labeled enforced. Flexible mandatory default grouping uses the common
program/official offering intersection and reports unresolved groups. The
early window carries the rule only when every member and a permitted ordinal
are present. Atomic interactive pair moves and personal cohort evidence remain
separate requirements, not guaranteed by this rule.
