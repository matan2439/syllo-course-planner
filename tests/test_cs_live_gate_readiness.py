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

CS is one stage behind EE: spec, evidence and official facts are committed
(2026-12-27), boards are not. There are no boards to run the board-level live
gates on (mandatory hours/assessment on placed courses, offered/not-offered
distinction, board/spec quota agreement, category fillability from offered
courses), so those gates are pinned here as missing sources plus the
spec-level facts that already determine their outcome (no assessment datum
for any mandatory course, no prerequisite record for any mandatory course).
Coverage was fully mapped 2026-12-27 (1464/1464, like ME/EE); the mapping
surfaced two mutually-exclusive course pairs and unmodeled
registration/admission constraints, pinned below.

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

from app.analysis.semester_board import (
    _SHAAR_RUACH_PATH,
    _SHAAR_RUACH_SEMESTER_IDS,
    _build_program_repository_courses,
)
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

# Committed sources the live gates require that CS does not have yet: spec
# (PR #231) and evidence (2026-12-27, from the 2026-12-25 tochniot cache) are
# committed, boards are not. A live flip would make
# test_live_programs_have_committed_data_or_pinned_exception fail on this
# partial source set. What closes each: building the boards through the
# normal pipeline, then shrinking this pin. Never hand-write a board to
# satisfy the gate.
KNOWN_MISSING_SOURCES = {"board", "early_years", "semester_board"}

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
# (enforced_by="none" on all four; check_rules_enforced fails on each).
KNOWN_UNENFORCED_RULES = {
    "core-substitutes-elective-one-way",
    "english-two-courses",
    "excl-0368-3095-0368-3079",
    "excl-0368-3273-0365-2304",
    "merhivei-daat-max-one",
    "year-two-gate",
}

# Official sources not yet read / not yet mapped (check_known_gaps fails on
# each). Closing one means reading the source and mapping what it says, never
# deleting the entry.
KNOWN_GAPS = {
    "prerequisites-and-assessment-unverified",
    "registration-admission-constraints-unmodeled",
    "shar-ruach-general-requirement-mismatch",
}

# Category min_credits now carried to the board (#232 enforces min_credits
# alongside min_courses): the exact official ש"ס minimums per category.
# The general requirement's 6 is carried numerically (3 x the institution's
# 2 credits per course) -- its unverified pool is pinned separately below.
KNOWN_MIN_CREDITS_CARRIED = {
    "cs_core": 12.0, "cs_elective": 9.0, "math_elective": 8.0,
    "cs_workshop": 5.0, "cs_seminar": 2.0,
}

# CS-universe courses (mandatory + categories + general = 162) that have a
# prerequisite record in data/prerequisites/tau.json: 25, of which 24 are
# general-requirement courses that also sit in the engineering שער רוח catalog
# and one is a core course (0368-3065). No mandatory course (0/19) and no
# elective/workshop/seminar/math course has a record, so prerequisite
# referential integrity cannot be gated for CS yet. Pinned exactly: a new
# record (or a lost one) fails until this pin is updated.
KNOWN_WITH_PREREQ_RECORD = {
    "0368-3065",
    "0609-1004", "0609-1005", "0609-1006", "0609-1007", "0609-1008",
    "0609-1009", "0609-1010", "0609-1011", "0609-1015", "0609-1017",
    "0609-1019", "0609-1020", "0609-1211", "0609-1212", "0631-1130",
    "0669-6175", "0671-1031", "0671-1045", "0671-1091", "0671-2649",
    "0672-1109", "0677-1514", "1880-0710", "1880-0901",
}

