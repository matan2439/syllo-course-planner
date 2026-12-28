"""The existing totals checker gets an explicit, deliberately limited path."""
import pytest
from pydantic import ValidationError

from app.degrees.checks import check_board_carries_requirements, check_totals
from app.degrees.spec import DegreeSpec, spec_to_program, write_spec
from test_degree_metric_audit import SCOPE, fact as raw_fact, legacy_spec


def fact(hours, credits):
    return {**raw_fact(hours, credits), "offering": {"status": "offered", "offered_semesters": ["A"]}}


def explicit(metric="semester_hours", **patch):
    data = legacy_spec().model_dump()
    data["total_metric"] = {
        "scope": SCOPE.model_dump(), "metric": metric,
        "comparison": "exact", "source_ids": ["fixture:rule"], "constraints_complete": True,
    }
    return DegreeSpec.model_validate({**data, **patch})


def check(spec, rows, scope=SCOPE, extra=None):
    return check_totals(spec, rows, extra, catalog_scope=scope)


def test_discriminating_totals():
    short = {"M": fact(6, 8), "E": fact(2, 2)}
    excess = {"M": fact(9, 8), "E": fact(3, 2)}
    exact = {"M": fact(7.5, 5), "E": fact(2.5, 2)}
    assert check_totals(legacy_spec(), short).passed
    assert check_totals(legacy_spec(), excess).passed
    assert not check_totals(legacy_spec(), exact).passed
    assert not check(explicit(), short).passed
    assert not check(explicit(), excess).passed
    assert check(explicit(), exact).passed
    assert check(explicit("weighted_credits"), short).passed
    assert not check(explicit("weighted_credits"), exact).passed


@pytest.mark.parametrize("bad", [None, False, "4", -1, float("inf"), float("nan")])
def test_no_fallback_or_untyped_supplement(bad):
    assert not check(explicit(), {"M": fact(8, 8), "E": fact(bad, 2)}, extra={"E": 2}).passed
    assert not check(explicit("weighted_credits"), {"M": fact(8, 8), "E": fact(2, bad)}, extra={"E": 2}).passed


def test_requires_scope():
    rows = {"M": fact(8, 8), "E": fact(2, 2)}
    assert not check(explicit(), rows, None).passed
    for scope in [SCOPE.model_copy(update={"source_year": 2025}), SCOPE.model_copy(update={"tcid": "other"})]:
        assert not check(explicit(), rows, scope).passed


def test_declared_metric_scope_and_shape_are_validated():
    contract = explicit().total_metric.model_dump()
    for bad in [{"metric": None}, {"metric": "credits"}, {"comparison": "range"}, {"source_ids": []},
                {"source_ids": [" "]}, {"scope": SCOPE.model_copy(update={"source_year": 2025}).model_dump()}]:
        with pytest.raises(ValidationError):
            explicit(total_metric={**contract, **bad})
    for bad in [None, True, "10", -1, float("inf"), float("nan")]:
        with pytest.raises(ValidationError):
            explicit(total_required_credits=bad)
    incomplete = dict(contract)
    incomplete.pop("metric")
    with pytest.raises(ValidationError):
        explicit(total_metric=incomplete)


def test_explicit_uncertainty_refuses_to_certify():
    rows = {"M": fact(8, 8), "E": fact(2, 2)}
    # A source range or conflicting degree-wide total must not be implicitly resolved.
    assert not check(explicit(source_conflicts=[{
        "description": "official total or cohort unresolved", "sources": ["other-source"],
    }]), rows).passed
    cats = legacy_spec().model_dump()["categories"]
    for edits in [{"min_credits": 2}, {"max_credits": 2}, {"course_ids": ["E", "F"]},
                  {"course_ids": ["M"]}]:
        assert not check(explicit(categories=[{**cats[0], **edits}]), rows).passed
    assert not check(explicit(general_requirement={"credits_required": 1}), rows).passed
    assert not check(explicit(group_minimums={"g": 1}), rows).passed


def test_runtime_remains_a_release_blocker():
    spec = explicit()
    rows = {"M": fact(8, 8), "E": fact(2, 2)}
    assert check(spec, rows).passed
    assert not check_board_carries_requirements(spec).passed
    with pytest.raises(ValueError, match="explicit total metric cannot reach"):
        spec_to_program(spec)


def test_write_explicit_contract_and_legacy_absence(tmp_path):
    path = tmp_path / "spec.json"
    spec = explicit()
    write_spec(spec, path)
    assert DegreeSpec.model_validate_json(path.read_text()) == spec
    write_spec(legacy_spec(), path)
    assert '"total_metric"' not in path.read_text()


def category_metric(metric="weighted_credits"):
    return {"metric": metric, "scope": SCOPE.model_dump(), "source_ids": ["category:evidence"]}


