"""Review-only BME source projection through the real early-board builder."""
import json

import pytest

from app.analysis.semester_board import build_semester_board, official_offerings
from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path, spec_to_program
from scripts.build_early_years_board import build, official_years_from_evidence
from scripts.degree import early_mandatory_from_spec, elective_courses_from_spec


@pytest.fixture()
def bme(tmp_path):
    entry = get_program("biomedical_engineering_2027")
    path = spec_path(entry)
    spec = load_spec(path)
    evidence = json.loads(path.with_name("evidence.json").read_text())
    facts, names = {}, {}
    # All fixtures are current committed official evidence, not a borrowed
    # degree or invented program. Missing weighted credit remains None.
    for i in evidence:
        cid = i.get("course_id")
        if not cid:
            continue
        if i["kind"] == "course_listing" and not i.get("cancelled"):
            data = i["data"]
            def num(x):
                return float(x) if x else None
            facts.setdefault(cid, {})["program"] = {
                "weekly_hours": num(data.get("shaotuni")),
                "credits": num(data.get("mishkal")),
            }
            names.setdefault(cid, i["raw_text"])
        if i["id"].startswith("tau:7623:2026:timetable:"):
            facts.setdefault(cid, {})["offering"] = {
                "status": "offered", "offered_semesters": i["data"]["semesters"],
                "url": i["source_url"],
            }

    program = spec_to_program(spec)
    program["program_name_he"] = entry.name_he
    program["elective_courses"] = elective_courses_from_spec(spec, facts, names)
    main_rows = early_mandatory_from_spec(spec, 3, facts, 2026, names)
    program["requirements"]["mandatory_courses"] = {
        "courses": main_rows, "course_ids": [r["course_id"] for r in main_rows],
    }
    offerings = official_offerings(facts)
    board = build_semester_board({"selected_courses": []}, program, start_year=3,
                                 offerings=offerings, shana=2026)
    path = tmp_path / f"{entry.id}.json"
    path.write_text(json.dumps(board, ensure_ascii=False))
    before = path.read_bytes()
    args = dict(program_id=entry.id, start_year=1, tcid="7623", shana=2026,
                boards_dir=tmp_path, out_dir=tmp_path, offline=True, offerings=offerings,
                mandatory=early_mandatory_from_spec(spec, 1, facts, 2026, names),
                official_years=official_years_from_evidence(evidence))
    return entry, spec, evidence, board, path, before, args


def test_actual_early_builder_detaches_one_mixed_year_course_not_46_late_rows(bme):
    entry, spec, evidence, main, path, before, args = bme
    regular = json.loads(build(**args).read_text())
    reviewed = json.loads(build(**args, review_evidence=evidence).read_text())
    key = "review_mixed_year_elective_discovery"
    assert key not in regular["metadata"]
    rows = reviewed["metadata"].pop(key)
    assert reviewed == regular  # no category, validation, placement or hash change
    assert path.read_bytes() == before  # main board untouched
    assert len(main["metadata"]["program_repository_courses"]) == 47
    assert not reviewed["metadata"]["program_repository_courses"]
    assert len(rows) == 1
    row = rows[0]
    assert row["canonical_degree_course"] == {
        "program_id": entry.id, "course_id": "0555-2910",
    }
    assert row["source_years_of_study"] == [1, 2, 3, 4]
    assert row["verified_catalog_semester_ids"] == [
        "year_1_semester_a", "year_1_semester_b", "year_2_semester_a", "year_2_semester_b",
    ]
    assert [(g["semester"], g["group"], g["prerequisite_course_ids"])
            for g in row["group_prerequisite_evidence"]] == [
                ("A", "01", ["0509-1820"]), ("B", "02", ["0509-1820"]),
            ]
    assert row["placeable_semester_ids"] == [] and not row["counts_in_window"]
    assert "degree_wide_atomic_claim_missing" in row["placement_blockers"]
    assert "student_prerequisite_eligibility_unverified" in row["placement_blockers"]
    rule = next(r for r in spec.course_rules if r.rule_id == "bme-creative-laboratory-early")
    assert rule.params["max_degree_elective_count"] == 1
    assert rule.params["accepted_equivalence_requires_confirmation"]
    assert rule.enforced_by == "none"
    assert next(r for r in spec.course_rules if r.rule_id == "bme-two-track-core-selection").enforced_by == "none"


def test_unverified_current_group_and_missing_prereq_never_open_placement(bme):
    _, _, evidence, _, _, _, args = bme
    revised = [i for i in evidence if i["id"] != "tau:ims:2026:0555-2910:group:02:B"]
    revised = [i for i in revised if i["id"] != "tau:ims:2026:0555-2910:syllabus:01:A"]
    board = json.loads(build(**args, review_evidence=revised).read_text())
    [row] = board["metadata"]["review_mixed_year_elective_discovery"]
    assert row["verified_catalog_semester_ids"] == ["year_1_semester_a", "year_2_semester_a"]
    assert row["group_prerequisite_evidence"][0]["prerequisite_course_ids"] is None
    assert row["placeable_semester_ids"] == []


def test_review_projection_rejects_nonisolated_output_and_wrong_year(bme):
    _, _, evidence, _, _, _, args = bme
    with pytest.raises(ValueError, match="draft-only"):
        build(**{**args, "out_dir": None}, review_evidence=evidence)
    with pytest.raises(ValueError, match="draft-only"):
        build(**{**args, "shana": 2025}, review_evidence=evidence)
