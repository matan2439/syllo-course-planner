# EE rules triage — PR #142 audit vs main

Triage of the 14 open rule items from PR #142 (`codex/ee-rule-audit`,
`docs/ee-result-test.md` audit table) against main `f3cf434`.
EE (`electrical_engineering_2027`) stays **draft** (`publicPlanner: true`);
nothing here promotes it or flips an `enforced_by` flag.

## Already in main (not part of the 14)

- **Five definite overlap pairs** (`excl-0512-4264-0368-3235`,
  `excl-0512-1820-0368-2161`, `excl-0512-4400-0512-4495`,
  `excl-0512-4402-0368-2162`, `excl-0512-4861-0512-4860`): declared in the
  spec and carried verbatim by **both** window boards; the shared evaluator
  (`shared/planner/degree-rules.ts`) fails a plan selecting both sides,
  including a reported external counterpart. Their spec flag still reads
  `enforced_by: none` — updating it is a release-gate semantics decision
  (`check_rules_enforced` fails on `none`), not done here.
- **12 track courses**: `group_minimums.track = 12` in the spec and in the
  main board's `group_results`.
- **Hardware-lab window** `window-0512-4013` (semesters 2–3, max 1):
  `enforced_by: board`, carried by both boards, placement-tested.
- **Eight-semester duration** `duration-8-semesters`: `enforced_by: board`.
- The main board carries all 21 spec rules verbatim; the years 1–2 board
  carries 11 (see gap below).

## The 14 open items

| # | Rule | Class | Evidence in main / blocker |
| --- | --- | --- | --- |
| 1 | `core-four-distinct-tracks` | Closed 2026-12-27 (`enforced_by: evaluator`) | Evaluator checks ≥4 core courses matched to ≥4 distinct tracks (`category_members` union = the 29 `course_ids`, gated in `tests/test_ee_rules_gates.py`); the track-12 minimum (labs excluded) is enforced separately via `group_minimums.track`, so the rule no longer re-records it as unmodeled params and a satisfied selection passes instead of `needs_review`. Early-window board still does not carry it (degree-wide minimum). |
| 2 | `labs-two-distinct-tracks` | Evaluated as data; remainder needs product decision | Both recorded routes now evaluate generically (`distinct_categories` minimum + distinct-category matching): 2 labs from 2 tracks pass, 2 from one track fail with the third-lab remedy named, and same-track pair + third lab in another track passes. A pass certifies only this rule — when more than the minimum is selected the explanation states theory-credit accounting for the extra lab (`third_lab_counts_toward_theory_credits: false`) is not certified; that allocation, the `enforced_by: none` flag, and the early-window board absence stay owner decisions. Extra gap: rule course `0512-4190` is not in the `advanced_labs` category. |
| 3 | `english-two-courses` | Needs external data | No language-of-instruction field per course in any official source checked (board/facts none; IMS syllabus page checked 2026-12-27 has no teaching-language field) and no entry-cohort evidence; evaluator returns `needs_review`. Closes with an official per-course language datum ingested into facts. |
| 4 | `excl-0512-4506-0512-4507` | Closed 2026-12-27 (`enforced_by: evaluator`) | Printed note names the course's own number (05124506, a typo); resolved by name to `0512-4507` (מבוא לאלקטרוניקת הספק), the course of that name on the same official program page. This revisits the PR #142 no-inference stance — flagged for owner review on the PR. 0512-4507 is not offered in תשפ"ז / not in the pools, so the rule only guards a completed combination this year. |
| 5 | `cohort-spring-0512-4162` | Needs student data / product decision | No intake-cohort (מחזור אביב) model; semester-5 timing alone would misapply to regular intake. |
| 6 | `year-0509-4010` | Closed 2026-12-27 (`enforced_by: evaluator`) | Year-4 timing is evaluated (both boards carry it); average ≥85 + admission interview are recognized eligibility params on `year_restriction` (cohort pattern): selected inside the window stays `needs_review` naming the missing evidence, unselected passes, wrong year fails — never a false pass. |
| 7 | `year-0512-3000` | Partially in main; remainder needs product decision | `from_semester: 3` timing is evaluated (both boards carry it); supervisor-recommendation/manual registration is unmodeled. Whether timing alone may pass is a product call. |
| 8 | `cohort-0512-4013` | Needs student data | Average ≥85, recommended-plan completion and bidding are unmodeled. Board gap closed 2026-12-27: the years 1–2 board — where the course is actually placeable — now carries this rule verbatim (see below). |
| 9 | `load-min-75pct-approval` | Needs authoritative data + approvals model | No full-load baseline per semester and no track-head approval evidence. |
| 10 | `duration-extension` | Needs product decision | Boards end at year 4; modelling approved extension semesters changes board shape. |
| 11 | `graduate-courses-max-2-per-semester` | Needs authoritative data + approvals model | No course-level (graduate) flag in board data; average/approval unmodeled. |
| 12 | `prereq-before-or-concurrent` | Needs product decision | Registration eligibility vs draft planning must be distinguished; attendance/exam-eligibility evidence does not exist in the planner. |
| 13 | `year-progression` | Needs product decision | Both boards carry the rule, but blocking later-year placement in a draft planner (vs warning) is undecided; needs actual academic history. |
| 14 | `prereq-conditional-reserve-or-eligible-student` | Needs student data / product decision | Reserve-duty / eligible-parent status and scoped conditional evidence are unmodeled; an arbitrary approval must not waive unrelated requirements. |

