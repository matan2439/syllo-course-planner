"""Live-gate readiness for industrial_engineering_2027 while it is still draft.

Same convention as ``test_cs_live_gate_readiness.py`` / the EE file: the
registry-driven live gates only run on ``status == "live"`` programs, so this
file runs the spec/board checks against IE *as a draft* and pins every gap
as an exact set. The gate stays green only while each gap is exactly the
pinned one -- a new gap fails, and closing a pinned gap fails until the pin
is shrunk. Never widen a pin to make a red gate pass, and never edit course
data to satisfy a gate.

IE state (2026-12-27, second slice): registered draft (tcid 8913 verified,
182 = 152 mandatory + 24 clusters with at least 15 core + 6 שאר רוח),
evidence + coverage fully mapped (633/633, like ME/EE/CS), 38 mandatory +
cluster pools/minimums as generic categories, official facts for all 64
referenced courses, a verified שאר רוח pool (the official program page
serves the engineering faculty; 6 ש"ס at 2 ש"ס per course, the same
88-course catalog ME/EE carry), prerequisites/corequisites for all 152
universe courses from the official IMS registrar pages, and both window
boards built through ``degree.py build --offline`` as generic data. The
nested 15-inside-24 minimum no longer double-counts in ``check_totals``.
Assessment mapped 2026-12-28 from the official IMS syllabus pages:
33/38 mandatory carry syllabus_assessment_he (facts + both boards);
five have no published תשפ"ז syllabus yet (pinned below). Still
missing before live: those five assessments, the four
mandatory courses timetabled opposite the program structure, the
152-vs-144 mandatory-hours source inconsistency, nine unenforced rules
(six of them faculty-wide rules ME also leaves unenforced, plus the
university-wide English requirement verified 2026-12-28). IE interest
areas (operations/logistics, management, information systems/data) were
approved by Matan 2026-12-28 and are in the ontology + registry. ``docs/industrial-engineering-tau-source-audit.md`` records the
source audit.

When IE goes live, the registry-driven live gates take over: move any
still-open pins there and delete this file. The draft-status assertion below
is the tripwire that forces that move.
"""
import json
from collections import Counter
from pathlib import Path

from app.degrees.checks import (
    check_board_carries_requirements,
    check_coverage,
    check_courses_known,
    check_degree_length,
    check_double_counting,
    check_known_gaps,
    check_mandatory_offered,
    check_plannable,
    check_rules_enforced,
    check_totals,
)
from app.degrees.facts import load_program_facts
from app.degrees.evidence import EvidenceItem
from app.degrees.registry import get_program
from app.degrees.spec import MappedTo, load_spec, spec_path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PROGRAM_ID = "industrial_engineering_2027"

# All spec/evidence/board sources, including the generated engineering-only artifact, are committed.
KNOWN_MISSING_SOURCES = set()

# Cluster pools plus the nested official minimums as generic categories:
# 24 ש"ס from the three clusters, at least 15 of them core-tagged. The
# faculty-elective nano-satellites course has no course code in the tree,
# so it stays a course_rule only (no empty category).
KNOWN_CATEGORIES = {
    "operations_systems": (0, None, 8),
    "management": (0, None, 9),
    "information_systems": (0, None, 9),
    "elective_clusters": (0, 24.0, 26),
    "elective_clusters_core": (0, 15.0, 10),
}

# Seven faculty-wide rules from Terms_BA.pdf (the identical PDF EE maps) plus
# two program rules and the university-wide English requirement.
# duration-8-semesters is enforced_by="board" like ME/EE
# (the boards cover exactly 8 semesters); the other nine stay "none" --
# six faculty-wide ones ME also leaves unenforced, the concurrent pair
# (same-semester evaluator exists; individual cohort allocation still unknown), the
# nano-satellites faculty elective (no course code to enforce against), and
# english-two-courses (verified 2026-12-28 from the official university-wide
# TAU rule; no per-course language data to enforce against).
KNOWN_UNENFORCED_RULES = {
    "load-min-75pct-approval",
    "duration-extension",
    "prereq-before-or-concurrent",
    "year-progression",
    "graduate-courses-max-2-per-semester",
    "prereq-conditional-reserve-or-eligible-student",
    "concurrent-0571-4126-0571-4152",
    "year-faculty-elective-nano-satellites",
    "english-two-courses",
}

