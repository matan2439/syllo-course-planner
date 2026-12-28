"""Live-gate readiness for computer_science_2027 while it is still draft.

``test_live_program_data_gates.py`` is registry-driven over ``status == "live"``
programs only, so the CS draft was never gated there: flipping it live would have
switched those checks on against a spec with no boards, no evidence and no
official facts. This file runs the existing data-integrity checks
(``app.degrees.checks``) against CS *as a draft* and pins every gap as an exact
set -- it changes no status, no spec data and no ``enforced_by`` value. Same
convention as ``test_ee_live_gate_readiness.py`` (PR #223): the gate stays green
only while each gap is exactly the pinned one -- a new gap fails, and closing a
pinned gap fails until the pin is shrunk. Never widen a pin to make a red gate
pass, and never edit course data to satisfy a gate: a missing datum is a finding
to report, not a value to guess. ``docs/cs-tau-source-audit.md`` records the
pass/gap table.

CS reached EE's stage on 2026-12-27: spec, evidence, official facts and both
window boards are committed, so the board-level live gates (mandatory
hours/credits/names/assessment on placed courses, offered/not-offered
distinction, duplicate codes, board/spec quota agreement, category
fillability from offered courses) run here against the boards, with the
remaining gaps pinned exact-set (three repository courses whose offering
is unknown). Prerequisite records closed 2026-12-27: all 162 universe
courses ingested from the official IMS registrar pages, like ME/EE. Display names come
from the facts IMS name where fetched and otherwise from the committed
evidence course listings (the builder's generic fallback). The שאר רוח
catalog closed 2026-12-28: a verified per-program catalog_file (52
courses: 50 rama-17 from the committed official evidence + 1884-0101/0102
from official IMS pages) ships as the pool on both window boards
(Years 1-2 early + Year 3 main, no Year 4), needs_review off. Coverage was fully
mapped 2026-12-27 (1464/1464, like ME/EE); the mapping surfaced two
mutually-exclusive course pairs and unmodeled registration/admission
constraints, pinned below.

When CS goes live, the registry-driven live gates take over: move any still-open
pins there (keyed by program id, like the ME pins) and delete this file. The
draft-status assertion below is the tripwire that forces that move.

Findings at introduction (2026-12-25, main b2ad9d2), updated the same day
after #232 (min_credits enforcement) and #233 (per-program שאר רוח pool)
merged: the min_credits pin closed (all five now reach the board) and the
שאר רוח pin shrank from "builder offers the engineering catalog" to "builder
ships an empty pool until a verified CS catalog exists". Quota arithmetic
(128 = 47+43+32+6 in the audit doc; the spec carries the 128 total, category
minimums summing to 42 with the general requirement, implying 86 mandatory),
category minimums/pools, the 19 mandatory placements, double counting (exactly
the 4 allowed courses), degree length and category reachability to the board's
category list already pass. The pins below are the whole remaining gap.
"""
import json
from collections import Counter
from pathlib import Path

from app.analysis.semester_board import _build_program_repository_courses
from app.degrees.checks import (
    check_board_carries_requirements,
    check_coverage,
    check_courses_known,
    check_degree_length,
    check_double_counting,
    check_known_gaps,
    check_mandatory_offered,
    check_rules_enforced,
    check_totals,
)
from app.degrees.facts import load_program_facts
from app.degrees.registry import get_program, load_institution
from app.degrees.spec import load_spec, spec_path, spec_to_program
from app.analysis.program_requirements import _get_unified_categories

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PROGRAM_ID = "computer_science_2027"

# Committed sources the live gates require. Spec, evidence, both window
# boards and (2026-12-27) the registry's boardJsonFile semester board are
# committed, all built through degree.py build --offline from spec + facts +
# evidence names -- the semester board is the Year-3 window without the
# general requirement, exactly as the builder emits it for ME.
KNOWN_MISSING_SOURCES = set()

# Repository courses whose offering is unknown (no offered semester and
# offered_in_year is None, not a verified not-offered): the same three the
# facts gate pins as warnings. A missing semester must mean verified
# not-offered or exactly one of these -- never a fourth unknown.
KNOWN_UNKNOWN_OFFERING = {"0368-3090", "0368-3429", "0368-3568"}

# Universe courses with no display name in any committed source (facts IMS
# name or evidence course listing): none since 2026-12-28, when the two
# entrepreneurship שאר רוח courses got official IMS names/credits/offering
# in the facts snapshot. Every placed/repository course is named.
KNOWN_UNNAMED_COURSES = set()

