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
  carries 10 (see gap below).

## The 14 open items

| # | Rule | Class | Evidence in main / blocker |
| --- | --- | --- | --- |
| 1 | `core-four-distinct-tracks` | Partially in main; remainder needs product decision | Evaluator checks ≥4 core courses matched to ≥4 distinct tracks (`category_members` union = the 29 `course_ids`, gated in `tests/test_ee_rules_gates.py`); track-12 minimum is on the board. Still open: credit for historical/off-board core courses, early-window board does not carry the rule, flag stays `none`. |
| 2 | `labs-two-distinct-tracks` | Evaluated as data; remainder needs product decision | Both recorded routes now evaluate generically (`distinct_categories` minimum + distinct-category matching): 2 labs from 2 tracks pass, 2 from one track fail with the third-lab remedy named, and same-track pair + third lab in another track passes. A pass certifies only this rule — when more than the minimum is selected the explanation states theory-credit accounting for the extra lab (`third_lab_counts_toward_theory_credits: false`) is not certified; that allocation, the `enforced_by: none` flag, and the early-window board absence stay owner decisions. Extra gap: rule course `0512-4190` is not in the `advanced_labs` category. |
| 3 | `english-two-courses` | Needs external data | No language-of-instruction field per course and no entry-cohort evidence; evaluator returns `needs_review`. |
| 4 | `excl-0512-4506-as-printed` | Needs external confirmation (TAU) | Printed note names the course's own number; `0512-4507` must not be inferred (owner decision recorded in PR #142 plan). Gated: `course_ids == ["0512-4506"]`. |
| 5 | `cohort-spring-0512-4162` | Needs student data / product decision | No intake-cohort (מחזור אביב) model; semester-5 timing alone would misapply to regular intake. |
| 6 | `year-0509-4010` | Partially in main; remainder needs student data | Year-4 timing is evaluated (both boards carry it), but average ≥85 + admission interview are unmodeled, so result is `needs_review`, never a false pass. |
| 7 | `year-0512-3000` | Partially in main; remainder needs product decision | `from_semester: 3` timing is evaluated (both boards carry it); supervisor-recommendation/manual registration is unmodeled. Whether timing alone may pass is a product call. |
| 8 | `cohort-0512-4013` | Needs student data; plus a board gap | Average ≥85, recommended-plan completion and bidding are unmodeled. Gap: the years 1–2 board — where the course is actually placeable — does **not** carry this rule; only the main board does. |
| 9 | `load-min-75pct-approval` | Needs authoritative data + approvals model | No full-load baseline per semester and no track-head approval evidence. |
| 10 | `duration-extension` | Needs product decision | Boards end at year 4; modelling approved extension semesters changes board shape. |
| 11 | `graduate-courses-max-2-per-semester` | Needs authoritative data + approvals model | No course-level (graduate) flag in board data; average/approval unmodeled. |
| 12 | `prereq-before-or-concurrent` | Needs product decision | Registration eligibility vs draft planning must be distinguished; attendance/exam-eligibility evidence does not exist in the planner. |
| 13 | `year-progression` | Needs product decision | Both boards carry the rule, but blocking later-year placement in a draft planner (vs warning) is undecided; needs actual academic history. |
| 14 | `prereq-conditional-reserve-or-eligible-student` | Needs student data / product decision | Reserve-duty / eligible-parent status and scoped conditional evidence are unmodeled; an arbitrary approval must not waive unrelated requirements. |

## Early-window board gap

The years 1–2 board carries 10 of 21 spec rules. Missing:
`cohort-0512-4013`, `cohort-spring-0512-4162`, `core-four-distinct-tracks`,
`duration-8-semesters`, `duration-extension`, `english-two-courses`,
`graduate-courses-max-2-per-semester`, `labs-two-distinct-tracks`,
`load-min-75pct-approval`, `prereq-before-or-concurrent`,
`prereq-conditional-reserve-or-eligible-student`.
Some absences are plausibly deliberate (global minima must not imply
completion by year 2 — PR #142 plan item 2), but `cohort-0512-4013` looks
like a real omission. `tests/test_ee_rules_gates.py` pins the exact missing
set so any change is a deliberate, reviewed diff; fixing it needs a board
rebuild decision, not a hand edit of generated JSON.

## What this PR adds

`tests/test_ee_rules_gates.py` — data gates only, no runtime change:
EE stays draft; main board carries every spec rule verbatim; both windows
encode the five definite overlap pairs; the 4506 self-reference is not
inferred; track-12/core and lab-route data are internally consistent
(including the `0512-4190` gap); the 4013 window is declared in both
windows; all 14 open items stay `enforced_by: none`; the early-window
missing set is exactly the documented one.
