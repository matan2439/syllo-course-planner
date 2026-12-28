"""Exact source-scoped data survives the real offline early-window pipeline."""
import hashlib
import json
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import degree
import build_early_years_board as early
import refresh_course_data as rcd
from app.analysis.semester_board import official_offerings
from app.degrees.curation import apply_curation, curation_path, load_curation
from app.degrees.facts import load_program_facts
from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path

CASES = [
    ("mechanical_engineering_2027", {"0542-1510": "A", "0542-1810": "B", "0542-1820": "B",
                                     "0509-1624": "A", "0509-1646": "A", "0542-1821": "A",
                                     "0509-1645": "B", "0509-1647": "B", "0509-2844": "A"}),
    ("electrical_engineering_2027", {"0509-1118": "A", "0509-1724": "A", "0509-2801": "A",
                                    "0509-2843": "A", "0509-1820": "A", "0509-1117": "A",
                                    "0509-1746": "A", "0509-1745": "B", "0509-2844": "A"}),
]
FIELDS = ("syllabus_assessment_he", "syllabus_assessment_scope", "syllabus_source_url",
          "syllabus_url", "syllabus_links")


def placed(board):
    return {c["course_id"]: (s["semester_id"], c) for s in board["semesters"] for c in s["courses"]}


@pytest.mark.parametrize("program_id,verified", CASES)
def test_scope_survives_actual_early_build(tmp_path, program_id, verified):
    entry = get_program(program_id)
    spec_file = spec_path(entry)
    spec = load_spec(spec_file)
    facts = load_program_facts(entry.source_year, entry.source_ids["tcid"])
    committed = degree.board_paths(entry)
    previous = committed["early_years"].read_text(encoding="utf-8")
    shutil.copyfile(committed["board"], tmp_path / committed["board"].name)
    spec_rows = degree.early_mandatory_from_spec(spec, 1, facts, entry.source_year,
                                                 degree.evidence_course_names(entry))
    native = not spec.legacy
    official_years = early.official_years_from_evidence(
        json.loads(spec_file.with_name("evidence.json").read_text(encoding="utf-8"))) if native else None
    path = early.build(entry.id, 1, entry.source_ids["tcid"], entry.source_year,
                       boards_dir=tmp_path, out_dir=tmp_path, offline=True,
                       offerings=official_offerings(facts), mandatory=spec_rows if native else None,
                       fallback_mandatory=None if native else spec_rows, official_years=official_years)
    board = json.loads(path.read_text(encoding="utf-8"))
    rcd.apply_syllabus_assessment(board, facts)
    apply_curation(board, load_curation(curation_path(spec_file)), "early_years")
    degree.preserve_enrichment(board, json.loads(previous))
    degree.apply_offering_windows(board)
    degree.write_board(path, board, previous, keep_timestamps=True)
    if native:  # EE seeded rebuild is exact; do not force unrelated legacy ME drift into this patch.
        assert path.read_bytes() == committed["early_years"].read_bytes()
    old, new = placed(json.loads(previous)), placed(json.loads(path.read_text(encoding="utf-8")))
    for cid, term in verified.items():
        old_sem, old_course = old[cid]
        new_sem, rebuilt = new[cid]
        assert old_sem == new_sem and old_sem.endswith("_" + term.lower())
        assert all(old_course[key] == rebuilt[key] for key in FIELDS)
        assert rebuilt["syllabus_assessment_scope"] == {"academic_year": 2026, "semester": term, "group": "01"}
        assert rebuilt["syllabus_source_url"] == (
            "https://ims.tau.ac.il/Tal/Syllabus/Syllabus_L.aspx?course="
            + cid.replace("-", "") + "01&year=2026")
        assert rebuilt["syllabus_source_url"] == rebuilt["syllabus_url"]
        assert rebuilt["syllabus_links"] == [rebuilt["syllabus_url"]]
        assert "קבוצה 01 בלבד" in rebuilt["syllabus_assessment_he"]
        assert "משקל הציון ושאר הקבוצות לא אומתו" in rebuilt["syllabus_assessment_he"]
        assert rebuilt.get("assessment_type") is None  # no new global classification
    if native:
        # Group 01 is published in A, but this early board places the course in B.
        # Do not restore the old unqualified overlay or infer B from A.
        assert old["0512-3561"][0].endswith("_b")
        assert not new["0512-3561"][1].get("syllabus_assessment_he")
        assert not new["0512-3561"][1].get("syllabus_assessment_scope")
        # Published A source cannot stand in for an early-board B placement.
        for cid in ("0509-1747", "0509-1829"):
            assert old[cid][0].endswith("_b")
            assert not new[cid][1].get("syllabus_assessment_he")
            assert not new[cid][1].get("syllabus_assessment_scope")


def test_old_ee_enrichment_is_preserved_for_scope_review_not_silently_applied():
    path = ROOT / "data/degrees/tau/electrical_engineering/2027/curation_pending_scope_review.json"
    assert hashlib.sha256(path.read_bytes()).hexdigest() == "72bbdb5efa4cedbdcfef37e53999fef957828674ba7e6afe9d0f389f5aec62a4"
    archived = json.loads(path.read_text(encoding="utf-8"))
    assert len(archived) == 198 and len({e["course_id"] for e in archived}) == 18
    active = load_curation(path.with_name("curation.json"))
    expected = set(CASES[1][1])
    assert {e["course_id"] for e in active} == expected
    assert all(e["field"] in FIELDS for e in active)