# The 19 mandatory courses and their fixed placements, exactly as the spec
# records them (year 1: 4+5, year 2: 5+4, year 3: 1). Pinned so a placement
# change is a deliberate, reviewed edit, not drift.
KNOWN_MANDATORY_PLACEMENTS = {
    "0366-1101": (1, "A"), "0366-1111": (1, "A"), "0368-1105": (1, "A"),
    "0368-1118": (1, "A"), "0366-1102": (1, "B"), "0366-1112": (1, "B"),
    "0368-1119": (1, "B"), "0368-2157": (1, "B"), "0368-2158": (1, "B"),
    "0366-2010": (2, "A"), "0368-2159": (2, "A"), "0368-2160": (2, "A"),
    "0368-2161": (2, "A"), "0368-2200": (2, "A"), "0365-2301": (2, "B"),
    "0368-2162": (2, "B"), "0368-2170": (2, "B"), "0368-3235": (2, "B"),
    "0368-3133": (3, "A"),
}

# Category minimums and pool sizes, exactly as the spec records them:
# category_id -> (min_courses, min_credits, pool size). The min_credits values
# are the official ש"ס minimums (core 12, CS elective 9, math elective 8,
# workshop 5, seminar 2); the general requirement adds 6 (3 courses x 2).
KNOWN_CATEGORIES = {
    "cs_core": (3, 12.0, 13),
    "cs_elective": (3, 9.0, 30),
    "math_elective": (2, 8.0, 15),
    "cs_workshop": (1, 5.0, 12),
    "cs_seminar": (1, 2.0, 25),
}

# Courses in several homes (mandatory/categories/general). Exactly the spec's
# allowed_double_counted list: each is in math_elective plus cs_core or
# cs_elective. No mandatory or general course overlaps anything.
KNOWN_MULTI_HOME = {"0366-3036", "0366-3267", "0368-3273", "0368-3274"}

# Official rules recorded in the spec that nothing enforces yet
# (enforced_by="none"; check_rules_enforced fails on each). The other three
# recorded rules closed 2026-12-27 via the generic evaluator, carried to the
# boards by ui.validate_course_rules: merhivei-daat-max-one (load_limit,
# degree scope) and the two excl-* mutually_exclusive pairs. These three
# cannot be evaluator-enforced honestly today: core-substitutes-elective
# is a category-substitution rule with no evaluator kind (recorded under
# prerequisite_substitute, explanatory only), english-two-courses needs a
# language-of-instruction datum no course record carries, and year-two-gate
# is an admission gate (complete Year 1 within 3 semesters at average >= 70,
# committee-approval exception) that year_restriction placement params
# cannot express without mis-stating it.
KNOWN_UNENFORCED_RULES = {
    "core-substitutes-elective-one-way",
    "english-two-courses",
    "year-two-gate",
}

# Official sources not yet read / not yet mapped (check_known_gaps fails on
# each). Closing one means reading the source and mapping what it says, never
# deleting the entry.
KNOWN_GAPS = {
    "prerequisites-and-assessment-unverified",
    "registration-admission-constraints-unmodeled",
}

# Category min_credits now carried to the board (#232 enforces min_credits
# alongside min_courses): the exact official ש"ס minimums per category.
# The general requirement's 6 is carried numerically (3 x the institution's
# 2 credits per course) -- its unverified pool is pinned separately below.
KNOWN_MIN_CREDITS_CARRIED = {
    "cs_core": 12.0, "cs_elective": 9.0, "math_elective": 8.0,
    "cs_workshop": 5.0, "cs_seminar": 2.0,
}

# Prerequisite coverage closed 2026-12-27 (was 25/162, mandatory 0/19):
# every universe course now has a record in data/prerequisites/tau.json,
# ingested from the official IMS registrar pages through
# scripts/ingest_prerequisites.py (spec-universe coverage, incremental so
# ME/EE records were preserved verbatim). Statuses are pinned exactly: a
# status change is a finding to review, not drift to absorb. The three
# not_in_catalog courses are exactly the unknown-offering pin above -- two
# independent official sources agree they are not offered this year.
KNOWN_PREREQ_STATUSES = {"verified": 90, "verified_none": 69, "not_in_catalog": 3}
KNOWN_MANDATORY_PREREQ_STATUSES = {"verified": 16, "verified_none": 3}

# Prerequisite leaves outside the CS universe that are documented in
# referenced_courses but no longer exist in the TAU catalog. 0365-1102 and
# 0510-7401 sit in "any" groups with current alternatives (0366-2010 etc.
# for 0368-3030; 0368-3065/3049/4162 for 0368-4474), so those requirements
# are satisfiable as listed and need no equivalence. 0671-1001 is the sole
# prerequisite of the שאר רוח course 0671-2063 -- that course is blocked
# until an equivalence or waiver is recorded; pinned so it stays visible.
KNOWN_RETIRED_EXTERNAL_PREREQS = {"0365-1102", "0510-7401", "0671-1001"}

