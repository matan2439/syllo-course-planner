from decimal import Decimal
from itertools import combinations
from random import Random

import pytest

from app.degrees.metric_audit import ResolvedTotalRule, ScopedFacts
from app.degrees.metric_feasibility import audit_elective_totals
from test_degree_metric_audit import SCOPE, fact
from test_explicit_degree_metric_gate import explicit


def category(ids=("A", "B"), minimum=1, maximum=1, **kwargs):
    return {"category_id": "pool", "name_he": "pool", "course_ids": list(ids),
            "min_courses": minimum, "max_courses": maximum, **kwargs}


def offered(hours, credits, semester="A"):
    return {**fact(hours, credits), "offering": {
        "status": "offered", "offered_semesters": [semester],
    }}


def check(spec, rows, bounds=None, **kwargs):
    return audit_elective_totals(spec, ScopedFacts(SCOPE, rows), bounds or {},
                                constraints_complete=kwargs.pop("constraints_complete", True), **kwargs)


def test_min_max_overlap_is_not_attainability():
    # Required 6, reachable 10, but 8 is not attainable. Exactly one of 2/6.
    rows = {"M": offered(4, 4), "A": offered(2, 2), "B": offered(6, 4)}
    hours = explicit(categories=[category()], total_required_credits=8)
    result = check(hours, rows)
    assert result.status == "infeasible_total"
    assert result.attainable_totals == (Decimal(6), Decimal(10))
    weighted = explicit("weighted_credits", categories=[category()], total_required_credits=8)
    assert check(weighted, rows).status == "feasible_total"


def test_metric_bound_independently_scoped():
    # Same course differs in hours/weighted credit; category uses weighted, degree hours.
    rows = {"M": offered(4, 4), "A": offered(2, 4), "B": offered(6, 2)}
    spec = explicit(categories=[category(min_credits=4, max_credits=4)], total_required_credits=6)
    bound = ResolvedTotalRule(scope=SCOPE, metric="weighted_credits", minimum=4, maximum=4,
                              source_ids=("category:rule",))
    assert check(spec, rows).status == "needs_review"
    result = check(spec, rows, {"pool": bound})
    assert result.status == "feasible_total"
    assert result.attainable_totals == (Decimal(6),)
    other = bound.model_copy(update={"metric": "semester_hours"})
    assert check(spec, rows, {"pool": other}).status == "infeasible_total"
    mismatch = bound.model_copy(update={"minimum": Decimal(2)})
    assert check(spec, rows, {"pool": mismatch}).status == "needs_review"


@pytest.mark.parametrize("patch", [
    {"general_requirement": {}}, {"group_minimums": {"g": 1}},
    {"source_conflicts": [{"description": "cohort dispute", "sources": ["a"]}]},
    {"known_gaps": [{"gap_id": "g", "description": "source missing", "source_ids": ["a"]}]},
    {"double_counting": "allowed_listed", "allowed_double_counted": ["M"]},
    {"course_rules": [{"rule_id": "mut", "kind": "mutually_exclusive", "course_ids": ["A", "B"],
                       "source_ids": ["a"], "enforced_by": "none", "note": "unmodeled"}]},
])
def test_unsupported_rules_fail_closed(patch):
    rows = {"M": offered(4, 4), "A": offered(2, 2), "B": offered(6, 4)}
    spec = explicit(categories=[category()], total_required_credits=6, **patch)
    assert check(spec, rows).status == "needs_review"


@pytest.mark.parametrize("bad", [
    {"program": {"weekly_hours": None, "credits": 2}, "offering": {"status": "offered", "offered_semesters": ["A"]}},
    fact(2, 2),
    {**offered(2, 2), "offering": {"status": "unknown", "offered_semesters": ["A"]}},
    {**offered(2, 2), "offering": {"status": "offered", "offered_semesters": []}},
])
def test_unknown_pool_member_fails_even_when_other_choice_works(bad):
    rows = {"M": offered(4, 4), "A": bad, "B": offered(2, 2)}
    spec = explicit(categories=[category()], total_required_credits=6)
    assert check(spec, rows).status == "needs_review"


def test_overlap_scope_incomplete_and_budget():
    rows = {"M": offered(4, 4), "A": offered(2, 2), "B": offered(6, 4)}
    assert check(explicit(categories=[category(ids=("M", "B"))]), rows).status == "needs_review"
    assert check(explicit(categories=[category(), {**category(), "category_id": "two"}]), rows).status == "needs_review"
    spec = explicit(categories=[category()], total_required_credits=6)
    assert check(spec, rows, constraints_complete=False).status == "needs_review"
    assert audit_elective_totals(spec, ScopedFacts(SCOPE.model_copy(update={"tcid": "other"}), rows), {},
                                 constraints_complete=True).status == "needs_review"
    result = check(spec, rows, step_budget=4)
    assert result.status == "needs_review" and result.attainable_totals is None


def test_exact_small_disjoint_pools_against_brute_force_oracle():
    random = Random(2027)
    for _ in range(80):
        rows = {"M": offered(0, 0)}
        cats = []
        oracle = {0}
        for i in range(3):
            ids = [f"{i}-{j}" for j in range(random.randint(1, 4))]
            for cid in ids:
                rows[cid] = offered(random.randint(0, 12) / 2, random.randint(0, 12) / 2)
            lower = random.randint(0, len(ids))
            upper = random.randint(lower, len(ids))
            cats.append({**category(ids, lower, upper), "category_id": str(i)})
            local = {sum(rows[c]["program"]["weekly_hours"] for c in selected)
                     for n in range(lower, upper + 1) for selected in combinations(ids, n)}
            oracle = {a + b for a in oracle for b in local}
        spec = explicit(categories=cats, total_required_credits=12)
        result = check(spec, rows)
        assert result.attainable_totals == tuple(sorted(Decimal(str(x)) for x in oracle))
        assert (result.status == "feasible_total") == (12 in oracle)


def test_exact_precision_and_zero_metric():
    rows = {"M": offered(0, 0), "A": offered(0, 0), "B": offered(0.1, 0.2)}
    spec = explicit(categories=[category(minimum=0, maximum=2)], total_required_credits=0.1)
    assert check(spec, rows).attainable_totals == (Decimal(0), Decimal("0.1"))