KNOWN_GAPS = {
    "mandatory-hours-source-inconsistency",
    "assessment-not-mapped",
}

# Four year-2 mandatory courses are timetabled in the opposite semester to
# the program structure (structure A / timetable B and vice versa): the
# boards keep the program-structure placement, so mandatory_offered fails
# on exactly these four until the source disagreement is resolved.
KNOWN_OPPOSITE_SEMESTER_MANDATORY = {
    "0571-2804", "0571-3802", "0571-2119", "0571-3137",
}

# Mandatory courses with no assessment datum (5 of 38). The other 33 closed
# 2026-12-28 from their official TAU 2026 syllabus pages (IMS Syllabus_L,
# group 01 -- the syllabus_url in the facts snapshot), read through the
# existing syllabus parser into facts ims.syllabus_assessment_he and carried
# to both boards, like CS 19/19 (#264). The five below remain because TAU has
# not published their תשפ"ז syllabus yet (IMS page: "טרם פורסם הסילבוס",
# checked 2026-12-28 for groups 01-03). What closes each: TAU publishing
# that syllabus page, then the same pipeline. Do not infer an assessment
# from the course name/type, and do not substitute a previous year's
# syllabus as this year's datum.
KNOWN_MANDATORY_WITHOUT_ASSESSMENT = {
    "0571-2122", "0571-3134", "0571-3802", "0571-4117", "0571-4152",
}


def _program():
    return get_program(PROGRAM_ID)


def _spec():
    return load_spec(spec_path(_program()))


def _board(key):
    program = _program()
    name = (f"{program.id}.json" if key == "board"
            else f"{program.base}_years_1_2_{program.year}.json")
    return json.loads((DATA / "boards" / name).read_text(encoding="utf-8"))


def test_ie_is_still_draft_with_only_the_pinned_missing_sources():
    program = _program()
    assert program.status == "draft", (
        f"{PROGRAM_ID} is {program.status!r}, not draft: the live gates in "
        "test_live_program_data_gates.py now gate it -- move any still-open pins "
        "from this file there and delete this file."
    )
    assert program.source_ids == {"tcid": "8913"}
    sources = {
        "spec": spec_path(program),
        "board": DATA / "boards" / f"{program.id}.json",
        "early_years": DATA / "boards" / f"{program.base}_years_1_2_{program.year}.json",
        "semester_board": DATA / "parsed_json" / program.board_json_file,
        "evidence": spec_path(program).parent / "evidence.json",
    }
    missing = {key for key, path in sources.items() if not path.exists()}
    assert missing == KNOWN_MISSING_SOURCES


def test_quota_categories_and_general_requirement():
    spec = _spec()
    assert spec.total_required_credits == 182
    assert spec.degree_years == 4
    # Verified from the faculty regulations PDF sentences, not copied.
    assert spec.catalog_year_policy == "start_year"
    assert spec.group_minimums == {}
    assert len(spec.mandatory_courses) == 38
    either = {m.course_id for m in spec.mandatory_courses if m.semester == "either"}
    assert either == {"0571-4126", "0571-4152"}  # half cohort each semester
    categories = {
        cat.category_id: (cat.min_courses, cat.min_credits, len(cat.course_ids))
        for cat in spec.categories
    }
    assert categories == KNOWN_CATEGORIES
    # Nested cluster membership is declared, not double-counted toward hours.
    assert spec.double_counting == "allowed_listed"
    assert set(spec.allowed_double_counted) == {
        c for cat in spec.categories for c in cat.course_ids}
    assert len(spec.allowed_double_counted) == 26
    assert check_double_counting(spec).passed
    # שאר רוח verified for this program: the official program page serves
    # the engineering faculty, 6 ש"ס at 2 ש"ס per course -> 3 courses, and
    # the pool is the verified faculty catalog ME/EE carry.
    general = spec.general_requirement
    assert general["credits_required"] == 6
    assert general["min_courses"] == 3
    assert general["needs_review"] is False
    catalog = json.loads(
        (DATA / "general_courses_shaar_ruach.json").read_text(encoding="utf-8"))
    assert set(general["course_ids"]) == {c["course_id"] for c in catalog["courses"]}
    assert len(general["course_ids"]) == 88
    result = check_degree_length(spec)
    assert result.passed and result.problems == []