# שאר רוח (exact sciences) verified catalog, closed 2026-12-28: the spec
# declares its own catalog_file with exactly the 52 listed courses (50
# rama-17 records from the committed official evidence -- name, 2 ש"ס,
# tcid 7583 timetable semesters -- plus 1884-0101/0102 from official IMS
# 2026 pages: name, 2 semester hours, offered A+B). 28 of the 52 do not
# exist in the engineering catalog file at all; the builder must load the
# program's own file, never that one. Assessment types for the 50 rama
# courses stay unrecorded (prerequisites-and-assessment gap).
KNOWN_GENERAL_NOT_IN_ENGINEERING_CATALOG = {
    "0609-1012", "0609-1013-01", "0609-1022", "0609-1023", "0609-1221",
    "0612-2143", "0612-6050", "0612-6052", "0631-2483", "0631-4188",
    "0659-5155", "0659-6126", "0669-6187", "0669-6207", "0671-1054",
    "0671-1127", "0671-2063", "0671-2126", "0671-2521", "0671-2537",
    "0671-2558", "0671-2648", "0671-2673", "0671-2674", "0677-1061",
    "0677-1515", "1884-0101", "1884-0102",
}

# Source conflicts recorded in the spec: 0368-3236 is listed twice in the
# תשפ"ז cache (cancelled 3 ש"ס + active 4 ש"ס); the spec lists it once.
KNOWN_SOURCE_CONFLICTS = {"0368-3236"}


def _program():
    return get_program(PROGRAM_ID)


def _spec():
    return load_spec(spec_path(_program()))


def _sources(program):
    """Committed data sources; board paths mirror the live gates (early window
    is always Years 1-2), plus the evidence file the coverage gate reads."""
    return {
        "spec": spec_path(program),
        "board": DATA / "boards" / f"{program.id}.json",
        "early_years": DATA / "boards" / f"{program.base}_years_1_2_{program.year}.json",
        "semester_board": DATA / "parsed_json" / program.board_json_file,
        "evidence": spec_path(program).parent / "evidence.json",
    }


def _referenced(spec):
    """Mandatory + category course ids (the general requirement is separate)."""
    ids = {m.course_id for m in spec.mandatory_courses}
    for cat in spec.categories:
        ids |= set(cat.course_ids)
    return ids


def _universe(spec):
    return _referenced(spec) | set(spec.general_requirement["course_ids"])


def test_cs_is_still_draft_with_only_the_pinned_missing_sources():
    program = _program()
    assert program.status == "draft", (
        f"{PROGRAM_ID} is {program.status!r}, not draft: the live gates in "
        "test_live_program_data_gates.py now gate it -- move any still-open pins "
        "from this file there and delete this file."
    )
    sources = _sources(program)
    missing = {key for key, path in sources.items() if not path.exists()}
    assert missing == KNOWN_MISSING_SOURCES, (
        f"{PROGRAM_ID}: missing committed sources {sorted(missing)} "
        f"(pinned: {sorted(KNOWN_MISSING_SOURCES)}). A newly missing source is a "
        "regression; a pinned source that got committed must shrink the pin."
    )


def test_quota_and_category_minimums():
    """128 ש"ס total (47+43+32+6 per docs/cs-tau-source-audit.md; the spec
    carries the total and the category minimums, not the per-year split, so the
    split itself is not gated here). Category minimums + general = 42, implying
    86 mandatory ש"ס -- check_totals verifies it against facts (pinned below),
    so this asserts the spec's own arithmetic only."""
    spec = _spec()
    assert spec.total_required_credits == 128
    assert spec.degree_years == 3
    assert spec.group_minimums == {}

    categories = {
        cat.category_id: (cat.min_courses, cat.min_credits, len(cat.course_ids))
        for cat in spec.categories
    }
    assert categories == KNOWN_CATEGORIES
    for cat in spec.categories:
        assert cat.min_courses <= len(cat.course_ids), (
            f"{cat.category_id}: needs {cat.min_courses} courses but lists "
            f"{len(cat.course_ids)}"
        )
        assert len(set(cat.course_ids)) == len(cat.course_ids), (
            f"{cat.category_id}: duplicate course codes in pool"
        )

    general = spec.general_requirement
    assert general["category_id"] == "shaar_ruach"
    assert general["min_courses"] == 3
    assert general["credits_required"] == 6
    assert len(general["course_ids"]) == 52
    assert len(set(general["course_ids"])) == 52
    # Verified catalog since 2026-12-28 (pinned below).
    assert general["needs_review"] is False

    minimums = sum(cat.min_credits for cat in spec.categories)
    assert minimums == 36
    assert minimums + general["credits_required"] == 42
    assert spec.total_required_credits - 42 == 86  # implied mandatory ש"ס


