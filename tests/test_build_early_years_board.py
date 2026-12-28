"""The Years 1–2 board is derived from the official program structure, never hand-listed."""
import json
from pathlib import Path

from scripts.build_early_years_board import (
    mandatory_specs, official_years_by_course, official_years_from_evidence,
    title_half, title_years, window_categories, window_rules,
)

ROOT = Path(__file__).resolve().parent.parent
EARLY_BOARD = ROOT / "data" / "boards" / "mechanical_engineering_years_1_2_2027.json"


def test_preview_index_is_generated_from_built_boards_without_changing_standard(tmp_path):
    from scripts.build_early_years_board import write_early_year_index

    standard_path = ROOT / "data" / "config" / "early_year_courses.json"
    before = standard_path.read_bytes()
    standard = write_early_year_index(path=tmp_path / "standard.json")
    assert standard.read_bytes() == before
    preview = write_early_year_index(path=tmp_path / "preview.json", include_drafts=True)
    index = json.loads(preview.read_text(encoding="utf-8"))
    ee = "electrical_engineering_2027"
    # EE is live since 2026-12-28: its early courses are in the standard index.
    assert ee in json.loads(standard.read_text(encoding="utf-8"))
    board = json.loads((ROOT / "data" / "boards" / "electrical_engineering_years_1_2_2027.json").read_text(encoding="utf-8"))
    expected = [
        {"courseId": c["course_id"], "nameHe": c["name_he"],
         "semesterId": s["semester_id"], "weeklyHours": c.get("weekly_hours") or 0,
         **({"nameEn": c["name_en"]} if c.get("name_en") else {})}
        for s in board["semesters"] for c in s["courses"] if c.get("is_mandatory")
    ]
    assert len(expected) == 21
    assert index[ee] == expected
    assert preview.read_bytes() == (ROOT / "data" / "config" / "preview_early_year_courses.json").read_bytes()
    assert standard_path.read_bytes() == before


def section(title, subs):
    return {"teurrama": title, "rama": [{"teurrama": t, "kurs": [{"kursshow": c, "teurkurs": c, "shaotuni": "4", "mishkal": "3"} for c in ids]} for t, ids in subs]}


SECTIONS = [
    section("שנה א", [("סמסטר א", ["A1"]), ("סמסטר ב", ["B1"])]),
    section("שנה ב", [("סמסטר א", ["A2", "BOTH"]), ("סמסטר ב", ["BOTH"]), ("קורסי  שאר רוח", [])]),
    section("שנה ג", [("סמסטר א", ["C3"])]),
    section("שנים ג'+ד' קורסי ליבה", [("זורמים", ["CORE"])]),
]


def test_titles_parse_hebrew_years_and_halves():
    assert title_years("שנה א") == [1]
    assert title_years("שנים ג'+ד' קורסי ליבה/בחירה") == [3, 4]
    assert title_years("שנים ג+ד - קורסי  בחירה/התמחות") == [3, 4]
    assert title_years("קורסי שאר רוח") == []
    assert (title_half("סמסטר ב"), title_half("זורמים")) == ("b", None)


def test_mandatory_courses_come_from_the_window_years_only():
    specs = {s["course_id"]: s["allowed_semesters"] for s in mandatory_specs(SECTIONS, [1, 2])}
    assert specs == {
        "A1": ["year_1_semester_a"], "B1": ["year_1_semester_b"],
        "A2": ["year_2_semester_a"], "BOTH": ["year_2_semester_a", "year_2_semester_b"],
    }


def test_categories_confined_to_other_years_are_left_out():
    block = {"categories": [
        {"category_id": "core", "course_ids": ["CORE"]},
        {"category_id": "general", "course_ids": ["UNLISTED"]},
    ]}
    kept = window_categories(block, official_years_by_course(SECTIONS), [1, 2])
    assert [(c["category_id"], c["min_courses"]) for c in kept] == [("general", 0)]


