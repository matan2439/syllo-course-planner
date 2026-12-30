"""Integrity of the committed boards against the official current-year facts snapshot."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from app.degrees.facts import load_program_facts  # noqa: E402
from app.degrees.registry import get_program  # noqa: E402
from refresh_course_data import (  # noqa: E402
    board_courses, compare, program_boards, resolve_offering, semesters_from_groups, timetable_semesters,
)

ME = get_program("mechanical_engineering_2027")
ACADEMIC_YEAR, PROGRAM_TCID = ME.source_year, ME.source_ids["tcid"]
BOARDS = program_boards(ME)
FACTS = load_program_facts(ACADEMIC_YEAR, PROGRAM_TCID)


def test_semester_label_mapping():
    assert semesters_from_groups(["א'", "א'"]) == ["A"]
    assert semesters_from_groups(["ב'", "א'"]) == ["A", "B"]
    assert semesters_from_groups(["שנתי"]) == ["A", "B"]
    assert semesters_from_groups([None, "קיץ"]) == []



def test_timetable_semkvutza_mapping():
    kurs = lambda *sems: {"kvutza": [{"semkvutza": s} for s in sems]}
    assert timetable_semesters(kurs("20261", "20261")) == ["A"]
    assert timetable_semesters(kurs("20262")) == ["B"]
    assert timetable_semesters(kurs("20260")) == ["A", "B"]
    assert timetable_semesters(kurs("20261", "20262")) == ["A", "B"]
    assert timetable_semesters({"kvutza": []}) == []


def test_program_timetable_beats_ims():
    ims = {"status": "offered", "offered_semesters": ["A"], "url": "ims"}
    assert resolve_offering(ims, ["A", "B"], 2026, "8715")["offered_semesters"] == ["A", "B"]
    assert resolve_offering(ims, ["A", "B"], 2026, "8715")["source"] == "program_timetable"
    assert resolve_offering(ims, None, 2026, "8715")["source"] == "ims"


def test_boards_match_official_facts():
    for path in BOARDS:
        board = json.loads(path.read_text(encoding="utf-8"))
        rows = [r for r in compare(board, FACTS, ACADEMIC_YEAR) if r["field"] != "timetable_vs_ims"]
        assert rows == [], path.name


def test_not_offered_courses_have_no_legal_semester():
    for path in BOARDS:
        board = json.loads(path.read_text(encoding="utf-8"))
        for loc, c in board_courses(board):
            if c.get("offered_in_year") is False:
                assert loc == "pool", c["course_id"]
                assert not c.get("offered_semesters"), c["course_id"]
                assert not c.get("effective_allowed_semesters"), c["course_id"]


def test_cs_annual_research_workshop_links_are_scoped_and_regeneration_safe():
    from refresh_course_data import apply, SCHEDULE_URL

    cs = get_program("computer_science_2027")
    course_id = "0368-3569"
    exact = "https://ims.tau.ac.il/tal/kr/Drishot_L.aspx?kurs=03683569&kv=03&sem=20260"
    for path in program_boards(cs):
        board = json.loads(path.read_text(encoding="utf-8"))
        records = [c for _, c in board_courses(board) if c["course_id"] == course_id]
        assert records
        assert all(c["prerequisites_url"] == exact for c in records)
        for c in records:
            c["prerequisites_url"] = exact.replace("20260", "20261")
        facts = load_program_facts(cs.source_year, cs.source_ids["tcid"])
        apply(board, {course_id: facts[course_id]}, cs.source_year)
        assert all(c["prerequisites_url"] == exact for c in records)
        assert all(c["offered_semesters"] == ["A", "B"] for c in records)
        # An unrelated program timetable must not inherit this CS exception.
        other = dict(facts[course_id])
        other["offering"] = {**other["offering"], "url": SCHEDULE_URL.format(year=2026, tcid="8031")}
        apply(board, {course_id: other}, cs.source_year)
        assert all(c["prerequisites_url"] == exact.replace("20260", "20261") for c in records)