def test_mandatory_placements_and_degree_length():
    spec = _spec()
    placements = {m.course_id: (m.year, m.semester) for m in spec.mandatory_courses}
    assert placements == KNOWN_MANDATORY_PLACEMENTS
    assert len(spec.mandatory_courses) == 19
    assert Counter(placements.values()) == Counter(
        {(1, "A"): 4, (1, "B"): 5, (2, "A"): 5, (2, "B"): 4, (3, "A"): 1}
    )
    assert {m.placement_rule for m in spec.mandatory_courses} == {"fixed_semester"}
    result = check_degree_length(spec)
    assert result.passed and result.problems == []


def test_double_counting_is_exactly_the_allowed_list():
    spec = _spec()
    result = check_double_counting(spec)
    assert result.passed and result.problems == []
    assert spec.double_counting == "allowed_listed"
    assert set(spec.allowed_double_counted) == KNOWN_MULTI_HOME

    homes = {}
    for m in spec.mandatory_courses:
        homes.setdefault(m.course_id, []).append("mandatory")
    for cat in spec.categories:
        for cid in cat.course_ids:
            homes.setdefault(cid, []).append(cat.category_id)
    for cid in spec.general_requirement["course_ids"]:
        homes.setdefault(cid, []).append("general")
    multi = {cid for cid, where in homes.items() if len(where) > 1}
    assert multi == KNOWN_MULTI_HOME
    assert len(homes) == 162
    assert {c.course_id for c in spec.source_conflicts} == KNOWN_SOURCE_CONFLICTS


def test_official_facts_gate_credits_offering_and_totals():
    """Official facts for tcid 7583 exist since 2026-12-27 (refresh --offline
    from the 2026-12-25 tochniot cache; live GraphQL still times out through
    the proxy): all 162 universe courses have a 7583 view and credits
    (1884-0101/0102 closed 2026-12-28 from official IMS syllabus pages:
    2 semester hours, offered A+B), offering for 159. Credits/offering/
    totals now gate; the exact remaining warnings are pinned."""
    program, spec = _program(), _spec()
    facts = load_program_facts(program.source_year, program.source_ids["tcid"])
    assert len(facts) == 162
    assert _universe(spec) <= set(facts)

    known = check_courses_known(spec, facts)
    assert known.passed
    assert known.problems == [
        "warn: offering unknown for 0368-3090",
        "warn: offering unknown for 0368-3429",
        "warn: offering unknown for 0368-3568",
    ]

    offered = check_mandatory_offered(spec, facts)
    assert offered.passed and offered.problems == []

    totals = check_totals(spec, facts)
    assert totals.passed and totals.problems == []


def _board(program, key):
    return json.loads(_sources(program)[key].read_text(encoding="utf-8"))


def _placed(board):
    return [(sem["semester_id"], c) for sem in board["semesters"] for c in sem["courses"]]


def _repository(board):
    return board["metadata"].get("program_repository_courses") or []


def _categories(board):
    return board["metadata"]["program_requirements_categories"]["categories"]


def _mandatory_records(program):
    """Placed mandatory courses from both windows, merged by course_id: a field
    counts as present if either window's record carries it."""
    merged = {}
    for key in ("early_years", "board"):
        for _sem, course in _placed(_board(program, key)):
            record = merged.setdefault(course["course_id"], {})
            for field, value in course.items():
                if value not in (None, "", []) or field not in record:
                    record[field] = value
    return merged


def test_mandatory_courses_carry_official_syllabus_assessment():
    """Closed 2026-12-27: all 19 mandatory courses carry
    syllabus_assessment_he read from their official IMS syllabus pages
    (year 2026) through the existing syllabus parser, stored in the facts
    snapshot and carried to both boards by the builder. Nothing is inferred
    from a course name or type; category/general assessment stays unknown."""
    mandatory = set(KNOWN_MANDATORY_PLACEMENTS)
    with_assessment = set()
    seen = set()
    for path in sorted((DATA / "boards").glob("*.json")):
        board = json.loads(path.read_text(encoding="utf-8"))
        rows = [c for sem in board.get("semesters", []) for c in sem.get("courses", [])]
        rows += (board.get("metadata") or {}).get("program_repository_courses") or []
        for course in rows:
            if course.get("course_id") in mandatory:
                seen.add(course["course_id"])
                if (course.get("syllabus_assessment_he") or "").strip() \
                        or course.get("assessment_type"):
                    with_assessment.add(course["course_id"])
    assert seen == mandatory, (
        f"mandatory CS courses on committed boards: {sorted(seen)} "
        f"(expected all 19 placed on the CS window boards)"
    )
    assert with_assessment == mandatory  # all 19 carry official assessment