def test_unenforced_rules_and_known_gaps_are_exactly_pinned():
    spec = _spec()
    assert {r.rule_id for r in spec.course_rules if r.enforced_by == "none"} \
        == KNOWN_UNENFORCED_RULES
    assert len(spec.course_rules) == 10
    assert {r.rule_id: r.enforced_by for r in spec.course_rules}[
        "duration-8-semesters"] == "board"
    result = check_rules_enforced(spec)
    assert not result.passed
    unenforced = {p.split(":")[0].removeprefix("unenforced rule ")
                  for p in result.problems}
    assert unenforced == KNOWN_UNENFORCED_RULES

    assert {g.gap_id for g in spec.known_gaps} == KNOWN_GAPS
    gaps = check_known_gaps(spec)
    assert not gaps.passed
    assert {p.split(":")[0].removeprefix("known gap ") for p in gaps.problems} \
        == KNOWN_GAPS


def test_evidence_coverage_fully_mapped():
    """Coverage mapped 2026-12-27, like ME/EE/CS: all 633 evidence items
    accounted for (270 mapped_to, 363 not_planning_rule with a stated reason)
    and check_coverage passes. The 364 faculty-regulations (pdf:*) sentences
    are the identical Terms_BA.pdf EE maps, classified verbatim. Still open,
    not coverage: 64 IMS items are not_fetched (offline collection), so
    freshness cannot pass until they are fetched live."""
    spec = _spec()
    path = spec_path(_program()).parent / "evidence.json"
    items = [EvidenceItem(**i) for i in json.loads(path.read_text(encoding="utf-8"))]
    assert Counter(i.kind for i in items) == {
        "course_fact": 123, "course_listing": 66, "policy_text": 11,
        "program_text": 3, "rule_text": 409, "section": 21,
    }
    assert len(spec.coverage) == len(items) == 633
    by_kind = Counter(
        (i.kind, "mapped" if isinstance(spec.coverage[i.id], MappedTo) else "not_planning")
        for i in items
    )
    assert by_kind == {
        ("course_fact", "mapped"): 123,
        ("course_listing", "mapped"): 66,
        ("policy_text", "mapped"): 1,
        ("policy_text", "not_planning"): 10,
        ("program_text", "not_planning"): 3,
        ("rule_text", "mapped"): 59,
        ("rule_text", "not_planning"): 350,
        ("section", "mapped"): 21,
    }
    result = check_coverage(items, spec)
    assert result.passed and result.problems == []
    ims = [i for i in items if i.id.startswith("tau:ims:")]
    assert len(ims) == 64 and all(i.data.get("not_fetched") for i in ims)


