"""Pin the official Materials slice and the blockers which prevent launch."""
import json

from app.degrees.checks import (
    check_board_carries_requirements, check_courses_known, check_coverage,
    check_double_counting, check_degree_length, check_known_gaps,
    check_mandatory_offered, check_totals,
)
from app.degrees.evidence import EvidenceItem
from app.degrees.facts import load_program_facts
from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path

ENTRY = get_program("materials_engineering_2027")
SPEC_PATH = spec_path(ENTRY)
SPEC = load_spec(SPEC_PATH)
FACTS = load_program_facts(2026, "7843", SPEC_PATH.with_name("draft_facts.json"))


def test_materials_is_current_source_but_not_public():
    assert ENTRY.status == "draft"
    assert ENTRY.source_year == 2026
    assert ENTRY.source_ids["tcid"] == "7843"
    assert SPEC.degree_years == 4
    assert SPEC.total_required_credits == 178
    assert SPEC.general_requirement["needs_review"]
    assert SPEC.general_requirement["credits_required"] == 6
    assert SPEC.general_requirement["course_ids"] == []


def test_all_evidence_accounted_and_draft_gate_blocks():
    evidence = [EvidenceItem.model_validate(row) for row in json.loads(
        SPEC_PATH.with_name("evidence.json").read_text(encoding="utf-8"))]
    assert len(evidence) == 618
    assert check_coverage(evidence, SPEC).passed
    assert not check_known_gaps(SPEC).passed


def test_current_requirements_and_nested_electives():
    mandatory = {m.course_id for m in SPEC.mandatory_courses}
    assert len(mandatory) == 40
    assert {"0351-3311", "0581-4122", "0581-4123"} <= mandatory
    assert not mandatory & {"0581-4371", "0581-4311", "0581-4117", "0581-4118",
                            "0581-3132", "0581-3134"}
    categories = {c.category_id: c for c in SPEC.categories}
    electives = set(categories["professional_electives"].course_ids)
    assert len(electives) == 21
    assert set(categories["materials_electives"].course_ids) <= electives
    assert set(categories["project_research_prerequisite"].course_ids) == {"0581-4291"}
    assert "0581-4291" in electives
    assert set(categories["advanced_lab_choice"].course_ids) == {"0581-3132", "0581-3134"}
    assert categories["advanced_lab_choice"].min_courses == 1
    assert categories["advanced_lab_choice"].max_courses == 1
    assert check_double_counting(SPEC).passed


def test_scope_and_current_offering_gate_are_honest():
    assert len(FACTS) == 63
    assert sum(f["offering"]["status"] == "offered" for f in FACTS.values()) == 57
    assert check_courses_known(SPEC, FACTS).passed
    assert check_degree_length(SPEC).passed
    assert not check_totals(SPEC, FACTS).passed
    assert check_board_carries_requirements(SPEC).passed
    gate = check_mandatory_offered(SPEC, FACTS)
    assert not gate.passed
    assert set(gate.problems) == {"mandatory 0581-4122 is not offered",
                                  "mandatory 0581-4123 is not offered"}
    for cid in ("0581-4231", "0581-4321"):
        assert FACTS[cid]["offering"]["status"] == "not_offered"
    for cid in ("0581-3132", "0581-3134"):
        assert FACTS[cid]["offering"]["offered_semesters"] == ["A"]


def test_lab_rule_projects_exact_official_window_and_alternatives():
    from app.degrees.offering_windows import apply_offering_windows

    labs = ("0581-3132", "0581-3134")
    rules = [r.model_dump() for r in SPEC.course_rules if r.rule_id.startswith("advanced-lab-window-")]
    assert len(rules) == 2
    assert {tuple(r["course_ids"]) for r in rules} == {(cid,) for cid in labs}
    assert all(r["enforced_by"] == "evaluator" and r["params"] == {"semesters": [7]}
               for r in rules)
    for years, expected in [((3, 4), ["year_4_semester_a"]), ((1, 2), [])]:
        board = {"semesters": [{"semester_id": f"year_{y}_semester_{half}"}
                                for y in years for half in ("a", "b")],
                 "metadata": {"degree_rules": rules, "program_repository_courses": [
                     {"course_id": cid,
                      "offering_source_confidence": "high",
                      "offered_in_year": FACTS[cid]["offering"]["status"] == "offered",
                      "offered_semesters": FACTS[cid]["offering"]["offered_semesters"]}
                     for cid in labs]}}
        apply_offering_windows(board)
        for row in board["metadata"]["program_repository_courses"]:
            assert row["offering_window_semesters"] == expected
            assert row["effective_allowed_semesters"] == expected


def test_current_energy_replacement_is_not_historical_credit_grant():
    current = next(m for m in SPEC.mandatory_courses if m.course_id == "0351-3311")
    assert (current.year, current.semester) == (3, "A")
    assert FACTS[current.course_id]["offering"]["offered_semesters"] == ["A"]
    assert "0581-4371" not in FACTS
    rule = next(r for r in SPEC.course_rules if r.rule_id == "energy-2026-replacement")
    assert rule.enforced_by == "none"  # equivalent_to cannot grant replacement credit
    assert any(g.gap_id == "elective-range-and-corrosion-replacement" for g in SPEC.known_gaps)