def _prereq_leaves(expression):
    if not expression:
        return set()
    if "course" in expression:
        return {expression["course"]}
    leaves = set()
    for key in ("all", "any"):
        for sub in expression.get(key) or []:
            leaves |= _prereq_leaves(sub)
    return leaves


def test_prerequisite_coverage_is_complete_and_references_resolve():
    """EE/live-gate style: every CS universe course has a prerequisite
    record attributed to a CS board, statuses are exactly the pinned
    counts, and every prerequisite/corequisite leaf resolves to a universe
    course, a documented external course, or another program's course.
    The retired external leaves are pinned exact-set above."""
    spec = _spec()
    catalog = json.loads((DATA / "prerequisites" / "tau.json").read_text(encoding="utf-8"))
    universe = _universe(spec)
    assert len(universe) == 162
    board_stems = {"computer_science_2027", "computer_science_years_1_2_2027"}
    entries = {cid: entry for cid, entry in catalog["courses"].items()
               if board_stems & set(entry.get("boards") or [])}
    assert set(entries) == universe, (
        f"{PROGRAM_ID}: prerequisite coverage mismatch: "
        f"no-record={sorted(universe - set(entries))}, "
        f"record-not-in-program={sorted(set(entries) - universe)}"
    )
    assert Counter(e["status"] for e in entries.values()) == KNOWN_PREREQ_STATUSES
    mandatory = set(KNOWN_MANDATORY_PLACEMENTS)
    assert Counter(entries[c]["status"] for c in mandatory) \
        == KNOWN_MANDATORY_PREREQ_STATUSES
    assert {c for c in universe if entries[c]["status"] == "not_in_catalog"} \
        == KNOWN_UNKNOWN_OFFERING
    assert not [c for c in universe if entries[c].get("needs_review")]

    external = set()
    for cid, entry in entries.items():
        leaves = _prereq_leaves(entry.get("expression")) \
            | _prereq_leaves(entry.get("corequisites"))
        assert cid not in leaves, f"{PROGRAM_ID}: {cid} is its own prerequisite"
        external |= leaves - universe
    documented = set(catalog.get("referenced_courses") or {}) | set(catalog["courses"])
    assert not external - documented, (
        f"{PROGRAM_ID}: prerequisites pointing at undocumented courses: "
        f"{sorted(external - documented)}"
    )
    referenced = catalog.get("referenced_courses") or {}
    retired = {cid for cid in external
               if cid in referenced and not referenced[cid].get("catalog", {}).get("found")}
    assert retired == KNOWN_RETIRED_EXTERNAL_PREREQS


def test_unenforced_rules_and_known_gaps_are_exactly_pinned():
    spec = _spec()
    assert {r.rule_id for r in spec.course_rules if r.enforced_by == "none"} \
        == KNOWN_UNENFORCED_RULES
    assert len(spec.course_rules) == 6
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


def test_min_credits_reach_the_board():
    """Closed by #232: every category reaches the board's category list with
    its exact min_credits, and check_board_carries_requirements passes. The
    general requirement's 6 stays carried numerically (3 x 2)."""
    spec = _spec()
    categories = _get_unified_categories(spec_to_program(spec))
    assert {c.get("category_id") for c in categories} == set(KNOWN_CATEGORIES) | {"shaar_ruach"}
    carried = {
        c["category_id"]: float(c["min_credits"])
        for c in categories if c.get("min_credits") is not None
    }
    assert carried == KNOWN_MIN_CREDITS_CARRIED

    result = check_board_carries_requirements(spec)
    assert result.passed and result.problems == []


