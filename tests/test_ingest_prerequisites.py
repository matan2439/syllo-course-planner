"""Generic prerequisite ingest: spec-universe coverage + incremental preserve.

The ingest must cover a program's whole spec universe (mandatory + categories
+ general requirement), not only the courses its boards carry today -- CS's
שאר רוח pool ships empty while needs_review, so board-only ingest left
28/52 general courses (and every mandatory course, before its boards
existed in BOARDS) without a prerequisite record. Adding a program must also
never rewrite another program's committed records: incremental runs preserve
existing records verbatim, unioning only board attribution.
"""
import json
from pathlib import Path

from scripts.ingest_prerequisites import (
    BOARDS,
    preserve_existing,
    supported_courses,
)

ROOT = Path(__file__).resolve().parent.parent


def _universe(base):
    spec = json.loads(
        (ROOT / "data" / "degrees" / "tau" / base / "2027" / "spec.json")
        .read_text(encoding="utf-8"))
    ids = {m["course_id"] for m in spec["mandatory_courses"]}
    for category in spec["categories"]:
        ids |= set(category["course_ids"])
    ids |= set(spec["general_requirement"]["course_ids"])
    return ids


def test_supported_courses_cover_every_supported_program_universe():
    courses = supported_courses()
    for base in ("mechanical_engineering", "electrical_engineering",
                 "computer_science", "industrial_engineering"):
        universe = _universe(base)
        program_boards = {f"{base}_2027", f"{base}_years_1_2_2027"}
        assert program_boards <= set(BOARDS)
        attributed = {cid for cid, entry in courses.items()
                      if program_boards & set(entry["boards"])}
        assert attributed == universe, (
            f"{base}: universe {len(universe)} vs attributed {len(attributed)}; "
            f"missing={sorted(universe - attributed)}, "
            f"extra={sorted(attributed - universe)}"
        )


def test_cs_general_pool_courses_are_attributed_to_the_main_board():
    """The 52 שאר רוח courses are on no CS board (empty pool, needs_review);
    they still belong to the program, so the main board carries attribution."""
    courses = supported_courses()
    spec = json.loads(
        (ROOT / "data" / "degrees" / "tau" / "computer_science" / "2027"
         / "spec.json").read_text(encoding="utf-8"))
    for cid in spec["general_requirement"]["course_ids"]:
        assert "computer_science_2027" in courses[cid]["boards"], cid


def test_preserve_existing_keeps_record_verbatim_and_unions_boards():
    existing = {
        "name_he": "קורס",
        "boards": ["mechanical_engineering_2027"],
        "status": "verified",
        "expression": {"course": "0542-0001"},
        "fetched_at": "2026-11-13",
        "content_hash": "abc",
    }
    fresh = {"name_he": None,
             "boards": ["computer_science_2027", "mechanical_engineering_2027"],
             "status": "assumed_none_no_syllabus", "expression": None}
    merged = preserve_existing(fresh, existing)
    assert merged["status"] == "verified"
    assert merged["expression"] == {"course": "0542-0001"}
    assert merged["fetched_at"] == "2026-11-13"
    assert merged["boards"] == [
        "computer_science_2027", "mechanical_engineering_2027"]
    assert preserve_existing(fresh, None) is fresh