def variable_category(**patch):
    return {
        "category_id": "choice", "name_he": "choice", "course_ids": ["A", "B"],
        "min_courses": 1, "max_courses": 1, **patch,
    }


def test_actual_gate_rejects_gap_inside_min_max_and_uses_degree_metric():
    rows = {"M": fact(4, 4), "A": fact(2, 2), "B": fact(6, 4)}
    legacy = explicit(categories=[variable_category()], total_metric=None, total_required_credits=8)
    assert check_totals(legacy, rows).passed  # legacy approximation is unchanged
    result = check(explicit(categories=[variable_category()], total_required_credits=8), rows)
    assert not result.passed
    assert result.problems == ["explicit semester_hours: exact target 8 is not attainable (2 distinct totals)"]
    assert check(explicit("weighted_credits", categories=[variable_category()],
                          total_required_credits=8), rows).passed


def test_actual_gate_uses_independent_category_metric():
    rows = {"M": fact(4, 4), "A": fact(2, 4), "B": fact(6, 2)}
    cat = variable_category(min_credits=4, max_credits=4, amount_metric=category_metric())
    assert check(explicit(categories=[cat], total_required_credits=6), rows).passed
    wrong = {**cat, "amount_metric": category_metric("semester_hours")}
    assert not check(explicit(categories=[wrong], total_required_credits=6), rows).passed
    missing = {**cat, "amount_metric": None}
    assert not check(explicit(categories=[missing], total_required_credits=6), rows).passed
    assert not check(explicit(categories=[cat], total_required_credits=6),
                     {**rows, "B": fact(6, None)}).passed


def test_explicit_category_scope_and_bound_provenance_validation():
    cat = variable_category(min_credits=4, amount_metric=category_metric())
    with pytest.raises(ValidationError):
        explicit(categories=[cat], total_metric=None)
    for amount_metric in [
        {**category_metric(), "source_ids": []},
        {**category_metric(), "scope": SCOPE.model_copy(update={"tcid": "other"}).model_dump()},
        {**category_metric(), "metric": "credits"},
    ]:
        with pytest.raises(ValidationError):
            explicit(categories=[{**cat, "amount_metric": amount_metric}])
    for value in ["4", True, -1, float("nan")]:
        with pytest.raises(ValidationError):
            explicit(categories=[{**cat, "min_credits": value}])
    with pytest.raises(ValidationError):
        explicit(categories=[variable_category(amount_metric=category_metric())])


def test_actual_gate_refuses_unverified_constraints_offerings_overlap_and_budget():
    rows = {"M": fact(4, 4), "A": fact(2, 2), "B": fact(6, 4)}
    cat = variable_category()
    spec = explicit(categories=[cat], total_required_credits=6)
    no_attestation = {**spec.total_metric.model_dump(), "constraints_complete": False}
    assert not check(explicit(categories=[cat], total_metric=no_attestation, total_required_credits=6), rows).passed
    assert not check(spec, {**rows, "B": raw_fact(6, 4)}).passed
    assert not check(explicit(categories=[cat, {**cat, "category_id": "other"}]), rows).passed
    for patch in [
        {"group_minimums": {"g": 1}},
        {"general_requirement": {}},
        {"course_rules": [{"rule_id": "mut", "kind": "mutually_exclusive", "course_ids": ["A", "B"],
                           "source_ids": ["a"], "enforced_by": "none", "note": "unmodeled"}]},
        {"known_gaps": [{"gap_id": "g", "description": "missing", "source_ids": ["s"]}]},
    ]:
        assert not check(explicit(categories=[cat], total_required_credits=6, **patch), rows).passed
    ids = [f"F{i}" for i in range(18)]
    large_rows = {**rows, **{cid: fact(2, 2) for cid in ids}}
    large_spec = explicit(categories=[variable_category(course_ids=ids, min_courses=0, max_courses=18)],
                          total_required_credits=6)
    result = check(large_spec, large_rows)
    assert not result.passed
    assert result.problems == ["explicit semester_hours: exact feasibility search budget exceeded"]


def test_explicit_category_metric_roundtrip_and_no_legacy_nulls(tmp_path):
    cat = variable_category(min_credits=4, amount_metric=category_metric())
    path = tmp_path / "spec.json"
    spec = explicit(categories=[cat])
    write_spec(spec, path)
    assert DegreeSpec.model_validate_json(path.read_text()) == spec
    assert not check_board_carries_requirements(spec).passed
    with pytest.raises(ValueError, match="explicit total metric cannot reach"):
        spec_to_program(spec)
    write_spec(legacy_spec(), path)
    assert '"amount_metric"' not in path.read_text()