def test_shaar_ruach_verified_catalog_ships_as_own_pool():
    """Closed 2026-12-28: CS שאר רוח is a verified per-program catalog
    (general_requirement.catalog_file, 52 records), not the engineering
    שער רוח file and not an empty pool. The built pool is exactly the 52
    listed courses, each named, 2 ש"ס, with an offered semester; on the
    committed boards it rides the 3-year window (Years 1-2 early board +
    Year-3 main board, never a Year 4). The institution config still
    names the shared category קורסי שער רוח; the program's own name_he
    (קורסי שאר רוח) is what boards carry."""
    spec = _spec()
    general = spec.general_requirement
    assert general["needs_review"] is False
    assert general["catalog_file"] == \
        "data/degrees/tau/computer_science/2027/shaar_ruach_catalog.json"

    catalog = json.loads((ROOT / general["catalog_file"]).read_text(encoding="utf-8"))
    records = {c["course_id"]: c for c in catalog["courses"]}
    assert set(records) == set(general["course_ids"]) and len(records) == 52
    for record in records.values():
        assert record["name_he"] and record["credits"] == 2
        assert record["weekly_hours"] == 2 and record["offered_semesters"]
        assert record["source_ids"]

    engineering = json.loads(
        (DATA / "general_courses_shaar_ruach.json").read_text(encoding="utf-8"))
    engineering_ids = {c["course_id"] for c in engineering["courses"]}
    assert len(engineering_ids) == 88
    assert set(general["course_ids"]) - engineering_ids == \
        KNOWN_GENERAL_NOT_IN_ENGINEERING_CATALOG

    built_pool = [
        c for c in _build_program_repository_courses(spec_to_program(spec))
        if c["category_id"] == "shaar_ruach"
    ]
    assert {c["course_id"] for c in built_pool} == set(general["course_ids"])
    assert {c["program_category_name_he"] for c in built_pool} == {"קורסי שאר רוח"}

    program = _program()
    for key, semesters in (("board", {"year_3_semester_a", "year_3_semester_b"}),
                           ("early_years", {"year_1_semester_a", "year_1_semester_b",
                                            "year_2_semester_a", "year_2_semester_b"})):
        pool = [c for c in _repository(_board(program, key))
                if c["category_id"] == "shaar_ruach"]
        assert {c["course_id"] for c in pool} == set(general["course_ids"]), key
        for course in pool:
            effective = set(course["effective_allowed_semesters"])
            assert effective and effective <= semesters, (key, course["course_id"])

    institution = load_institution(spec.institution)["generalRequirement"]
    assert institution["categoryId"] == "shaar_ruach"
    assert institution["nameHe"] == "קורסי שער רוח"
    assert general["name_he"] == "קורסי שאר רוח"
    # Carried numerically: 3 courses x 2 credits = the stated 6.
    assert general["min_courses"] * institution["creditsPerCourse"] \
        == general["credits_required"]


def test_evidence_coverage_fully_mapped():
    """Coverage mapped 2026-12-27, like ME/EE: every one of the 1464 evidence
    items is accounted for (601 mapped to a spec home, 863 not_planning_rule
    with a stated reason) and check_coverage passes. The 888 faculty-
    regulations (pdf:*) sentences were read individually; the planning ones
    map to the english/year-two rules, general_requirement,
    catalog_year_policy, degree_years, total_required_credits or the
    prerequisites / registration-admission known gaps. Mapping surfaced two
    mutually-exclusive pairs (excl-* rules, evaluator-enforced since 2026-12-27).
    Still open, not coverage: the 160 IMS items are not_fetched (offline
    collection), so freshness cannot pass until they are fetched live."""
    from app.degrees.evidence import EvidenceItem
    from app.degrees.spec import MappedTo

    spec = _spec()
    path = spec_path(_program()).parent / "evidence.json"
    items = [EvidenceItem(**i) for i in json.loads(path.read_text(encoding="utf-8"))]
    assert Counter(i.kind for i in items) == {
        "course_fact": 317, "course_listing": 193, "policy_text": 12,
        "program_text": 3, "rule_text": 922, "section": 17,
    }
    assert len(spec.coverage) == len(items) == 1464
    by_kind = Counter(
        (i.kind, "mapped" if isinstance(spec.coverage[i.id], MappedTo) else "not_planning")
        for i in items
    )
    assert by_kind == {
        ("course_fact", "mapped"): 317,
        ("course_listing", "mapped"): 192,
        ("course_listing", "not_planning"): 1,  # cancelled 0368-3236 listing
        ("policy_text", "not_planning"): 12,
        ("program_text", "not_planning"): 3,
        ("rule_text", "mapped"): 75,
        ("rule_text", "not_planning"): 847,
        ("section", "mapped"): 17,
    }
    result = check_coverage(items, spec)
    assert result.passed and result.problems == []
    ims = [i for i in items if i.id.startswith("tau:ims:")]
    assert len(ims) == 160 and all(i.data.get("not_fetched") for i in ims)
    excl = {r.rule_id: r.course_ids for r in spec.course_rules
            if r.kind == "mutually_exclusive"}
    assert excl == {
        "excl-0368-3273-0365-2304": ["0368-3273", "0365-2304"],
        "excl-0368-3095-0368-3079": ["0368-3095", "0368-3079"],
    }


