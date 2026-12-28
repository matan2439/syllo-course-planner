"""Exact unit-discriminating tests; intentionally do not wire a live gate."""
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.degrees.checks import check_totals
from app.degrees.metric_audit import (
    CatalogScope, ResolvedTotalRule, ScopedFacts, UnresolvedTotalRule,
    audit_selection_total, select_scoped_facts,
)
from app.degrees.spec import DegreeSpec, spec_to_program


SCOPE = CatalogScope(institution="tau", program_id="fixture_2027", source_year=2026, tcid="fixture")


def rule(metric="semester_hours", minimum=10, maximum=None):
    return ResolvedTotalRule(scope=SCOPE, metric=metric, minimum=minimum, maximum=maximum,
                             source_ids=("fixture:rule",))


def fact(hours, credits):
    return {"program": {"weekly_hours": hours, "credits": credits}}


def audit(r, rows, course_ids=("M", "E"), **kw):
    return audit_selection_total(r, ScopedFacts(SCOPE, rows), list(course_ids), selection_complete=True, **kw)


def legacy_spec():
    return DegreeSpec.model_validate({
        "program_id": SCOPE.program_id, "institution": SCOPE.institution, "source_year": SCOPE.source_year,
        "total_required_credits": 10,
        "mandatory_courses": [{"course_id": "M", "year": 1, "semester": "A", "placement_rule": "fixed"}],
        "categories": [{"category_id": "e", "name_he": "e", "course_ids": ["E"], "min_courses": 1}],
        "group_minimums": {}, "ui": {}, "legacy": {},
    })


def test_actual_legacy_gate_passes_weighted_target_when_hours_are_short():
    rows = {"M": fact(6, 8), "E": fact(2, 2)}
    spec = legacy_spec()
    assert spec_to_program(spec)["total_required_hours"] == 10
    assert check_totals(spec, rows).passed  # checker summed mishkal rather than hours
    result = audit(rule(), rows)
    assert result.status == "fails_total" and result.total == 8
    assert audit(rule("weighted_credits"), rows).status == "passes_total"


def test_actual_legacy_gate_passes_weighted_target_when_hours_exceed_verified_range():
    rows = {"M": fact(9, 8), "E": fact(3, 2)}
    assert check_totals(legacy_spec(), rows).passed
    assert audit(rule(maximum=11), rows).status == "fails_total"
    assert audit(rule("weighted_credits", maximum=11), rows).status == "passes_total"


def test_actual_legacy_gate_rejects_valid_hour_total_if_weighted_is_lower():
    rows = {"M": fact(7.5, 5), "E": fact(2.5, 2)}
    assert not check_totals(legacy_spec(), rows).passed
    result = audit(rule(), rows)
    assert result.status == "passes_total" and result.total == Decimal("10.0")


@pytest.mark.parametrize("bad", [None, False, "4", float("inf"), float("nan"), -1])
def test_missing_or_invalid_selected_metric_cannot_fallback_to_other_metric(bad):
    result = audit(rule(), {"M": fact(8, 8), "E": fact(bad, 2)})
    assert result.status == "needs_review" and result.total is None
    assert result.problems == ("missing or invalid semester_hours for E",)
    reverse = audit(rule("weighted_credits"), {"M": fact(8, 8), "E": fact(2, bad)})
    assert reverse.status == "needs_review" and reverse.total is None


def test_exact_decimals_and_zero_are_not_missing_or_rounded():
    result = audit(rule(minimum=Decimal("10.25")), {"M": fact(10.25, 10), "E": fact(0, 0)})
    assert result.total == Decimal("10.25") and result.status == "passes_total"
    assert audit(rule(maximum=10), {"M": fact(10.01, 10), "E": fact(0, 0)}).status == "fails_total"


def test_unresolved_source_range_cannot_be_used_as_an_enforced_rule():
    unresolved = UnresolvedTotalRule(scope=SCOPE, explanation="hours versus weighted range not reconciled",
                                     source_ids=("source:a", "source:b"))
    result = audit(unresolved, {"M": fact(190, 184), "E": fact(0, 0)})
    assert result.status == "needs_review" and result.metric is None and result.total is None