def test_official_facts_and_nested_totals():
    """Facts refreshed live 2026-12-27 for all 64 referenced courses.

    Credits/weekly hours match the evidence listings; the 5 not-offered
    cluster courses are exactly the ones whose listing notes say לא יינתן
    בתשפ"ז. check_totals now accounts the nested 15-inside-24 cluster
    minimum inside its container in legacy arithmetic. The explicit
    source review now refuses certification: 152 mandatory reported
    semester hours, 154 listed semester hours, and 144 weighted
    credits are distinct; no weighted degree quota is inferred.
    """
    spec = _spec()
    facts = load_program_facts(2026, "8913")
    referenced = {m.course_id for m in spec.mandatory_courses} | {
        c for cat in spec.categories for c in cat.course_ids}
    assert len(referenced) == 64
    assert referenced <= set(facts)
    not_offered = {c for c in referenced
                   if facts[c]["offering"]["status"] == "not_offered"}
    assert not_offered == {"0571-4153", "0571-4164", "0571-4193",
                           "0571-4245", "0571-4805"}
    totals = check_totals(spec, facts)
    # Numeric min/max compatibility cannot certify this known unit discrepancy.
    assert not totals.passed
    assert totals.problems == ["official degree amount reconciliation needs review; no certified total"]
    known = check_courses_known(spec, facts)
    assert known.passed
    assert known.problems == [
        "warn: general requirement: 88 course(s) have no credits"]
    offered = check_mandatory_offered(spec, facts)
    assert not offered.passed
    assert {p.split()[1] for p in offered.problems} == \
        KNOWN_OPPOSITE_SEMESTER_MANDATORY


def test_prerequisites_cover_the_whole_universe():
    """Registrar prerequisites ingested 2026-12-27 like ME/EE/CS: every one
    of the 152 universe courses (38 mandatory + 26 clusters + 88 שאר רוח)
    has a record, mandatory is fully verified/verified_none, and the
    concurrent pair is a registrar corequisite in the data."""
    spec = _spec()
    mandatory = {m.course_id for m in spec.mandatory_courses}
    clusters = {c for cat in spec.categories for c in cat.course_ids}
    general = set(spec.general_requirement["course_ids"])
    universe = mandatory | clusters | general
    assert len(universe) == 152
    records = json.loads(
        (DATA / "prerequisites" / "tau.json").read_text(encoding="utf-8"))["courses"]
    assert universe <= set(records)
    assert Counter(records[c]["status"] for c in mandatory) == {
        "verified": 32, "verified_none": 6}
    assert Counter(records[c]["status"] for c in clusters) == {
        "verified": 20, "verified_none": 1, "not_in_catalog": 5}
    assert not [c for c in universe if records[c].get("needs_review")]
    assert records["0571-4152"]["corequisites"] == {"course": "0571-4126"}


