import json
from pathlib import Path

import pytest

from app.degrees.registry import get_program
from app.degrees.spec import (
    DegreeSpec,
    load_spec,
    program_to_spec,
    resolve_spec_path,
    spec_path,
    spec_to_program,
)

ROOT = Path(__file__).resolve().parents[1]
ENRICHED = ROOT / "data" / "programs" / "mechanical_engineering_2027_enriched.json"
ME_ID = "mechanical_engineering_2027"


def _enriched() -> dict:
    return json.loads(ENRICHED.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def me_spec() -> DegreeSpec:
    return program_to_spec(_enriched(), get_program(ME_ID))


def test_round_trip_me_program(me_spec):
    assert spec_to_program(me_spec) == _enriched()


def test_round_trip_survives_json_serialization(me_spec):
    reloaded = DegreeSpec.model_validate_json(me_spec.model_dump_json())
    assert spec_to_program(reloaded) == _enriched()


def test_credits_required_is_spec_only(me_spec):
    spec = me_spec.model_copy(deep=True)
    spec.general_requirement = {**spec.general_requirement, "credits_required": 6}
    assert spec_to_program(spec) == _enriched()


def test_spec_path_layout():
    path = spec_path(get_program(ME_ID))
    assert path == ROOT / "data" / "degrees" / "tau" / "mechanical_engineering" / "2027" / "spec.json"


def test_committed_me_spec_matches_migration(me_spec):
    """The committed spec is the migration plus reviewed spec-only additions: coverage, the
    official course_rules (Task 8) and the general requirement's official credits_required
    (no legacy equivalent)."""
    committed = load_spec(spec_path(get_program(ME_ID)))
    assert committed.coverage  # filled from the official evidence (tests/test_me_coverage_committed.py)
    general = dict(committed.general_requirement)
    assert general.pop("credits_required") == 6
    assert committed.course_rules  # tests/test_me_coverage_committed.py pins them
    # source_conflicts / known_gaps are reviewed from the official evidence (Task 8 fix round);
    # every conflict the migration found is still recorded.
    assert {c.course_id for c in me_spec.source_conflicts} <= {c.course_id for c in committed.source_conflicts}
    reviewed = {"coverage", "course_rules", "source_conflicts", "known_gaps"}
    fresh = me_spec.model_dump(exclude=reviewed)
    assert {**committed.model_dump(exclude=reviewed), "general_requirement": general} == fresh


def test_committed_me_spec_round_trips_to_enriched_program():
    """credits_required is spec-only: it never reaches the legacy program the builder consumes."""
    committed = load_spec(spec_path(get_program(ME_ID)))
    assert spec_to_program(committed) == _enriched()


def test_me_spec_generic_fields(me_spec):
    assert me_spec.program_id == ME_ID
    assert me_spec.institution == "tau"
    assert me_spec.source_year == 2026
    assert me_spec.total_required_credits == 185
    assert me_spec.catalog_year_policy == "start_year"
    assert me_spec.group_minimums == {"core": 6}
    assert me_spec.double_counting == "forbidden"
    core = [c.category_id for c in me_spec.categories if c.group == "core"]
    assert core == ["fluids", "solids", "systems"]
    years = {m.year for m in me_spec.mandatory_courses}
    assert years == {1, 2, 3, 4}
    ids = [m.course_id for m in me_spec.mandatory_courses]
    assert len(ids) == len(set(ids))
    assert me_spec.general_requirement["category_id"] == "shaar_ruach"


def test_mandatory_semesters_from_allowed_semesters(me_spec):
    by_id = {m.course_id: m for m in me_spec.mandatory_courses}
    assert by_id["0512-1204"].semester == "A"
    assert by_id["0512-1204"].placement_rule == "fixed_semester"
    assert by_id["0542-3620"].semester == "either"
    assert by_id["0542-3620"].placement_rule == "choose_one_allowed_semester"
    assert by_id["0542-1510"].year == 1 and by_id["0542-1510"].semester == "A"


def test_resolve_spec_path(me_spec):
    spec = me_spec
    assert resolve_spec_path(spec, "mandatory_courses[0512-1204]")
    assert not resolve_spec_path(spec, "mandatory_courses[9999-9999]")
    assert resolve_spec_path(spec, "categories[fluids]")
    assert not resolve_spec_path(spec, "categories[nope]")
    assert resolve_spec_path(spec, "categories[fluids].course_ids[0542-4120]")
    assert not resolve_spec_path(spec, "categories[fluids].course_ids[0542-4220]")
    assert not resolve_spec_path(spec, "categories[nope].course_ids[0542-4120]")
    assert resolve_spec_path(spec, "total_required_credits")
    assert resolve_spec_path(spec, "general_requirement")
    assert not resolve_spec_path(spec.model_copy(update={"general_requirement": None}), "general_requirement")
    assert resolve_spec_path(spec, "group_minimums.core")
    assert not resolve_spec_path(spec, "group_minimums.labs")
    assert resolve_spec_path(spec, "catalog_year_policy")
    assert not resolve_spec_path(spec.model_copy(update={"catalog_year_policy": None}), "catalog_year_policy")
    assert resolve_spec_path(spec, "degree_years")


def test_degree_years_is_spec_only(me_spec):
    """The degree length never reaches the legacy program; ME (no explicit field) is 4 years."""
    assert me_spec.degree_years == 4
    assert load_spec(spec_path(get_program(ME_ID))).degree_years == 4
    assert spec_to_program(me_spec.model_copy(update={"degree_years": 5})) == _enriched()


def _rule(**kw) -> dict:
    return {"rule_id": "annual-x", "kind": "annual", "course_ids": ["X-1"], "params": {"semesters": [5, 6]},
            "source_ids": ["tau:1"], "enforced_by": "none", "note": "annual course", **kw}


def test_course_rules_resolve_and_stay_spec_only(me_spec):
    data = me_spec.model_dump(mode="json")
    data["course_rules"] = [_rule()]
    spec = DegreeSpec.model_validate(data)
    assert resolve_spec_path(spec, "course_rules[annual-x]")
    assert not resolve_spec_path(spec, "course_rules[nope]")
    assert not resolve_spec_path(me_spec, "course_rules[annual-x]")
    assert spec_to_program(spec) == _enriched()


@pytest.mark.parametrize("bad", [
    {"kind": "mutual_exclusion"}, {"enforced_by": "planner"}, {"note": ""}, {"note": "   "}, {"extra": 1},
])
def test_course_rule_rejects_invalid(me_spec, bad):
    data = me_spec.model_dump(mode="json")
    data["course_rules"] = [_rule(**bad)]
    with pytest.raises(ValueError):
        DegreeSpec.model_validate(data)


def _distinct(**params) -> dict:
    base = {"min_courses": 2, "min_distinct_categories": 2,
            "category_members": {"fluids": ["0542-4120"], "solids": ["X-2"]}}
    return _rule(rule_id="distinct-x", kind="distinct_categories", course_ids=["0542-4120", "X-2"],
                 params={**base, **params})


@pytest.mark.parametrize("kind", ["mutually_exclusive", "language_requirement", "load_limit",
                                  "study_duration", "prerequisite_policy"])
def test_course_rule_accepts_new_kinds(me_spec, kind):
    data = me_spec.model_dump(mode="json")
    data["course_rules"] = [_rule(kind=kind, params={})]
    spec = DegreeSpec.model_validate(data)
    assert spec_to_program(spec) == _enriched()


def test_distinct_categories_rule_validates_and_stays_spec_only(me_spec):
    data = me_spec.model_dump(mode="json")
    data["course_rules"] = [_distinct()]
    spec = DegreeSpec.model_validate(data)
    assert resolve_spec_path(spec, "course_rules[distinct-x]")
    assert spec_to_program(spec) == _enriched()


@pytest.mark.parametrize("bad, match", [
    ({"category_members": {"nope": ["0542-4120", "X-2"]}}, "unknown categories"),
    ({"category_members": {"fluids": ["0542-4120"]}}, "union of category_members"),
    ({"category_members": {}}, "needs category_members"),
    ({"min_courses": "2"}, "integer"),
    ({"min_distinct_categories": None}, "integer"),
])
def test_distinct_categories_rule_rejects_invalid(me_spec, bad, match):
    data = me_spec.model_dump(mode="json")
    data["course_rules"] = [_distinct(**bad)]
    with pytest.raises(ValueError, match=match):
        DegreeSpec.model_validate(data)


def test_known_gaps_resolve_validate_and_stay_spec_only(me_spec):
    data = me_spec.model_dump(mode="json")
    data["known_gaps"] = [{"gap_id": "unread-x", "description": "doc not read", "source_ids": ["tau:1"]}]
    data["source_conflicts"].append({"course_id": None, "description": "program-wide", "sources": ["tau:1"]})
    spec = DegreeSpec.model_validate(data)
    assert resolve_spec_path(spec, "known_gaps[unread-x]")
    assert not resolve_spec_path(spec, "known_gaps[nope]")
    assert spec_to_program(spec) == _enriched()
    for bad in ({"description": " "}, {"extra": 1}):
        data["known_gaps"] = [{"gap_id": "g", "description": "d", "source_ids": [], **bad}]
        with pytest.raises(ValueError):
            DegreeSpec.model_validate(data)
    data["known_gaps"] = [{"gap_id": "g", "description": "d", "source_ids": []}] * 2
    with pytest.raises(ValueError, match="duplicate known gap ids"):
        DegreeSpec.model_validate(data)


def test_course_rule_ids_unique(me_spec):
    data = me_spec.model_dump(mode="json")
    data["course_rules"] = [_rule(), _rule()]
    with pytest.raises(ValueError, match="duplicate course rule ids"):
        DegreeSpec.model_validate(data)


@pytest.mark.parametrize(
    "bad",
    ["", "nope", "mandatory_courses", "mandatory_courses[]", "categories[fluids].course_ids",
     "categories[fluids].x[1]", "group_minimums.", "total_required_credits.x", "categories[a]]", None],
)
def test_resolve_spec_path_malformed_returns_false(me_spec, bad):
    assert resolve_spec_path(me_spec, bad) is False


def test_coverage_entry_shapes(me_spec):
    spec = DegreeSpec.model_validate(
        {**me_spec.model_dump(), "coverage": {"a": {"mapped_to": "categories[fluids]"}, "b": {"not_planning_rule": "x"}}}
    )
    assert set(spec.coverage) == {"a", "b"}
    with pytest.raises(ValueError):
        DegreeSpec.model_validate({**me_spec.model_dump(), "coverage": {"a": {"bogus": "x"}}})


def test_y3_mandatory_file_wins_over_early_year_duplicate(me_spec):
    # 0542-2500 is Y2B in early_year_courses.json but Y3A in the legacy mandatory file.
    rows = [m for m in me_spec.mandatory_courses if m.course_id == "0542-2500"]
    assert [(m.year, m.semester) for m in rows] == [(3, "A")]


EARLY_YEAR_INDEX = ROOT / "data" / "config" / "early_year_courses.json"
_SEM = {"a": "A", "b": "B"}


def _placement(semester_ids: list[str]) -> tuple[int, str]:
    parts = [s.split("_") for s in semester_ids]  # year_<n>_semester_<a|b>
    years = {int(p[1]) for p in parts}
    sems = {_SEM[p[3]] for p in parts}
    assert len(years) == 1
    return years.pop(), (sems.pop() if len(sems) == 1 else "either")


def test_mandatory_courses_match_builder_inputs(me_spec):
    program = _enriched()
    late_file = ROOT / program["requirements"]["mandatory_courses"]["courses_file"]
    late = {c["course_id"]: _placement(c["allowed_semesters"])
            for c in json.loads(late_file.read_text(encoding="utf-8"))["courses"]}
    early = {c["courseId"]: _placement([c["semesterId"]])
             for c in json.loads(EARLY_YEAR_INDEX.read_text(encoding="utf-8"))[ME_ID]}

    assert {m.course_id for m in me_spec.mandatory_courses} == set(late) | set(early)
    expected_conflicts = {cid for cid in set(late) & set(early) if late[cid] != early[cid]}
    assert {c.course_id for c in me_spec.source_conflicts} == expected_conflicts
    assert expected_conflicts == {"0542-2500"}


def test_me_source_conflict_recorded(me_spec):
    (conflict,) = me_spec.source_conflicts
    assert conflict.course_id == "0542-2500"
    assert conflict.sources == [
        "data/config/early_year_courses.json",
        "data/programs/mechanical_engineering_mandatory_2027.json",
    ]
    assert "Y2/B" in conflict.description and "Y3/A" in conflict.description


def test_category_membership_matches_elective_tags(me_spec):
    program = _enriched()
    members: dict[str, str] = {}
    for cat in me_spec.categories:
        for cid in cat.course_ids:
            assert cid not in members, f"{cid} in two categories"
            members[cid] = cat.category_id
    # other_specialization_electives rows carry no category_id: the list itself is the tag.
    tagged = {c["course_id"]: c["category_id"] for c in program["elective_courses"]}
    tagged.update({c["course_id"]: c.get("category_id", "other_specialization")
                   for c in program["other_specialization_electives"]})
    assert set(tagged) == set(members)
    for cid, tag in tagged.items():
        assert members[cid] == tag, cid


def test_legacy_holds_only_remainder(me_spec):
    assert set(me_spec.legacy["requirements"]) == {"mandatory_courses"}
    assert not {"requirements", "ui", "total_required_hours", "program_id"} & set(me_spec.legacy["program"])


def test_string_mapped_to_round_trips_byte_identical(tmp_path):
    """The committed ME spec loads, string mapped_to stays a string, and write_spec re-emits the
    coverage block byte-for-byte (top-level key order of the committed file predates degree_years,
    so the whole-file comparison is semantic and ignores that defaulted field)."""
    from app.degrees.spec import write_spec

    committed = spec_path(get_program(ME_ID))
    spec = load_spec(committed)
    out = tmp_path / "spec.json"
    write_spec(spec, out)
    old, new = json.loads(committed.read_text("utf-8")), json.loads(out.read_text("utf-8"))
    new.pop("degree_years", None)  # defaulted field absent from the committed file
    assert old == new
    dump = lambda d: json.dumps(d["coverage"], ensure_ascii=False, indent=2)  # noqa: E731
    assert dump(old) == dump(new)
    assert all(isinstance(getattr(e, "mapped_to", ""), str) for e in spec.coverage.values())


def test_category_caps_parse_emit_and_round_trip(me_spec):
    from app.degrees.spec import Category

    cat = Category(category_id="cap", name_he="מוגבל", min_courses=1,
                   max_courses=2, max_credits=8, course_ids=["A", "B", "C"])
    assert cat.max_courses == 2 and cat.max_credits == 8
    spec = me_spec.model_copy(deep=True)
    spec.categories.append(cat)
    program = spec_to_program(spec)
    emitted = {c["category_id"]: c
               for c in program["requirements"]["elective_categories"]}
    assert emitted["cap"]["max_courses"] == 2 and emitted["cap"]["max_credits"] == 8
    # Uncapped shipped categories emit no max keys (ME round-trip unchanged).
    assert all("max_courses" not in c and "max_credits" not in c
               for cid, c in emitted.items() if cid != "cap")
    # Legacy -> spec keeps stated caps.
    from app.degrees.spec import _category_from_legacy
    assert _category_from_legacy(emitted["cap"], None).max_courses == 2


def test_category_cap_below_min_or_negative_rejected():
    from pydantic import ValidationError

    from app.degrees.spec import Category

    with pytest.raises(ValidationError):
        Category(category_id="x", name_he="x", min_courses=3, max_courses=2,
                 course_ids=["A"])
    with pytest.raises(ValidationError):
        Category(category_id="x", name_he="x", min_credits=12, max_credits=8,
                 course_ids=["A"])
    with pytest.raises(ValidationError):
        Category(category_id="x", name_he="x", max_courses=-1, course_ids=["A"])
    # Absent/null = no cap; 0 is a stated cap.
    assert Category(category_id="x", name_he="x", course_ids=["A"]).max_courses is None
    assert Category(category_id="x", name_he="x", max_courses=0,
                    course_ids=["A"]).max_courses == 0

# ---------------------------------------------------------------- generic groups (no 'core' special case)

# spec_to_program output for every committed spec, pinned before the core-group
# special case was removed: the generic mechanism must reproduce it exactly.
_SPEC_TO_PROGRAM_SHA256 = {
    "mechanical_engineering_2027": "2c87b21795d9448c5d248132895c451c73a44048ce73dc0df19a356b80e3788c",
    "electrical_engineering_2027": "673516d69879fdf2235e7435e7d9fd07afc3436b36406716315b58dc821f7614",
    "computer_science_2027": "a50e2645c7db9d2700f8912e1e45d043a4ded1a68638c3322843836e535f0bfa",  # 2026-12-28: live; registration/prereq gaps closed into recorded rules, known_gaps empty
}


@pytest.mark.parametrize("program_id,sha256", sorted(_SPEC_TO_PROGRAM_SHA256.items()))
def test_spec_to_program_output_pinned_for_every_committed_spec(program_id, sha256):
    import hashlib

    program = spec_to_program(load_spec(spec_path(get_program(program_id))))
    blob = json.dumps(program, ensure_ascii=False, sort_keys=True).encode()
    assert hashlib.sha256(blob).hexdigest() == sha256


def _grouped_spec(group, *, legacy_keys=None, minimum=2):
    data = {
        "program_id": "p", "institution": "tau", "source_year": 2027, "total_required_credits": 20,
        "mandatory_courses": [],
        "categories": [
            {"category_id": "a", "name_he": "a", "min_courses": 1, "course_ids": ["A-1"], "group": group},
            {"category_id": "b", "name_he": "b", "min_courses": 1, "course_ids": ["B-1"], "group": group},
        ],
        "group_minimums": {group: minimum}, "ui": {}, "legacy": {},
    }
    if legacy_keys is not None:
        data["group_legacy_keys"] = {group: legacy_keys}
    return DegreeSpec.model_validate(data)


def test_differently_named_group_rides_the_generic_path():
    """A group no code has heard of works from spec data alone."""
    reqs = spec_to_program(_grouped_spec("foundation"))["requirements"]
    assert reqs["group_minimums"] == {"foundation": 2}
    assert [(c["category_id"], c["group"]) for c in reqs["elective_categories"]] == [
        ("a", "foundation"), ("b", "foundation")]


def test_group_named_core_without_legacy_keys_is_generic_too():
    """'core' is just a name now: without declared legacy keys it emits generically."""
    reqs = spec_to_program(_grouped_spec("core"))["requirements"]
    assert reqs["group_minimums"] == {"core": 2}
    assert "core_courses_total_min" not in reqs and "core_categories" not in reqs
    assert [c["group"] for c in reqs["elective_categories"]] == ["core", "core"]


def test_legacy_keys_are_spec_data_for_any_group_name():
    spec = _grouped_spec("foundation", legacy_keys={
        "minimum_key": "foundation_courses_total_min", "categories_key": "foundation_categories"})
    reqs = spec_to_program(spec)["requirements"]
    assert reqs["foundation_courses_total_min"] == 2
    assert [c["category_id"] for c in reqs["foundation_categories"]] == ["a", "b"]
    assert all("group" not in c for c in reqs["foundation_categories"])
    assert "group_minimums" not in reqs and "elective_categories" not in reqs


def test_legacy_group_migration_discovers_keys_by_pattern():
    """program_to_spec derives the group from the legacy key names, any name."""
    program = {
        "program_id": ME_ID, "total_required_hours": 20, "ui": {},
        "requirements": {
            "foundation_courses_total_min": 3,
            "foundation_categories": [
                {"category_id": "a", "name_he": "a", "min_courses": 1, "course_ids": ["A-1"]},
            ],
        },
    }
    spec = program_to_spec(program, get_program(ME_ID))
    assert spec.group_minimums == {"foundation": 3}
    assert [(c.category_id, c.group) for c in spec.categories] == [("a", "foundation")]
    assert spec.group_legacy_keys["foundation"].minimum_key == "foundation_courses_total_min"
    assert spec.group_legacy_keys["foundation"].categories_key == "foundation_categories"
    assert spec_to_program(spec)["requirements"] == program["requirements"]


def test_me_legacy_keys_live_in_spec_data_not_code():
    committed = load_spec(spec_path(get_program(ME_ID)))
    keys = committed.group_legacy_keys["core"]
    assert (keys.minimum_key, keys.categories_key) == ("core_courses_total_min", "core_categories")


@pytest.mark.parametrize("legacy_keys", [
    {"core": {"minimum_key": "group_minimums", "categories_key": "core_categories"}},
    {"core": {"minimum_key": "x_min", "categories_key": "elective_categories"}},
    {"a": {"minimum_key": "same", "categories_key": "a_categories"},
     "b": {"minimum_key": "b_min", "categories_key": "same"}},
])
def test_group_legacy_keys_reject_collisions(legacy_keys):
    data = _grouped_spec("core").model_dump(mode="json")
    data["group_legacy_keys"] = legacy_keys
    with pytest.raises(ValueError, match="legacy key"):
        DegreeSpec.model_validate(data)