def test_resolved_interval_and_its_boundaries():
    r = rule(minimum=178, maximum=179)
    assert audit(r, {"M": fact(178, 160), "E": fact(0, 0)}).status == "passes_total"
    assert audit(r, {"M": fact(179, 161), "E": fact(0, 0)}).status == "passes_total"
    assert audit(r, {"M": fact(177.5, 170), "E": fact(0, 0)}).status == "fails_total"
    assert audit(r, {"M": fact(179.5, 170), "E": fact(0, 0)}).status == "fails_total"


def test_invalid_units_bounds_and_unattributed_rules_rejected():
    for args in [{"metric": "credits"}, {"minimum": 10, "maximum": 9}, {"minimum": float("inf")},
                 {"minimum": -1}, {"minimum": True}, {"maximum": "12"}, {"source_ids": ()}, {"source_ids": (" ",)}]:
        with pytest.raises(ValidationError):
            ResolvedTotalRule.model_validate({
                "scope": SCOPE, "metric": "semester_hours", "minimum": 10, "source_ids": ("src",), **args
            })


def test_scope_and_exact_program_selection_preserve_shared_course_id():
    other = SCOPE.model_copy(update={"tcid": "other", "program_id": "other_2027"})
    snapshot = {
        "M": {"programs": {SCOPE.tcid: fact(6, 8), other.tcid: fact(8, 6)}},
        "E": {"programs": {other.tcid: fact(2, 2)}},
    }
    a = select_scoped_facts(snapshot, SCOPE)
    b = select_scoped_facts(snapshot, other)
    assert a.rows["M"]["program"]["weekly_hours"] == 6
    assert b.rows["M"]["program"]["weekly_hours"] == 8
    assert "E" not in a.rows
    assert audit_selection_total(rule(), a, ["M", "E"], selection_complete=True).status == "needs_review"
    assert audit_selection_total(rule(), b, ["M", "E"], selection_complete=True).problems == ("catalog scope mismatch",)
    wrong_year = ScopedFacts(SCOPE.model_copy(update={"source_year": 2025}), b.rows)
    assert audit_selection_total(rule(), wrong_year, ["M", "E"], selection_complete=True).status == "needs_review"


def test_partial_and_duplicate_selection_need_explicit_resolution():
    facts = ScopedFacts(SCOPE, {"M": fact(10, 10)})
    assert audit_selection_total(rule(), facts, ["M"], selection_complete=False).status == "needs_review"
    assert audit_selection_total(rule(), facts, ["M", "M"], selection_complete=True).status == "needs_review"
    assert audit_selection_total(rule(), facts, [], selection_complete=True).status == "needs_review"

def test_committed_me_course_has_distinct_units_with_real_program_fact():
    from pathlib import Path
    from app.degrees.facts import load_stored

    root = Path(__file__).resolve().parents[1]
    snapshot = load_stored(root / "data/official/tau_course_facts_2026.json")
    scope = CatalogScope(institution="tau", program_id="mechanical_engineering_2027",
                         source_year=2026, tcid="8715")
    scoped = select_scoped_facts(snapshot, scope)
    qty = ResolvedTotalRule(scope=scope, metric="semester_hours", minimum=3.5,
                            source_ids=("synthetic-threshold-only",))
    hours = audit_selection_total(qty, scoped, ["0512-1204"], selection_complete=True)
    weighted = audit_selection_total(qty.model_copy(update={"metric": "weighted_credits"}),
                                     scoped, ["0512-1204"], selection_complete=True)
    # The course row is actual committed evidence; the 3.5 test target is synthetic,
    # not a claim about any student's degree requirement.
    assert hours.total == Decimal("3.5") and hours.status == "passes_total"
    assert weighted.total == 3 and weighted.status == "fails_total"

def test_arithmetic_context_cannot_round_into_a_pass():
    # An unusually precise amount must be rejected rather than rounded to 10.
    precise_shortfall = Decimal("9.99999999999999999999999999999999999")
    outcome = audit(rule(), {"M": fact(precise_shortfall, 10), "E": fact(0, 0)})
    assert outcome.status == "needs_review" and outcome.total is None
