# Review-only mixed-year elective discovery

This prototype is isolated from active board generation and does not make
Biomedical Engineering live or change any student's board, status or
requirements. The combined draft base is PR #298.

The exact 2026/27 Biomedical Engineering handbook (TAU TCID 7623) lists
0555-2910 as an elective in years 1–2 **and** 3–4. The other 46 ordinary
elective IDs are listed only in the late window. The program timetable
and exact IMS groups 01/A and 02/B confirm the creative lab on both term
halves; their published summaries name programming 0509-1820. The
handbook permits another basic programming course if accepted. The
ordinary program places Python in year 1 semester A, so a new student
must not be assumed eligible at the start of that term. No equivalent
course, prerequisite waiver or student completion is inferred.

The ordinary `window_categories` filter drops a whole category when it
contains any late-only member; this correctly prevented the 46 late rows
from leaking, but also lost this one mixed-year course. Adding another
countable early category would duplicate the same degree course; removing
the course from the main category would lose official late eligibility
and its shared 10-elective/40-hour quota.

The actual `scripts/build_early_years_board.py::build` now accepts optional
`review_evidence` for a *draft* registry entry with matching TCID/source year
and an explicit output directory outside repository data. The opt-in
`review_mixed_year_elective_discovery` metadata is a detached display/read
model: it splits discovery by evidenced course-level year membership,
requires a single canonical entry in the main repository, records exact
current group evidence, and keeps only explicitly verified catalogue
slots. It does not change categories, the ordinary repository, mandatory
placements, board hash, or main board. There is no runtime UI mount, and
every row has an empty `placeable_semester_ids` plus explicit review blockers.
An absent group or unpublished/missing prerequisite produces fewer verified
catalogue slots or null prerequisite evidence; it does not confer eligibility.

## Why we must not make this placement active yet

The production contract treats early and main window IDs as separate
planning universes (`shared/planner/window_board.ts`). BoardRepository
compare-and-swap keys by (owner, program/window ID), not by the canonical
degree course. The new actual in-memory repository regression demonstrates
that two concurrent commits of 0555-2910, one in the early window and one
in the main window for the same synthetic owner, both succeed at `bv_1`.
The runtime manual edit and authoritative candidate validation also load
the selected window's board/context; per-window duplicate checks therefore
cannot guarantee cross-window uniqueness.

Before mounting discovery for actual placement, the authoritative apply
and manual edit/move paths need one atomic canonical
(owner/degree/course) placement/count contract across both windows and
verified prerequisite completion before the selected semester (or accepted
equivalent). A definitive cross-window move needs a single transaction
rather than two independent successful CAS operations. The BME compound
selected-two-track core assignment and separate hour requirement still
remain explicit blockers; do not approximate these as independent category
minimums. No user placement is authorized by this review prototype.

Verified offline with actual builders/repository:
- 18 Python tests passed (3 new review projection/guard tests plus existing
  BME and early-board regressions).
- 36 API tests passed (1 new duplicate cross-window proof and existing
  board-repository suite).
