"""One-way category substitution in board category accounting (CS core -> elective).

TAU CS (rama 9/12/13): a core course may always be taken instead of a CS
elective, never the reverse. Surplus core courses beyond the core minimums
(3 courses / 12 ש"ס) count toward the elective minimums (3 / 9 ש"ס), with
the allocation that best satisfies the elective minimums.
"""
from app.analysis.program_requirements import (
    category_substitution_rules,
    get_program_categories_for_frontend,
    validate_program_plan,
)

CORE = [("0368-3030", 4), ("0368-3049", 4), ("0368-3065", 4),
        ("0368-3075", 3), ("0368-3077", 3), ("0368-3080", 3)]
ELECTIVE = [("0368-3058", 3), ("0368-3076", 3), ("0368-3087", 3),
            ("0368-3090", 3), ("0368-3091", 3), ("0368-3092", 3)]
HOURS = dict(CORE + ELECTIVE)

PROGRAM = {
    "total_required_hours": 128,
    "requirements": {"elective_categories": [
        {"category_id": "cs_core", "name_he": "core", "min_courses": 3,
         "min_credits": 12, "course_ids": [c for c, _ in CORE]},
        {"category_id": "cs_elective", "name_he": "elective", "min_courses": 3,
         "min_credits": 9, "course_ids": [c for c, _ in ELECTIVE]},
    ]},
    "course_rules": [{
        "rule_id": "core-substitutes-elective-one-way",
        "kind": "prerequisite_substitute",
        "course_ids": [c for c, _ in CORE],
        "params": {"from_category": "cs_core", "to_category": "cs_elective",
                   "one_way": True, "reverse_allowed": False},
        "enforced_by": "board",
    }],
}


def _validate(selected_ids):
    board = {"semesters": [{"semester_id": "year_3_semester_a", "courses": [
        {"course_id": cid, "weekly_hours": HOURS[cid]} for cid in selected_ids]}],
        "metadata": {"program_repository_courses": [
            {"course_id": cid, "weekly_hours": hours} for cid, hours in HOURS.items()]}}
    result = validate_program_plan(board, PROGRAM, [])
    return result, {r["category_id"]: r for r in result["category_results"]}


def test_surplus_core_satisfies_elective():
    # 3x4 retained for core (12 ש"ס); the three 3 ש"ס core courses are surplus.
    result, by_id = _validate([c for c, _ in CORE])
    elective = by_id["cs_elective"]
    assert elective["satisfied"] and elective["selected_count"] == 3
    assert elective["selected_credits"] == 9 and elective["missing_credits"] == 0
    assert elective["substituted_courses"] == ["0368-3075", "0368-3077", "0368-3080"]
    assert result["missing_required_categories"] == []


def test_allocation_retains_heavy_core_for_credit_minimum():
    # Core 3+3+3+4+4: retaining any 3 courses reaches at most 11 ש"ס, so four
    # must be retained; the best allocation retains 3+3+3+4 (13 ש"ס) and
    # leaves a 4 ש"ס course as the single surplus.
    selected = ["0368-3075", "0368-3077", "0368-3080", "0368-3030", "0368-3049",
                "0368-3058", "0368-3076"]
    _, by_id = _validate(selected)
    elective = by_id["cs_elective"]
    assert elective["satisfied"] and elective["substituted_count"] == 1
    assert elective["substituted_courses"][0] in ("0368-3030", "0368-3049")
    assert elective["selected_count"] == 3 and elective["selected_credits"] == 10


def test_no_surplus_when_core_needs_every_course():
    # Core 4+3+3+3 = 13 ש"ס over 4 courses; dropping any course breaks the
    # 12 ש"ס core minimum, so nothing substitutes.
    _, by_id = _validate(["0368-3030", "0368-3075", "0368-3077", "0368-3080"])
    elective = by_id["cs_elective"]
    assert not elective["satisfied"] and "substituted_courses" not in elective


def test_reverse_never_counts():
    # Elective surplus never satisfies core.
    result, by_id = _validate([c for c, _ in ELECTIVE] + ["0368-3030", "0368-3049"])
    assert not by_id["cs_core"]["satisfied"]
    assert "cs_core" in result["missing_required_categories"]
    assert "substituted_courses" not in by_id["cs_elective"]


def test_partial_substitution_reports_progress():
    _, by_id = _validate(["0368-3030", "0368-3049", "0368-3065", "0368-3075"])
    elective = by_id["cs_elective"]
    assert not elective["satisfied"]
    assert elective["selected_count"] == 1 and elective["selected_credits"] == 3
    assert elective["missing_count"] == 2 and elective["missing_credits"] == 6


def test_frontend_block_carries_substitution_only_when_recorded():
    block = get_program_categories_for_frontend(PROGRAM)
    assert block["category_substitutions"] == [{
        "rule_id": "core-substitutes-elective-one-way",
        "from_category": "cs_core", "to_category": "cs_elective"}]
    plain = {k: v for k, v in PROGRAM.items() if k != "course_rules"}
    assert "category_substitutions" not in get_program_categories_for_frontend(plain)
    assert category_substitution_rules(plain) == []