def test_boards_place_mandatory_with_names_hours_and_credits():
    """Board-level gate, EE-style: the two window boards place exactly the
    spec's 19 mandatory courses (18 early + 0368-3133 on the Year-3 board),
    each named, with weekly hours and credits summing to the implied 86 ש"ס
    mandatory quota. Names prove the builder's evidence-listing fallback:
    facts carry an IMS name for only 25/162 universe courses, yet every
    placed and repository course is named (the two entrepreneurship
    שאר רוח courses got official IMS names 2026-12-28)."""
    program, spec = _program(), _spec()
    mandatory = _mandatory_records(program)
    assert set(mandatory) == set(KNOWN_MANDATORY_PLACEMENTS)
    for cid, course in mandatory.items():
        assert course.get("name_he"), f"{program.id}: mandatory {cid} has no name_he"
        assert course.get("weekly_hours"), f"{program.id}: mandatory {cid} has no weekly_hours"
        assert course.get("credits") is not None, f"{program.id}: mandatory {cid} has no credits"
    assert sum(c["credits"] for c in mandatory.values()) == 86

    board, early = _board(program, "board"), _board(program, "early_years")
    assert [sem["semester_id"] for sem in board["semesters"]] == [
        "year_3_semester_a", "year_3_semester_b"]
    assert [cid for _sem, cid in
            [(s, c["course_id"]) for s, c in _placed(board)]] == ["0368-3133"]
    assert len(_placed(early)) == 18
    # Main board repository is the full category pool (91) plus the 52
    # verified שאר רוח courses; the early window is confined to the
    # categories the official program allows in Years 1-2 (core 13 + math
    # elective 11 + שאר רוח 52; elective/workshop/seminar are Year-3
    # categories and no longer leak into the early window).
    for key, window, size in (("board", board, 143), ("early_years", early, 76)):
        repository = _repository(window)
        assert len(repository) == size, f"{program.id}/{key}: repository {len(repository)} != {size}"
        unnamed = {c["course_id"] for c in repository if not c.get("name_he")}
        assert unnamed == set(), f"{program.id}/{key}: unnamed repository {sorted(unnamed)}"
        no_credits = {c["course_id"] for c in repository if c.get("credits") is None}
        assert no_credits == set(), f"{program.id}/{key}: credit-less repository {sorted(no_credits)}"

    facts = load_program_facts(program.source_year, program.source_ids["tcid"])
    evidence = json.loads(
        (spec_path(program).parent / "evidence.json").read_text(encoding="utf-8"))
    listed = {i["course_id"] for i in evidence
              if i["kind"] == "course_listing" and i.get("course_id")
              and i.get("raw_text") and not i.get("cancelled")}
    named = {cid for cid, fact in facts.items()
             if (fact.get("ims") or {}).get("name_he")} | listed
    assert _universe(spec) - named == KNOWN_UNNAMED_COURSES


def test_board_semester_data_distinguishes_not_offered():
    """Same distinction as the EE/live gates, with CS's exact unknown set: a
    repository course with no offered semester is legitimate only when
    verified not offered (offered_in_year is False) or pinned unknown above;
    placed mandatory courses carry legal semesters and are never not-offered."""
    program = _program()
    for cid, course in _mandatory_records(program).items():
        assert course.get("effective_allowed_semesters"), (
            f"{program.id}: mandatory {cid} has no effective_allowed_semesters"
        )
        assert course.get("offered_in_year") is not False, (
            f"{program.id}: mandatory {cid} is placed but offered_in_year is False"
        )
    # The three unknown-offering courses sit in Year-3 categories, so only
    # the main board's repository contains them; the confined early window
    # has none.
    for key, expected_unknown in (("board", KNOWN_UNKNOWN_OFFERING),
                                  ("early_years", set())):
        unknown = set()
        for course in _repository(_board(program, key)):
            no_semester = not course.get("offered_semesters")
            not_offered = course.get("offered_in_year") is False
            if no_semester and not not_offered:
                unknown.add(course["course_id"])
                assert course.get("offered_in_year") is None, (
                    f"{program.id}/{key}: {course['course_id']} has no semester "
                    f"but offered_in_year={course.get('offered_in_year')!r}"
                )
            assert not (not_offered and not no_semester), (
                f"{program.id}/{key}: {course['course_id']} is not-offered but "
                f"lists offered_semesters={course.get('offered_semesters')!r}"
            )
        assert unknown == expected_unknown, (
            f"{program.id}/{key}: unknown-offering repository {sorted(unknown)} "
            f"(pinned: {sorted(expected_unknown)})"
        )