## Early-window board gap

Update 2026-12-27: the years 1–2 board now carries 11 of 21 spec rules.
`cohort-0512-4013` was a real omission — 0512-4013 is placeable only in
this window (semesters 2–3, `window-0512-4013`), so its eligibility
(average 85+, recommended-plan completion, bidding) is now judged where
the course can be placed: unselected passes, selected is `needs_review`
naming the unmodeled evidence. The builder
(`scripts/build_early_years_board.py#window_rules`) carries a
`cohort_restriction` only when its course is placeable in the window and
its explicit semester/year window (if any) intersects it;
`EARLY_WINDOW_DEGREE_RULE_KINDS` in `shared/planner/degree-rule-schema.ts`
mirrors the kind list. No `enforced_by` flag changed.

The remaining 10 absences are deliberate, each pinned with its rationale
in `tests/test_ee_rules_gates.py` (`EARLY_WINDOW_EXCLUSIONS`):

- `cohort-spring-0512-4162` — explicit semester-5 window, outside years
  1–2; judged on the main board.
- `core-four-distinct-tracks`, `labs-two-distinct-tracks` — degree-wide
  minima; the evaluator fails a partial plan, so carrying them early
  would imply completion by year 2 (PR #142 plan item 2).
- `duration-8-semesters` — already encoded structurally by both boards'
  `semester_ids` (year_1_semester_a..year_4_semester_b); a data copy
  would only add a `needs_review` for the nine-semester-program list.
- `duration-extension` — extension beyond year 4, where neither window
  board has semesters.
- `english-two-courses`, `graduate-courses-max-2-per-semester`,
  `load-min-75pct-approval`, `prereq-before-or-concurrent`,
  `prereq-conditional-reserve-or-eligible-student` — global policies
  whose evidence (language of instruction, course level, full-load
  baseline/approvals, attendance/exam eligibility, student status) is
  unmodeled; each is an always-`needs_review` explanation surfaced once
  on the main board instead of duplicated in both windows.

## What this PR adds

`tests/test_ee_rules_gates.py` — data gates only, no runtime change:
EE stays draft; main board carries every spec rule verbatim; both windows
encode the five definite overlap pairs; the 4506 self-reference is not
inferred; track-12/core and lab-route data are internally consistent
(including the `0512-4190` gap); the 4013 window is declared in both
windows; the then-open items stayed `enforced_by: none` (items 1, 4 and 6 closed 2026-12-27, above; 12 evaluator + 2 board + 7 none = 21); the early-window
missing set is exactly the documented one.
