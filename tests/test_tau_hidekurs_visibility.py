"""Literal TAU visibility flag; parser-only regression over captured sources."""
import copy
import json
from pathlib import Path

import pytest

from app.parsing.tau_program_parser import parse_program_body

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def course_ids(result, bucket):
    return {c["course_id"] for c in result[bucket]}


def test_current_official_variant_rows_with_zero_are_visible():
    """Real 2026/27 Music-Tech rows, not inferred from single-major curricula."""
    fixtures = read(FIXTURES / "tau_hidekurs_current_variant_fixture.json")
    result = parse_program_body(fixtures["source_programs"]["8805"]["body"])
    assert course_ids(result, "mandatory_courses") == {"0542-1510", "0542-1821"}
    assert course_ids(result, "specialization_courses") == {"0842-1206"}
    assert all(c["allowed_semesters"] == ["year_1_semester_a"] for c in result["mandatory_courses"])


def test_current_official_hidden_row_is_not_reintroduced():
    """Both flags occur in one real current combined materials+chemistry section."""
    fixtures = read(FIXTURES / "tau_hidekurs_current_variant_fixture.json")
    result = parse_program_body(fixtures["source_programs"]["7844"]["body"])
    assert course_ids(result, "mandatory_courses") == {"0351-3311"}
    assert "0581-4371" not in course_ids(result, "mandatory_courses")


@pytest.mark.parametrize("ramaid,bucket", [
    ("1", "mandatory_courses"),
    ("23", "elective_core_courses"),
    ("5", "specialization_courses"),
])
@pytest.mark.parametrize("hidekurs,cancelled,expected", [
    ("", "0", True), ("0", "0", True), ("1", "0", False), ("0", "1", False),
])
def test_literal_hide_flag_across_parser_branches(ramaid, bucket, hidekurs, cancelled, expected):
    # Deliberate flag mutation on an existing real source row; tests all parser
    # branches independently of the captured current variant/combined fixtures.
    body = copy.deepcopy(read(FIXTURES / "tau_program_fixture.json")["data"]["results"]["body"])
    top = next(r for r in body[0]["rama"] if r["ramaid"] == ramaid)
    sub = next(r for r in top["rama"] if r.get("kurs"))
    row = sub["kurs"][0]
    course = row["kursshow"]
    row["hidekurs"] = hidekurs
    row["mevutal"] = cancelled
    # Keep only this captured branch/row, so another occurrence cannot mask a drop.
    sub["kurs"] = [row]
    top["rama"] = [sub]
    body[0]["rama"] = [top]
    assert (course in course_ids(parse_program_body(body), bucket)) is expected


@pytest.mark.parametrize("program,documented_excluded", [
    ("mechanical_engineering", set()),
    ("electrical_engineering", {"0512-4262", "0555-4000"}),
    ("computer_science", set()),
])
def test_existing_live_zero_flag_courses_are_not_lost(program, documented_excluded):
    """Committed resolved spec and both board windows already include visible zero flags.

    This is a current evidence check, not a regenerated board or a claim of personal
    eligibility. EE exceptions are independently documented not-offered courses.
    """
    source = ROOT / "data" / "degrees" / "tau" / program / "2027"
    evidence = read(source / "evidence.json")
    spec = read(source / "spec.json")
    ids = {item["course_id"] for item in evidence
           if item.get("kind") == "course_listing"
           and item.get("source_url") == "https://tochniot.tau.ac.il/graphql"
           and (item.get("data") or {}).get("hidekurs") == "0"
           and not item.get("cancelled")}
    spec_ids = {c["course_id"] for c in spec["mandatory_courses"]}
    spec_ids |= {cid for category in spec["categories"] for cid in category.get("course_ids", [])}
    spec_ids |= set(spec["general_requirement"].get("course_ids", []))
    board_ids = set()
    for filename in (f"{program}_2027.json", f"{program}_years_1_2_2027.json"):
        board = read(ROOT / "data" / "boards" / filename)
        board_ids |= {c["course_id"] for s in board["semesters"] for c in s["courses"]}
        board_ids |= {c["course_id"] for c in board["metadata"].get("program_repository_courses", [])}
    not_offered = {item["course_id"] for item in evidence
                   if item.get("kind") == "course_fact"
                   and (item.get("data") or {}).get("status") == "not_offered"}
    assert documented_excluded <= not_offered
    assert ids - spec_ids <= documented_excluded
    assert ids - board_ids <= documented_excluded
