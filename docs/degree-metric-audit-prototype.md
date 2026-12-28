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
