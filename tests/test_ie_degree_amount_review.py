"""Actual hidden IE evidence and emitters; no activation or course edits."""
import copy
import json
from pathlib import Path

from app.analysis.program_requirements import get_program_categories_for_frontend, validate_program_plan
from app.degrees.facts import load_program_facts
from app.degrees.spec import load_spec, spec_to_program
from app.degrees.registry import get_program

ROOT = Path(__file__).resolve().parents[1]
ID = "industrial_engineering_2027"
SPEC = ROOT / "data/degrees/tau/industrial_engineering/2027/spec.json"


def test_ie_source_amounts_match_current_cohort_facts_and_listing_evidence():
    spec = load_spec(SPEC)
    entry = get_program(ID)
    assert entry.status != "live"
    review = spec.degree_amount_review
    assert review.scope.tcid == str(entry.source_ids["tcid"]) == "8913"
    assert review.scope.source_year == entry.source_year == 2026
    evidence = {e["id"]: e for e in json.loads(SPEC.with_name("evidence.json").read_text())}
    assert all(source in evidence for source in review.degree_source_ids + review.mandatory_source_ids)
    summary = evidence[review.degree_source_ids[0]]["raw_text"]
    assert "182 שעות" in summary and "152" in summary
    listing = {}
    for source in review.mandatory_source_ids:
        row = evidence[source]
        if row["kind"] != "course_listing":
            continue
        amounts = (float(row["data"]["shaotuni"]), float(row["data"]["mishkal"]))
        assert row["course_id"] not in listing or listing[row["course_id"]] == amounts
        listing[row["course_id"]] = amounts
    ids = {m.course_id for m in spec.mandatory_courses}
    assert set(listing) == ids and len(ids) == 38
    facts = load_program_facts(2026, "8913")
    assert all((facts[c]["program"]["weekly_hours"], facts[c]["program"]["credits"]) == listing[c] for c in ids)
    assert sum(x[0] for x in listing.values()) == review.listed_mandatory_semester_hours == 154
    assert sum(x[1] for x in listing.values()) == review.listed_mandatory_weighted_credits == 144
    assert review.reported_degree_semester_hours == 182
    assert review.reported_mandatory_semester_hours == 152
    assert review.degree_weighted_credit_quota is None and review.status == "needs_review"


def test_ie_actual_emitters_and_hidden_board_snapshots_never_certify():
    program = spec_to_program(load_spec(SPEC))
    review = get_program_categories_for_frontend(program)["degree_amount_review"]
    assert review == program["degree_amount_review"]
    for filename in ("boards/industrial_engineering_2027.json", "boards/industrial_engineering_years_1_2_2027.json",
                     "parsed_json/industrial_engineering_semester_board_2027.json"):
        raw = json.loads((ROOT / "data" / filename).read_text())
        before = copy.deepcopy(raw["semesters"])
        meta = raw["metadata"]
        assert meta["program_requirements_categories"]["degree_amount_review"] == review
        assert meta["program_requirements_validation"]["degree_amount_review"] == review
        assert meta["program_requirements_validation"]["valid"] is False
        computed = validate_program_plan(raw, program, [])
        assert computed["valid"] is False and computed["degree_amount_review"] == review
        assert raw["semesters"] == before
    # Even a complete otherwise-empty numeric problem cannot certify unresolved source totals.
    empty = {"requirements": {}, "total_required_hours": 0}
    assert validate_program_plan({"semesters": []}, empty, [])["valid"]
    assert not validate_program_plan({"semesters": []}, {**empty, "degree_amount_review": review}, [])["valid"]


def test_live_default_boards_do_not_receive_review_marker():
    for name in ("mechanical_engineering", "electrical_engineering", "computer_science"):
        for tail in ("2027", "years_1_2_2027"):
            board = json.loads((ROOT / "data/boards" / f"{name}_{tail}.json").read_text())
            assert "degree_amount_review" not in board["metadata"]["program_requirements_categories"]
            assert "degree_amount_review" not in board["metadata"]["program_requirements_validation"]
