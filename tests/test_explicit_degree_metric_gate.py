"""The existing totals checker gets an explicit, deliberately limited path."""
import pytest
from pydantic import ValidationError

from app.degrees.checks import check_board_carries_requirements, check_totals
from app.degrees.spec import DegreeSpec, spec_to_program, write_spec
from test_degree_metric_audit import SCOPE, fact, legacy_spec


def explicit(metric="semester_hours", **patch):
    data = legacy_spec().model_dump()
    data["total_metric"] = {
        "scope": SCOPE.model_dump(), "metric": metric,
        "comparison": "exact", "source_ids": ["fixture:rule"],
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