def test_boards_have_no_duplicate_course_codes():
    """EE-style duplicate/coverage gate: no repository duplicates, nothing both
    placed and in the repository, no cross-window placement, category listings
    duplicate exactly the spec's allowed_double_counted, and the category
    union (general requirement included, verified catalog since
    2026-12-28) is exactly the repository."""
    program, spec = _program(), _spec()
    boards = {key: _board(program, key) for key in ("board", "early_years")}
    placed = {key: _placed(board) for key, board in boards.items()}
    for key, board in boards.items():
        repo_ids = [c["course_id"] for c in _repository(board)]
        dups = sorted(cid for cid, n in Counter(repo_ids).items() if n > 1)
        assert not dups, f"{program.id}/{key}: duplicate repository course codes {dups}"
        placed_ids = {c["course_id"] for _sem, c in placed[key]}
        assert not placed_ids & set(repo_ids), (
            f"{program.id}/{key}: courses both placed and in repository: "
            f"{sorted(placed_ids & set(repo_ids))}"
        )
    overlap = ({c["course_id"] for _sem, c in placed["board"]}
               & {c["course_id"] for _sem, c in placed["early_years"]})
    assert overlap == set(), f"{program.id}: placed on both windows: {sorted(overlap)}"

    assert spec.double_counting == "allowed_listed"
    category_ids = [cid for cat in _categories(boards["board"])
                    for cid in cat["course_ids"]]
    dups = {cid for cid, n in Counter(category_ids).items() if n > 1}
    assert dups == set(spec.allowed_double_counted) == KNOWN_MULTI_HOME
    repo_ids = {c["course_id"] for c in _repository(boards["board"])}
    assert set(category_ids) == repo_ids, (
        f"{program.id}: category/repository mismatch: "
        f"listed-not-in-repository={sorted(set(category_ids) - repo_ids)}, "
        f"in-repository-uncategorized={sorted(repo_ids - set(category_ids))}"
    )
    general = next(cat for cat in _categories(boards["board"])
                   if cat["category_id"] == "shaar_ruach")
    assert set(general["course_ids"]) == set(spec.general_requirement["course_ids"])
    assert set(general["course_ids"]) <= repo_ids  # verified pool ships


def test_board_quota_and_category_consistency():
    """Quota agreement between spec and boards and category fillability from
    offered courses (EE-style), general requirement included: its verified
    52-course pool fills the 3-course / 6 ש"ס minimum from offered
    courses alone."""
    program, spec = _program(), _spec()
    board, early = _board(program, "board"), _board(program, "early_years")
    requirements = board["metadata"]["program_requirements_categories"]
    assert requirements["total_required_hours"] == spec.total_required_credits == 128
    early_placed = {c["course_id"]: c for _sem, c in _placed(early)}
    early_total = early["metadata"]["program_requirements_categories"]["total_required_hours"]
    assert early_total == sum(c.get("weekly_hours") or 0 for c in early_placed.values())

    board_categories = {cat["category_id"]: cat for cat in _categories(board)}
    for category in spec.categories:
        on_board = board_categories[category.category_id]
        assert set(on_board["course_ids"]) == set(category.course_ids)
        assert on_board["min_courses"] == category.min_courses
        assert float(on_board["min_credits"]) == category.min_credits
    general = board_categories["shaar_ruach"]
    assert general["min_courses"] == spec.general_requirement["min_courses"] == 3

    repository = {c["course_id"]: c for c in _repository(board)}
    offered = {cid for cid, c in repository.items()
               if c.get("offered_in_year") is not False}
    for category in spec.categories:
        fillable = len(set(category.course_ids) & offered)
        assert category.min_courses <= fillable, (
            f"{program.id}: {category.category_id} needs {category.min_courses} "
            f"courses but only {fillable} listed courses are offered/unknown"
        )
        fillable_credits = sum(repository[cid]["credits"]
                               for cid in set(category.course_ids) & offered)
        assert category.min_credits <= fillable_credits, (
            f"{program.id}: {category.category_id} needs {category.min_credits} "
            f"ש\"ס but offered/unknown courses carry {fillable_credits}"
        )
    general_offered = set(general["course_ids"]) & offered
    assert len(general_offered) == 52
    assert general["min_courses"] <= len(general_offered)
    assert sum(repository[cid]["credits"] for cid in general_offered) \
        >= spec.general_requirement["credits_required"]
