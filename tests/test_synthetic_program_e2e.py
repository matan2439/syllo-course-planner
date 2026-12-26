"""One synthetic degree crossing every generic layer, data only.

The fixture (tests/fixtures/synthetic_program_e2e.json) is a program that
exists nowhere in data/config or code: a registry entry, a spec with grouped
min/max categories (incl. a cap-only one), a group minimum, an unverified
general requirement and two course rules, plus its official-facts snapshot.
This file proves the Python half of the chain — registry validation,
spec -> program emission, onboarding, every live-gate consistency check and
the real board build (early/main windows) — and pins the built main board
to tests/fixtures/synthetic_program_board.json, which
tests/api/synthetic_program_e2e.test.ts then feeds through the TypeScript
half (registry parse, placeholders, planner model/goals/validation, rule
evaluator). If the builder's output shape changes, this pin fails first:
regenerate the board fixture from this same build and re-check the TS half.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import degree  # noqa: E402
from app.analysis.board_audit import audit_board  # noqa: E402
from app.degrees import registry, spec as spec_mod  # noqa: E402
from app.degrees.checks import (  # noqa: E402
    check_board_carries_requirements,
    check_courses_known,
    check_degree_length,
    check_double_counting,
    check_known_gaps,
    check_mandatory_offered,
    check_plannable,
    check_rules_enforced,
    check_totals,
)
from app.degrees.facts import program_view  # noqa: E402
from app.degrees.onboarding import onboarding_report  # noqa: E402
from app.degrees.spec import DegreeSpec, resolve_spec_path, spec_to_program, write_spec  # noqa: E402

FIXTURE = json.loads((ROOT / "tests/fixtures/synthetic_program_e2e.json").read_text(encoding="utf-8"))
BOARD_FIXTURE = json.loads(
    (ROOT / "tests/fixtures/synthetic_program_board.json").read_text(encoding="utf-8"))
ENTRY = FIXTURE["registry_entry"]
SPEC = DegreeSpec.model_validate(FIXTURE["spec"])
FACTS = program_view(FIXTURE["facts"], ENTRY["sourceIds"]["tcid"])


def test_registry_entry_validates_and_onboards_from_data_alone(tmp_path):
    registry_file = tmp_path / "programs.json"
    registry_file.write_text(json.dumps({"programs": [ENTRY]}, ensure_ascii=False), encoding="utf-8")
    (entry,) = registry.load_registry(registry_file)
    assert entry.id == "synthetic_degree_2027" and entry.status == "draft"

    items = onboarding_report(entry, SPEC, has_evidence=True, has_board=True, has_early_board=True)
    assert {i.key: i.done for i in items} == {
        "registry": True, "quota": True, "mandatory": True, "categories": True,
        "general_requirement": True, "rules": True, "evidence": True,
        "known_gaps": True, "boards": True, "live_gate": False}  # draft until publish
    categories = next(i for i in items if i.key == "categories")
    assert "capped=['alpha', 'beta']" in categories.detail
    # Every coverage claim names a real spec home.
    for coverage in SPEC.coverage.values():
        for target in coverage.targets:
            assert resolve_spec_path(SPEC, target), target


def test_spec_to_program_carries_every_requirement():
    program = spec_to_program(SPEC)
    assert program["program_id"] == ENTRY["id"]
    assert program["total_required_hours"] == 24
    reqs = program["requirements"]
    assert reqs["group_minimums"] == {"foundation": 2}
    cats = {c["category_id"]: c for c in reqs["elective_categories"]}
    assert cats["alpha"] == {"category_id": "alpha", "name_he": "אלפא", "min_courses": 1,
                             "min_credits": 3, "max_courses": 2, "max_credits": 7,
                             "group": "foundation", "course_ids": ["0599-3101", "0599-3102"]}
    # Cap-only category: no minimum, caps and group still emitted.
    assert cats["beta"]["min_courses"] == 0
    assert (cats["beta"]["max_courses"], cats["beta"]["max_credits"], cats["beta"]["group"]) == (1, 2, "foundation")
    assert cats["gamma"]["min_credits"] == 2 and "group" not in cats["gamma"]
    # General requirement rides its own key; credits_required stays spec-only.
    general = reqs["general_requirements"]
    assert general["min_courses"] == 2 and general["needs_review"] is True
    assert "credits_required" not in general
    # ui.validate_course_rules carries the spec rules onto the program/board.
    assert [r["rule_id"] for r in program["course_rules"]] == ["excl-gamma", "distinct-foundation"]


def test_every_live_gate_consistency_check_passes():
    checks = [
        check_courses_known(SPEC, FACTS),
        check_double_counting(SPEC),
        check_degree_length(SPEC),
        check_mandatory_offered(SPEC, FACTS),
        check_totals(SPEC, FACTS),
        check_rules_enforced(SPEC),
        check_known_gaps(SPEC),
        check_board_carries_requirements(SPEC),
    ]
    assert [(c.name, c.problems) for c in checks if not c.passed] == []


def test_build_crosses_early_main_windows_and_pins_the_ts_board(tmp_path, monkeypatch):
    registry_file = tmp_path / "programs.json"
    registry_file.write_text(json.dumps({"programs": [ENTRY]}, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(registry, "DEFAULT_PATH", registry_file)
    monkeypatch.setattr(spec_mod, "DEGREES_DIR", tmp_path / "degrees")
    # The pinned board must not depend on a developer's ignored local course
    # database: with a DB present, grade-source state can differ from CI.
    monkeypatch.setattr(degree, "DB_PATH", tmp_path / "missing.sqlite")
    monkeypatch.delenv("GRADE_STATS_SOURCE_URL", raising=False)
    entry = registry.get_program(ENTRY["id"])
    write_spec(SPEC, spec_mod.spec_path(entry))
    out = tmp_path / "out"
    facts_file = out / "official" / "tau_course_facts_2026.json"
    facts_file.parent.mkdir(parents=True)
    facts_file.write_text(json.dumps(FIXTURE["facts"], ensure_ascii=False), encoding="utf-8")

    assert degree.main(["build", "--program", entry.id, "--offline", "--out-dir", str(out)]) == 0
    paths = degree.board_paths(entry, out)
    boards = {key: json.loads(paths[key].read_text(encoding="utf-8"))
              for key in ("semester_board", "board", "early_years")}
    for key, board in boards.items():
        assert [i for i in audit_board(board) if i.level == "error"] == [], key
        assert check_plannable(board).passed, key

    def placed(board):
        return {c["course_id"]: s["semester_id"]
                for s in board["semesters"] for c in s.get("courses", [])}

    # Early window = Years 1-2, main board = Years 3..degree_years.
    assert [s["semester_id"] for s in boards["early_years"]["semesters"]] == [
        "year_1_semester_a", "year_1_semester_b", "year_2_semester_a", "year_2_semester_b"]
    assert placed(boards["early_years"]) == {
        "0599-1001": "year_1_semester_a", "0599-2001": "year_2_semester_b"}
    main = boards["board"]
    assert [s["semester_id"] for s in main["semesters"]] == [
        "year_3_semester_a", "year_3_semester_b", "year_4_semester_a", "year_4_semester_b"]
    assert placed(main) == {"0599-3001": "year_3_semester_a", "0599-4001": "year_4_semester_b"}

    meta = main["metadata"]
    cats = {c["category_id"]: c for c in meta["program_requirements_categories"]["categories"]}
    assert list(cats) == ["alpha", "beta", "gamma", "shaar_ruach"]
    assert meta["program_requirements_categories"]["group_minimums"] == {"foundation": 2}
    assert meta["program_requirements_categories"]["total_required_hours"] == 24
    assert (cats["alpha"]["min_credits"], cats["alpha"]["max_courses"], cats["alpha"]["max_credits"]) == (3, 2, 7)
    assert (cats["beta"]["min_courses"], cats["beta"]["max_courses"]) == (0, 1)
    # Unverified general pool ships empty (never another faculty's catalog);
    # the category and its minimum ship, so TS placeholders carry the quota.
    repo = {c["course_id"]: c for c in meta["program_repository_courses"]}
    assert set(repo) == {"0599-3101", "0599-3102", "0599-3201",
                         "0599-3202", "0599-3301", "0599-3302"}
    assert cats["shaar_ruach"]["min_courses"] == 2 and cats["shaar_ruach"]["needs_review"] is True
    # Both spec rules reach the main board; the early window keeps only the
    # placement rule (the distinct-categories minimum is degree completeness).
    assert [r["rule_id"] for r in meta["degree_rules"]] == ["excl-gamma", "distinct-foundation"]
    assert [r["rule_id"] for r in boards["early_years"]["metadata"]["degree_rules"]] == ["excl-gamma"]

    # The exact board the TypeScript half consumes.
    assert main == BOARD_FIXTURE