def test_boards_carry_the_spec_as_generic_data():
    """Both window boards built 2026-12-27 through degree.py build
    --offline from spec + facts + evidence names, like CS: early years
    1-2 (23 mandatory), main years 3-4 (15 mandatory), repository =
    26 cluster courses + 88 שאר רוח, categories/minimums carried exact.
    Assessment: 33/38 mandatory carry syllabus_assessment_he; the five
    unpublished-syllabus courses are pinned exact-set below."""
    spec = _spec()
    assert check_board_carries_requirements(spec).passed
    main, early = _board("board"), _board("early_years")
    placed = {key: [(sem["semester_id"], c) for sem in board["semesters"]
                    for c in sem["courses"]]
              for key, board in (("main", main), ("early", early))}
    assert {sid: len([1 for s, _ in placed["early"] if s == sid])
            for sid in {s for s, _ in placed["early"]}} == {
        "year_1_semester_a": 5, "year_1_semester_b": 6,
        "year_2_semester_a": 6, "year_2_semester_b": 6}
    assert {sid: len([1 for s, _ in placed["main"] if s == sid])
            for sid in {s for s, _ in placed["main"]}} == {
        "year_3_semester_a": 5, "year_3_semester_b": 6,
        "year_4_semester_a": 3, "year_4_semester_b": 1}
    all_placed = [c for rows in placed.values() for _, c in rows]
    assert {c["course_id"] for c in all_placed} == {
        m.course_id for m in spec.mandatory_courses}
    pair_ids = {"0571-4126", "0571-4152"}
    pair_placements = [(sid, c) for sid, c in placed["main"] if c["course_id"] in pair_ids]
    assert len(pair_placements) == 2
    assert len({sid for sid, _ in pair_placements}) == 1
    assert pair_placements[0][0] in {"year_3_semester_a", "year_3_semester_b"}
    assert all(set(c["effective_allowed_semesters"]) == {"year_3_semester_a", "year_3_semester_b"} for _, c in pair_placements)
    pair = next(r for r in main["metadata"]["degree_rules"] if r["rule_id"] == "concurrent-0571-4126-0571-4152")
    assert pair["kind"] == "same_semester" and pair["enforced_by"] == "none"
    assert pair["params"] == {"semesters": [5, 6], "cohort_split": "half the class in semester 5, half in semester 6"}
    assert not any(r["rule_id"] == pair["rule_id"] for r in early["metadata"]["degree_rules"])
    parsed = json.loads((DATA / "parsed_json" / _program().board_json_file).read_text(encoding="utf-8"))
    assert {c["course_id"]: sem["semester_id"] for sem in parsed["semesters"] for c in sem["courses"]} == {
        c["course_id"]: sid for sid, c in placed["main"]}
    assert all(c.get("name_he") and c.get("weekly_hours") for c in all_placed)
    assert not [c for c in all_placed if c.get("assessment_type")]
    repository = main["metadata"]["program_repository_courses"]
    assert Counter(r["category_id"] for r in repository) == {
        "operations_systems": 8, "management": 9,
        "information_systems": 9, "shaar_ruach": 88}
    categories = {
        c["category_id"]: (c["min_courses"], c.get("min_credits"),
                           len(c["course_ids"]))
        for c in main["metadata"]["program_requirements_categories"]["categories"]}
    assert categories == {**KNOWN_CATEGORIES, "shaar_ruach": (3, None, 88)}
    assert main["metadata"]["program_requirements_categories"][
        "total_required_hours"] == 182
    assert check_plannable(main).passed
    early_result = check_plannable(early)
    assert not early_result.passed
    assert {p.split(":")[1].strip() for p in early_result.problems} == \
        KNOWN_OPPOSITE_SEMESTER_MANDATORY


def test_mandatory_courses_carry_official_syllabus_assessment():
    """33/38 mandatory courses carry syllabus_assessment_he read from their
    official IMS syllabus pages (year 2026, group 01), stored in the facts
    snapshot and carried to both boards; board and facts agree exactly.
    The five without a published תשפ"ז syllabus stay explicitly unknown
    (pinned exact-set above) -- nothing is inferred from a course name or
    type, and category/שאר רוח assessment stays unknown."""
    spec = _spec()
    mandatory = {m.course_id for m in spec.mandatory_courses}
    assert len(mandatory) == 38
    facts = load_program_facts(2026, "8913")
    placed = {}
    for key in ("board", "early_years"):
        for sem in _board(key)["semesters"]:
            for course in sem["courses"]:
                placed[course["course_id"]] = course
    assert set(placed) == mandatory
    with_assessment = {
        cid for cid, course in placed.items()
        if (course.get("syllabus_assessment_he") or "").strip()
        or course.get("assessment_type")
    }
    assert mandatory - with_assessment == KNOWN_MANDATORY_WITHOUT_ASSESSMENT
    assert len(with_assessment) == 33
    for cid in with_assessment:
        ims = facts[cid]["ims"]
        assert ims.get("syllabus_assessment_he") == \
            placed[cid]["syllabus_assessment_he"], cid
        assert placed[cid].get("syllabus_url") == ims.get("syllabus_url"), cid
    for cid in KNOWN_MANDATORY_WITHOUT_ASSESSMENT:
        assert not (facts[cid]["ims"].get("syllabus_assessment_he")), cid
        assert not placed[cid].get("syllabus_assessment_he"), cid
