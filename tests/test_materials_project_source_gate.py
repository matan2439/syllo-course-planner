"""End-to-end isolated current-Materials graduation gate, no hosted DB."""
import copy
import json
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import degree  # noqa: E402
from app.degrees.checks.materials_projects import check_materials_current_projects  # noqa: E402
from app.degrees.registry import get_program  # noqa: E402
from app.degrees.spec import load_spec, spec_path  # noqa: E402
from app.degrees.evidence import EvidenceItem  # noqa: E402
from app.degrees.facts import load_program_facts  # noqa: E402

ENTRY = get_program("materials_engineering_2027")
SPEC_PATH = spec_path(ENTRY)
SPEC = load_spec(SPEC_PATH)
FACTS = load_program_facts(2026, "7843", SPEC_PATH.with_name("draft_facts.json"))
EVIDENCE = [EvidenceItem.model_validate(x) for x in json.loads(SPEC_PATH.with_name("evidence.json").read_text())]


@pytest.fixture
def built(tmp_path, monkeypatch):
    out = tmp_path / "draft"
    facts_path = degree.build_facts_path(ENTRY, out)
    facts_path.parent.mkdir(parents=True)
    shutil.copyfile(SPEC_PATH.with_name("draft_facts.json"), facts_path)
    monkeypatch.setattr(degree, "DB_PATH", tmp_path / "local.sqlite")
    # No network, database isolated to temp path; review data stays isolated.
    paths = degree.build(ENTRY, out, offline=True)
    boards = {name: json.loads(path.read_text()) for name, path in paths.items() if name != "early_year_index"}
    return out, boards


def test_actual_isolated_build_and_cli_check_refuse_current_missing_projects(built, capsys):
    out, boards = built
    for board in boards.values():
        ids = {c["course_id"] for s in board["semesters"] for c in s["courses"]}
        ids |= {c["course_id"] for c in board.get("metadata", {}).get("program_repository_courses", [])}
        assert not ids & {"0581-4117", "0581-4118"}
    main = boards["board"]
    for cid, semester in [("0581-4122", "year_4_semester_a"), ("0581-4123", "year_4_semester_b")]:
        course = next(c for s in main["semesters"] if s["semester_id"] == semester
                      for c in s["courses"] if c["course_id"] == cid)
        assert course["offered_in_year"] is False
    run = degree.run_checks(ENTRY, live=False, offline=True, out_dir=out)
    gate = next(x for x in run.results if x.name == "materials_current_projects")
    assert not run.passed and not gate.passed
    assert len(gate.problems) == 2, gate.problems
    assert "0581-4122: year 4 semester A mandatory project" in gate.problems[0]
    assert "0581-4117 is not a verified substitute" in gate.problems[0]
    assert "0581-4123: year 4 semester B mandatory project" in gate.problems[1]
    assert "0581-4118 is not a verified substitute" in gate.problems[1]
    assert degree.main(["check", "--program", ENTRY.id, "--offline", "--out-dir", str(out)]) == 1
    assert "## materials_current_projects: FAIL" in capsys.readouterr().out
    assert (out / "reports" / f"degree_check_{ENTRY.id}.md").is_file()
    assert ENTRY.status == "draft" and not ENTRY.public_planner


def test_cancelled_globally_offered_predecessors_cannot_replace_current_projects(built):
    _, boards = built
    # The recorded current IMS source really says offered for the old IDs,
    # while the 7843 program listings explicitly cancel both.
    for cid in ("0581-4117", "0581-4118"):
        ims = next(i for i in EVIDENCE if i.id == f"tau:ims:2026:{cid}")
        assert ims.data["status"] == "offered"
        assert any(i.kind == "course_listing" and i.course_id == cid and i.cancelled for i in EVIDENCE)
    fake = SPEC.model_copy(deep=True)
    for m in fake.mandatory_courses:
        if m.course_id == "0581-4122":
            m.course_id = "0581-4117"
    changed = copy.deepcopy(boards)
    changed["board"]["metadata"]["program_repository_courses"].append({"course_id": "0581-4117", "offered_in_year": True})
    fake_facts = {**FACTS, "0581-4117": {"offering": {"status": "offered", "offered_semesters": ["A"]},
                                       "program": {"weekly_hours": 6, "credits": 6}, "timetable": ["A"]}}
    gate = check_materials_current_projects(ENTRY, fake, EVIDENCE, fake_facts, changed)
    assert not gate.passed
    assert any("0581-4117: cancelled in current TCID 7843" in p for p in gate.problems)
    assert any("0581-4122: active year 4 semester A mandatory project must remain" in p for p in gate.problems)
    assert any("board: cancelled 0581-4117 appears" in p for p in gate.problems)


def test_offering_flag_alone_cannot_pass_source_gate(built):
    _, boards = built
    fake_facts = copy.deepcopy(FACTS)
    for cid, term in [("0581-4122", "A"), ("0581-4123", "B")]:
        fake_facts[cid]["offering"] = {"status": "offered", "offered_semesters": [term]}
    gate = check_materials_current_projects(ENTRY, SPEC, EVIDENCE, fake_facts, boards)
    assert not gate.passed
    assert len(gate.problems) == 2
    assert all("IMS=not_offered" in p for p in gate.problems)


def test_missing_isolated_facts_never_fall_back_and_public_or_live_checks_refused(tmp_path):
    with pytest.raises(degree.DegreeCliError, match="no shared facts fallback"):
        degree.build(ENTRY, tmp_path, offline=True)
    with pytest.raises(degree.DegreeCliError, match="no shared facts fallback"):
        degree.run_checks(ENTRY, live=False, offline=True, out_dir=tmp_path)
    with pytest.raises(degree.DegreeCliError, match="offline-only"):
        degree.run_checks(ENTRY, live=True, offline=False, out_dir=tmp_path)
    with pytest.raises(degree.DegreeCliError, match="nonpublic drafts"):
        degree.run_checks(get_program("mechanical_engineering_2027"), live=False, offline=True, out_dir=tmp_path)
