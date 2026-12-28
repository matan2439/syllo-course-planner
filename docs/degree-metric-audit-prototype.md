# Degree metric audit prototype — review only

**Unwired:** no change to live data, planner, spec schema, CLI or publish gate.
The helper is an arithmetic check on a declared complete selection, not a
graduation/eligibility check or a proof that a full valid plan exists.

## Reproduced defect

At base `a4ff3790c9b0b1b313268f71c0cf3a692f24dfa0`:

- `app/degrees/spec.py` calls the target `total_required_credits` but
  `spec_to_program()` emits it as `total_required_hours`.
- `app/degrees/checks/consistency.py` `check_totals()` uses `_credits()`, i.e.
  `facts.program.credits` (weighted mishkal), even if the source target is
  semester hours (shaotuni). Its untyped `extra_credits` also cannot establish
  which metric the supplied number belongs to.
- The actual checker passes a synthetic 10-hour target with 8 hours/10 weighted
  credits, and rejects a 10-hour selection with 7 weighted credits. The tests
  invoke the actual checker and spec-to-program exporter, not a copied
  implementation.
- Actual committed ME 2026/27 TCID 8715 course 0512-1204 is 3.5 weekly hours
  and 3 weighted credits. Do not infer that one unit implies the other.

The source conflict for ME 184/185/185.5 is *already* in its spec. BME 190
semester hours versus 184–190 weighted range; Materials 178–179 semester hours;
IE 182 hours versus the reported 152 mandatory hours, 154 listed and 144
weighted: these are the current source-audit observations, not new approved
rules. An observed weighted range is not automatically a normative maximum.
Do not change any of these existing values based on this prototype.

## Typed contract

`ResolvedTotalRule(scope, metric, minimum, maximum?, source_ids)` requires a
source-resolved comparison (minimum, or an explicitly normative closed range).
`UnresolvedTotalRule` instead records an unresolved source/cohort interpretation
and always yields `needs_review`. Rule provenance is caller-supplied evidence;
the helper is not itself a verifier of the source text or cohort.

`select_scoped_facts(...)` reuses the actual per-TCID fact projection; a source-year
snapshot must be loaded by the caller. `audit_selection_total(...)` refuses
scope mismatch, incomplete selections, duplicate IDs, missing/invalid values,
or alternate-unit fallback. Zero is a real value. Sum is decimal, not rounded.
It returns only `passes_total`, `fails_total`, or `needs_review`, not valid plan,
eligibility, publish approval, or any waiver. It cannot authenticate snapshot
year/file provenance from the payload alone. It intentionally accepts no
untyped supplemental amounts, personal exemptions, or legacy implicit defaults.

## Integration plan before any real gate

1. Source review: preserve official wording, catalog year, institution/program,
   cohort applicability, and exact normative bound(s) separately from descriptive
   ranges and weighted grade averages. Resolve cohort/source disagreements first;
   absence of a source resolution is a blocking finding, not a default conversion.