def test_window_rules_keep_placement_local_and_in_window_cohort_rules():
    def rule(rule_id, kind, course_ids, params=None):
        return {"rule_id": rule_id, "kind": kind, "course_ids": course_ids,
                "params": params or {}}

    rules = [
        rule("excl", "mutually_exclusive", ["A", "B"]),
        rule("year", "year_restriction", ["A"], {"from_semester": 3}),
        rule("window", "offering_window", ["A"], {"semesters": [2, 3]}),
        # Cohort eligibility for a course placeable in the window rides,
        # with or without an explicit window intersecting years 1-2.
        rule("cohort-early", "cohort_restriction", ["A"], {"min_average": 85}),
        rule("cohort-years", "cohort_restriction", ["A"], {"cohort": "x", "years": [2]}),
        # A semester-5 cohort rule and an unplaceable course stay on main.
        rule("cohort-late", "cohort_restriction", ["A"], {"cohort": "x", "semesters": [5]}),
        rule("cohort-elsewhere", "cohort_restriction", ["Z"], {"min_average": 85}),
        # Degree-wide kinds never ride the early window.
        rule("core", "distinct_categories", ["A"], {"min_courses": 4}),
        rule("english", "language_requirement", [], {"language": "en", "min_courses": 2}),
        rule("load", "load_limit", [], {"min_load_fraction_without_approval": 0.75}),
        rule("duration", "study_duration", [], {"semesters": 8}),
        rule("prereq", "prerequisite_policy", [], {"prerequisite_may_be_concurrent": True}),
    ]
    kept = window_rules(rules, [1, 2], {"A", "B"})
    assert [r["rule_id"] for r in kept] == [
        "excl", "year", "window", "cohort-early", "cohort-years"]


def test_official_years_from_evidence_reads_listing_paths():
    items = [
        {"kind": "course_listing", "course_id": "TRACK",
         "path": ["שנה ג' - קורסי חובה", "קורסי מסלול"]},
        {"kind": "course_listing", "course_id": "LAB",
         "path": ["מעבדות מתקדמות  (שנים ג' - ד')"]},
        {"kind": "course_listing", "course_id": "EARLY",
         "path": ["שנה ב' - קורסי חובה", "קורס בחירה"]},
        {"kind": "course_listing", "course_id": "GONE", "cancelled": True,
         "path": ["שנה ד' - קורסי חובה"]},
        {"kind": "section", "course_id": "TRACK", "path": ["שנה א'"]},
    ]
    assert official_years_from_evidence(items) == {
        "TRACK": {3}, "LAB": {3, 4}, "EARLY": {2}}


# Combined #255+#256: window-confined repository AND cohort rule on one board.
def test_ee_early_board_repository_is_window_only():
    # Spec-native EE: mandatory rows come from the spec, so category
    # confinement must come from evidence years — track/lab categories
    # (officially years 3-4) must not leak into the years 1-2 window.
    board = json.loads((ROOT / "data" / "boards" /
                        "electrical_engineering_years_1_2_2027.json").read_text(encoding="utf-8"))
    cats = board["metadata"]["program_requirements_categories"]["categories"]
    assert [c["category_id"] for c in cats] == [
        "hardware_exposure_elective", "shaar_ruach"]
    repo = board["metadata"]["program_repository_courses"]
    assert len(repo) == 89  # 88 shaar ruach + the year 1-2 hardware elective
    assert {c["category_id"] for c in repo} == {
        "hardware_exposure_elective", "shaar_ruach"}
    assert sum(len(s["courses"]) for s in board["semesters"]) == 21


def test_published_early_board_is_years_1_2_with_its_requirements():
    board = json.loads(EARLY_BOARD.read_text(encoding="utf-8"))
    assert [s["semester_id"] for s in board["semesters"]] == [
        "year_1_semester_a", "year_1_semester_b", "year_2_semester_a", "year_2_semester_b"]
    assert all(s["courses"] for s in board["semesters"])
    assert all(c["is_mandatory"] for s in board["semesters"] for c in s["courses"])
    window = {s["semester_id"] for s in board["semesters"]}
    for course in board["metadata"]["program_repository_courses"]:
        assert set(course["effective_allowed_semesters"]) <= window


def test_offline_read_never_touches_the_network(monkeypatch, tmp_path):
    import pytest
    import scripts.build_early_years_board as early

    monkeypatch.setattr(early, "ROOT", tmp_path)
    monkeypatch.setattr(early, "fetch_program_data",
                        lambda *a, **k: (_ for _ in ()).throw(AssertionError("network")))
    with pytest.raises(FileNotFoundError, match="offline"):
        early.read_official("8715", 2026, offline=True)