# שאר רוח (exact sciences) pool vs the only catalog file the builder can load
# from (data/general_courses_shaar_ruach.json, the engineering שער רוח pool,
# 88 courses). Since #233 the builder filters that file to a program's own
# verified course_ids and ships an empty pool while needs_review is true, so
# CS no longer inherits the engineering catalog -- but only 24 of the spec's
# 52 general courses exist in that file at all. These 28 official CS שאר רוח
# courses have no catalog record (name/semesters/assessment) anywhere, so
# even verifying the list could not offer them yet. The builder's default
# semester window is also year-3/4, but CS is a 3-year degree.
KNOWN_GENERAL_NOT_IN_CATALOG_FILE = {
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
    # The pool is not yet a verified catalog (pinned below).
    assert general["needs_review"] is True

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
    the proxy): all 162 universe courses have a 7583 view, credits for 160
    (only the two entrepreneurship שאר רוח courses 1884-0101/0102 are
    unstated), offering for 157. Credits/offering/totals now gate; the exact
    remaining warnings are pinned."""
    program, spec = _program(), _spec()
    facts = load_program_facts(program.source_year, program.source_ids["tcid"])
    assert len(facts) == 162
    assert _universe(spec) <= set(facts)

    known = check_courses_known(spec, facts)
    assert known.passed
    assert known.problems == [
        "warn: general requirement: 2 course(s) have no credits",
        "warn: offering unknown for 0368-3090",
        "warn: offering unknown for 0368-3429",
        "warn: offering unknown for 0368-3568",
    ]

    offered = check_mandatory_offered(spec, facts)
    assert offered.passed and offered.problems == []

    totals = check_totals(spec, facts)
    assert totals.passed and totals.problems == []


def test_mandatory_courses_have_no_assessment_datum_anywhere():
    """No CS board is committed and no mandatory course appears on any other
    committed board, so none of the 19 carries syllabus_assessment_he or
    assessment_type anywhere in the repo. What closes each: the course's
    official TAU syllabus page through the existing syllabus pipeline. Do not
    infer an assessment from the course name or type."""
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
    assert seen == set(), f"mandatory CS courses now on committed boards: {sorted(seen)}"
    assert with_assessment == set()
    assert mandatory - with_assessment == mandatory  # all 19 lack assessment


def test_prerequisite_coverage_is_exactly_the_pinned_records():
    spec = _spec()
    catalog = json.loads((DATA / "prerequisites" / "tau.json").read_text(encoding="utf-8"))
    universe = _universe(spec)
    assert len(universe) == 162
    with_record = universe & set(catalog["courses"])
    assert with_record == KNOWN_WITH_PREREQ_RECORD, (
        f"{PROGRAM_ID}: prerequisite records {sorted(with_record)} "
        f"(pinned: {sorted(KNOWN_WITH_PREREQ_RECORD)})"
    )
    mandatory = set(KNOWN_MANDATORY_PLACEMENTS)
    assert mandatory & set(catalog["courses"]) == set()  # 0/19 mandatory
    for cat in spec.categories:
        expected = {"cs_core": 1}.get(cat.category_id, 0)
        assert len(set(cat.course_ids) & set(catalog["courses"])) == expected, cat.category_id
    assert len(set(spec.general_requirement["course_ids"]) & set(catalog["courses"])) == 24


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


def test_shaar_ruach_pool_is_empty_until_a_verified_catalog_exists():
    """Since #233 the builder never offers CS the engineering שער רוח catalog:
    while the spec list needs_review, the built general pool is exactly empty
    and placeholders carry the 6 ש"ס quota. The remaining gap is the missing
    verified CS catalog itself -- 28 of the 52 listed courses have no record
    in the only catalog file, the default window assumes a 4th year, and the
    institution config still names the requirement קורסי שער רוח, not שאר רוח."""
    spec = _spec()
    assert _SHAAR_RUACH_PATH == Path("data/general_courses_shaar_ruach.json")
    assert _SHAAR_RUACH_SEMESTER_IDS == (
        "year_3_semester_a", "year_3_semester_b",
        "year_4_semester_a", "year_4_semester_b",
    )
    assert spec.degree_years == 3  # builder window assumes a 4th year
    assert spec.general_requirement["needs_review"] is True

    built_pool = [
        c for c in _build_program_repository_courses(spec_to_program(spec))
        if c["category_id"] == "shaar_ruach"
    ]
    assert built_pool == [], (
        f"CS general pool is no longer empty ({len(built_pool)} courses) -- "
        "a verified catalog may have landed; shrink this pin to the remaining gap."
    )

    catalog = json.loads((DATA / "general_courses_shaar_ruach.json").read_text(encoding="utf-8"))
    catalog_ids = {c["course_id"] for c in catalog["courses"]}
    assert len(catalog_ids) == 88
    pool = set(spec.general_requirement["course_ids"])
    assert pool - catalog_ids == KNOWN_GENERAL_NOT_IN_CATALOG_FILE
    assert len(pool & catalog_ids) == 24
    assert len(catalog_ids - pool) == 64

    institution = load_institution(spec.institution)["generalRequirement"]
    assert institution["categoryId"] == "shaar_ruach"
    assert institution["nameHe"] == "קורסי שער רוח"
    assert spec.general_requirement["name_he"] == "קורסי שאר רוח"
    # Carried numerically only: 3 courses x 2 credits = the stated 6.
    assert spec.general_requirement["min_courses"] * institution["creditsPerCourse"] \
        == spec.general_requirement["credits_required"]


def test_evidence_coverage_fully_mapped():
    """Coverage mapped 2026-12-27, like ME/EE: every one of the 1464 evidence
    items is accounted for (601 mapped to a spec home, 863 not_planning_rule
    with a stated reason) and check_coverage passes. The 888 faculty-
    regulations (pdf:*) sentences were read individually; the planning ones
    map to the english/year-two rules, general_requirement,
    catalog_year_policy, degree_years, total_required_credits or the
    prerequisites / registration-admission known gaps. Mapping surfaced two
    mutually-exclusive pairs (excl-* rules, enforced_by=none, pinned above).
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