2. Extend the degree spec + coverage registry with explicit rule metric and
   comparator, and explicit metrics **per** category/general/nested minimum or cap
   (a program-wide metric does not determine a category's metric). Preserve legacy
   behavior for existing artifacts until each is independently migrated, tested
   and approved. Refuse an explicitly typed but unsupported runtime rule.
3. Update facts ingestion and supplements to preserve typed, source-scoped
   quantities; ensure shared course IDs keep per-program facts and distinguish
   unknown from verified zero. Separate program membership, actual offering,
   source conditions, and personal exemptions. Normalize annual/cross-window
   courses exactly once, resolving permitted placements rather than discarding
   duplicate contributions. For humanities, do not assume every course is two
   credits or equate the count requirement to a value without explicit source
   evidence.
4. Rework `check_totals` to compute necessary lower/upper bounds in the same
   unit (or explicitly decline unresolved mixed metrics), with actual modeled
   group/nested minima and caps. Its legacy greedy approximation is not an exact
   optimizer; do not simply project every threshold into another unit. An exact
   candidate total audit is necessary but not sufficient for plannability.
5. Trace the typed rule from spec → `spec_to_program` → board metadata →
   `app/analysis/program_requirements.py` → shared planner wire/model/adapters →
   `api/ai/planner_model.ts`, `academic_progress.ts`,
   `requirements_recompute.ts` and proposal validation → UI (degree progress,
   manual completed/exempt/outside inputs, AI planning and apply). Keep physical
   weekly load separate from degree credit totals and from per-rule category
   metrics. Existing runtime half-hour representation needs explicit support or
   refusal for source fractions other than half-hours; do not round.
6. For each actual TAU degree, verify official source, both window boards, exact
   full-degree progress and plan totals, mixed metric/category/annual/cross-window
   cases and mandatory+elective choices, and source-mismatch tests. Only then
   activate its typed gate; no blanket waiver or re-label of the five majors.
   Integrate source/credit validation, freshness, rules, legality, timeline and
   catalog tests before publishing. This draft implements none of that activation.

Reproduce offline:

```sh
python -m pytest tests/test_degree_metric_audit.py tests/test_degree_checks_consistency.py tests/test_degree_spec.py -q
```


## Stacked narrow integration (offline gate only)

An optional `DegreeSpec.total_metric` now takes a resolved scope, metric,
`comparison: "exact"`, and named source evidence. The existing numeric field
is retained as the exact target only on this explicit path. The legacy
path (no declaration) is unchanged, including the emitted board/program
and all existing degree data. The CLI passes the institution/program/year/
TCID scope from the registry used to read the official facts. The explicit
gate refuses flat facts without matching caller-supplied provenance and
never accepts the untyped extra-credits fallback.

An explicit green totals check is permitted only for a forced complete
selection: mandatory courses and fixed-count entire category pools with no
credit bounds. Variable pools, group/general/course rules, any unresolved
source conflicts, duplicate course IDs, missing metrics and unscoped
category minima/caps cannot use this narrow audit. In particular, none of the
existing engineering degree specs should be opted in yet. The explicit gate
does not resolve ambiguous ranges, infer a category metric from a degree
metric or certify plan feasibility. A separate feasibility layer is needed
for the elective/group/general/category cases, and a separate typed rule
contract for normative intervals (not descriptive source ranges).

To prevent silent runtime loss, explicit specs fail the
`board_carries_requirements` check and cannot be emitted via
`spec_to_program`. The legacy `courses_known` check remains unchanged and
may independently fail if it lacks the legacy weighted amount. Do not
migrate or release explicit specs until metric propagation into course
facts, boards, validation, planner, progress and user interface is complete
and each applicable source/cohort rule has been reconciled.

## Stacked exact feasibility prototype (not mounted)

The offline exact-selection gate above remains unchanged. The separate
`metric_feasibility.audit_elective_totals` proof enumerates the exact set of
attainable degree sums for independent disjoint elective pools with finite
verified member quantities, mandatory courses, count minima/caps and
independently sourced typed metric bounds. A category metric may differ
from the degree metric: category checks use the former; degree sums use the
latter, with no conversion or fallback. A caller must trace the typed
category bounds and complete constraint coverage to the applicable official
cohort; the proof checks that category bounds match the existing spec, but
cannot prove that source texts were interpreted correctly.

Example: mandatory 4 hours, choose exactly one of 2 or 6 hours. The lower
and upper feasible sums are 6 and 10; 8 lies inside that interval but is not
attainable. If the same courses have weighted amounts 2 and 4 instead,
8 weighted credits is attainable. The proof returns the complete sorted
set, not a min/max approximation and not a claim of schedule feasibility.
The search budget counts combinations, selected members and cross-category
sum transitions (deterministically capped at 50,000 work units); a budget
or exact-arithmetic failure discards the entire partial result.

The proof refuses any incomplete constraint coverage, unresolved conflict,
unknown/nonaffirmative offering, missing metric, duplicate/overlapping
course or category ID, general/group/conditional rules, and unscoped
category bounds. Every listed member is validated before enumeration,
including members not selected in a feasible result. Existing four degree
specs, board metadata, runtime planner and offline gate remain untouched.
Before mounting: store explicit per-category rule provenance in DegreeSpec,
verify cohort-specific offerings and exclusions, model general/group/nested
and conditional constraints, decide exact vs interval total semantics from
source, and separately propagate both units through course facts, board
representation, optimizer, validation, progress, and UI. A numeric total
certificate is not a certificate for registration, category interactions,
prerequisites, semesters, conflicts, or final degree completion.

## Stacked gate integration (review only)

This follow-up mounts the exact feasibility proof in the **opt-in offline**
`check_totals` path. The prior forced-selection-only restriction no longer
applies there: it can compute the complete attainable set for independent
disjoint finite pools within the search budget. The legacy path is unchanged.
Each quantified category may declare an `amount_metric` containing its
own catalog scope, metric and source IDs. A category amount bound without
that declaration stays red, even if its numeric value happens to equal a
known degree amount. The category declaration cannot silently activate
on a legacy degree, use another scope, or omit its amount bound. It is
stored separately from the degree metric in the opt-in spec and omitted on
legacy writes.

The degree declaration must explicitly attest `constraints_complete: true`
(default false). The actual gate still requires affirmative offerings and
known verified quantities, complete caller-supplied catalog scope, and no
unresolved conflicts/gaps, unsupported group/general/course rules, or
overlapping IDs. It reports exact infeasibility separately from inability
to certify (including budget exhaustion); never falls back to legacy bounds
or untyped supplements. A green total is a certificate only for this
restricted numeric feasibility problem. It is **not** a complete release
or scheduling certificate. Explicit specs continue to fail the runtime
emitter and `board_carries_requirements` gate; no existing spec opts in.
Runtime propagation, cohort/source interpretation, full degree-constraint
coverage and validation remain blockers, including TAU's actual nested
categories, general requirements, and conditional tracks.
