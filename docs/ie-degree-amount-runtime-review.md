# Hidden IE degree amount bridge — 2026-27, TCID 8913

Review-only, not release or a grade/degree-completion certificate. The official
current-cohort program body says **182 semester hours** total, including 152
mandatory, 24 cluster hours and 6 humanities. Mandatory listings have 38 unique
base IDs (40 rows, two courses alternate by cohort). Each duplicated listing
has matching normative fields; summing the per-course source values exactly once
yields **154 semester hours** (`shaotuni`) and **144 weighted credits**
(`mishkal`). Four annual section headers give the separate declared totals
152 semester hours and 144 weighted credits. This is an unresolved source
difference, not a valid conversion. The weighted quota for the whole degree is
**unknown/null**; never infer 182 or 174 as that quota.

The draft IE spec stores independently labelled descriptive amounts, current
program/year/TCID and source IDs for the program body, four year headers and
all 40 mandatory listing rows. The actual `spec_to_program` ->
`get_program_categories_for_frontend` / `validate_program_plan` path includes
this description and explicitly refuses degree certification. Early-window
builder carries that source description independently of its local required
semester load (105); it is not a 105-hour degree. Three existing hidden IE
board artifacts now hold exactly the emitter's review metadata; course
placements, course data, nested category definitions and catalog revision
remain unchanged. The revision hashes course/catalog data only, so a future
activation must separately version source rule metadata and reverify the
complete course/requirement accounting.

The server recomputation and planner model read the source review from both
requirements and validation snapshots; one-sided, malformed or mismatched
review fields fail closed. Candidate validation, planner goal, proposal blocker
and summary refuse degree-complete claims even when the ordinary compatibility
hour accumulator exceeds the legacy target. The progress badge suppresses a
green quota ratio and the degree-rules panel describes distinct source amounts.
The existing legacy scalar fields remain solely for backward compatible load
and draft layout calculations; no source review is used as a candidate-valid
numeric threshold. The exact offline totals checker also refuses certification
while this review is present. Existing live ME/EE/CS specs and board files
remain untouched and those readers retain their legacy defaults.

Remaining activation blockers include resolving official 152 vs actual
154 stated semester hours, determining applicable credit interpretation for
the nested 15-within-24 cluster rules and humanities, and verifying cohort,
conditional rules, accurate earned/remaining metrics, offerings and all
other recorded gaps. This bridge neither introduces an explicit resolved
total metric nor activates IE. BME and Materials remain hidden; their distinct
source rules/boards require independent review.
