"""Live-gate readiness for electrical_engineering_2027 while it is still draft.

``test_live_program_data_gates.py`` is registry-driven over ``status == "live"``
programs only, so the EE draft was never gated there: flipping it live would have
switched those checks on against unmapped data. This file runs the same checks
(mandatory hours/credits/assessment, offered/not-offered semester distinction,
duplicate course codes, prerequisite referential integrity, board/spec quota and
category agreement, category fillability) against EE *as a draft* -- it changes no
status, no course data and no ``enforced_by`` value.

Honest-gate convention, same as the live gates: a real gap is pinned below as an
exact set with its reason. The gate stays green only while the gap is exactly the
pinned one -- a new gap fails, and closing a pinned gap fails until the pin is
shrunk. Never widen a pin to make a red gate pass, and never edit course data to
satisfy a gate: a missing datum is a finding to report, not a value to guess.
``docs/data-gaps.md`` records what closes each pin.

When EE goes live, the registry-driven live gates take over: move any still-open
pins there (keyed by program id, like the ME pins) and delete this file. The
draft-status assertion below is the tripwire that forces that move.

Findings at introduction (2026-12-24, main fa74be6): quota (179), early-window
subtotal (92), spec/board category agreement, category fillability, the track
group minimum (12 of 82 offered pool courses), prerequisite coverage (215/215,
no dangling or self references), offered-semester consistency and spec-mandatory
vs placed all already pass. The pins below are the whole remaining data gap.
"""
import json
from collections import Counter
from pathlib import Path

from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PROGRAM_ID = "electrical_engineering_2027"

# Committed sources the live gates require that EE does not have yet. The spec and
# both window boards are committed, but the registry's boardJsonFile
# (electrical_engineering_semester_board_2027.json) has no committed file under
# data/parsed_json/ -- only the ME 2027 semester board is there. A live flip would
# make test_live_programs_have_committed_data_or_pinned_exception fail on this
# partial source set. What closes it: committing that semester board through the
# normal build pipeline (not hand-writing it), then shrinking this pin to empty.
KNOWN_MISSING_SOURCES = {"semester_board"}

# Mandatory courses with no assessment information on either board (24 of 29; only
# 0512-3514, 0512-3526, 0512-3543, 0512-3581, 0512-3582 carry
# syllabus_assessment_he). All 21 Years 1-2 mandatory courses are in the set --
# that board's builder carries no syllabus/assessment fields, the same root cause
# as the 21 pinned ME courses -- plus 3 main-board courses (0512-3513, 0512-4000,
# 0512-4001). assessment_type is null everywhere (AI-only field), so the syllabus
# text is the only assessment datum. What closes each: the course's official TAU
# syllabus page through the existing syllabus pipeline; see docs/data-gaps.md.
# Do not infer an assessment from the course name or type.
KNOWN_MANDATORY_WITHOUT_ASSESSMENT = {
    "0509-1117", "0509-1118", "0509-1724", "0509-1745", "0509-1746",
    "0509-1747", "0509-1820", "0509-1829", "0509-1834", "0509-2801",
    "0509-2843", "0509-2844", "0509-2846", "0512-2508", "0512-2510",
    "0512-2525", "0512-2532", "0512-2830", "0512-2832", "0512-2835",
    "0512-3513", "0512-3561", "0512-4000", "0512-4001",
}

# Mandatory courses whose official weekly hours are genuinely zero, not missing:
# 0512-4001 (פרוייקט שלב א') is listed by TAU with 0 credits / 0 weekly hours
# (data/official/tau_course_facts_2026.json, program 7622 view; the 6-credit
# project load sits in 0512-4000, פרוייקט שלב ב'). Any other zero/None is a gap.
KNOWN_ZERO_HOUR_MANDATORY = {"0512-4001"}

# Courses placed on both window boards. EE has none today; pinned empty so a
# cross-window placement (the ME 0542-2500 pattern) is a deliberate, documented
# encoding decision rather than a silent duplicate.
KNOWN_CROSS_WINDOW_PLACEMENT = set()

# Prerequisite leaves outside the program that are documented in
# data/prerequisites/tau.json referenced_courses but no longer exist in the TAU
# catalog (retired numbers the registrar still lists as prerequisites). Of the 12:
# - 0509-1824, 0509-1843, 0509-1845, 0512-3632 have an approved equivalence in
#   data/prerequisites/equivalences.json (registrar_listed);
# - 0509-1846, 0512-2507, 0512-2509, 0512-2526, 0512-2531, 0671-1035 need none:
#   every requirement listing them also lists a current alternative in the same
#   "any" group, so the prerequisite is satisfiable as listed;
# - 0512-4262 (sole prerequisite of 0512-4263) and 0555-2250 (in the "all" group
#   of 0555-3240) are genuinely unresolved -- both are already recorded under
#   "unresolved" in equivalences.json / docs/data-audit/catalog-audit.md, with no
#   official equivalence to apply. Those two elective courses cannot be shown
#   prerequisite-satisfiable from current catalog data; that is a finding, not a
#   value to guess.
# Pinned so a new retired reference is a visible finding, not a silent one.
KNOWN_RETIRED_EXTERNAL_PREREQS = {
    "0509-1824", "0509-1843", "0509-1845", "0509-1846", "0512-2507",
    "0512-2509", "0512-2526", "0512-2531", "0512-3632", "0512-4262",
    "0555-2250", "0671-1035",
}


def _program():
    return get_program(PROGRAM_ID)


def _sources(program):
    """Committed data sources; board paths mirror the live gates (early window is
    always Years 1-2)."""
    return {
        "spec": spec_path(program),
        "board": DATA / "boards" / f"{program.id}.json",
        "early_years": DATA / "boards" / f"{program.base}_years_1_2_{program.year}.json",
        "semester_board": DATA / "parsed_json" / program.board_json_file,
    }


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


def _universe(program):
    """Every course code the program knows: placed mandatory + main repository."""
    return set(_mandatory_records(program)) | {
        c["course_id"] for c in _repository(_board(program, "board"))
    }


def test_ee_is_still_draft_with_only_the_pinned_missing_source():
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


def test_mandatory_courses_have_hours_credits_and_assessment():
    program = _program()
    mandatory = _mandatory_records(program)
    assert mandatory, f"{program.id}: no placed mandatory courses"

    no_hours = {cid for cid, c in mandatory.items() if not c.get("weekly_hours")}
    assert no_hours == KNOWN_ZERO_HOUR_MANDATORY, (
        f"{program.id}: mandatory courses without weekly_hours: {sorted(no_hours)}"
    )
    no_credits = {cid for cid, c in mandatory.items() if c.get("credits") is None}
    assert not no_credits, (
        f"{program.id}: mandatory courses without credits: {sorted(no_credits)}"
    )

    no_assessment = {
        cid for cid, c in mandatory.items()
        if not (c.get("syllabus_assessment_he") or "").strip()
        and not c.get("assessment_type")
    }
    assert no_assessment == KNOWN_MANDATORY_WITHOUT_ASSESSMENT, (
        f"{program.id}: mandatory courses without assessment information: "
        f"{sorted(no_assessment)} (pinned: "
        f"{sorted(KNOWN_MANDATORY_WITHOUT_ASSESSMENT)})"
    )


def test_semester_data_distinguishes_not_offered():
    """Same distinction as the live gates: a repository course with no offered
    semester is legitimate only when verified not offered this year
    (offered_in_year is False), and the two must agree exactly; placed mandatory
    courses must carry legal semesters and never be not-offered."""
    program = _program()
    for cid, course in _mandatory_records(program).items():
        assert course.get("effective_allowed_semesters"), (
            f"{program.id}: mandatory {cid} has no effective_allowed_semesters"
        )
        assert course.get("offered_in_year") is not False, (
            f"{program.id}: mandatory {cid} is placed but offered_in_year is False"
        )
    for key in ("board", "early_years"):
        for course in _repository(_board(program, key)):
            no_semester = not course.get("offered_semesters")
            not_offered = course.get("offered_in_year") is False
            assert no_semester == not_offered, (
                f"{program.id}/{key}: repository {course['course_id']} has "
                f"offered_semesters={course.get('offered_semesters')!r} but "
                f"offered_in_year={course.get('offered_in_year')!r}; a missing "
                "semester must mean verified not-offered, never unknown"
            )


def test_no_duplicate_course_codes():
    program = _program()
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
        # Placed twice on one board only as an annual course spanning both semesters.
        by_id = {}
        for sem, course in placed[key]:
            by_id.setdefault(course["course_id"], []).append((sem, course))
        for cid, rows in by_id.items():
            if len(rows) == 1:
                continue
            assert all(c.get("is_annual") for _sem, c in rows), (
                f"{program.id}/{key}: {cid} placed {len(rows)} times but is not annual"
            )
            assert {sem for sem, _c in rows} == set(rows[0][1].get("spans_semesters") or []), (
                f"{program.id}/{key}: annual {cid} placements do not match spans_semesters"
            )

    overlap = ({c["course_id"] for _sem, c in placed["board"]}
               & {c["course_id"] for _sem, c in placed["early_years"]})
    assert overlap == KNOWN_CROSS_WINDOW_PLACEMENT, (
        f"{program.id}: courses placed on both window boards: {sorted(overlap)}"
    )

    # Categories vs repository. Unlike ME, EE categories do not partition the
    # repository: a course may belong to several tracks, and the spec records
    # exactly which courses may double-count (double_counting="allowed_listed").
    # So the honest check is not "no duplicates" but "the duplicated set is
    # exactly the spec's allowed list" -- an unlisted multi-track course, or a
    # listed course that stopped being multi-track, both fail. Coverage still
    # partitions: nothing listed-but-absent, nothing uncategorized.
    spec = load_spec(spec_path(program))
    assert spec.double_counting == "allowed_listed", (
        f"{program.id}: spec double_counting is {spec.double_counting!r}; the "
        "category-duplicate check below assumes allowed_listed"
    )
    category_ids = [cid for cat in _categories(boards["board"]) for cid in cat["course_ids"]]
    dups = {cid for cid, n in Counter(category_ids).items() if n > 1}
    assert dups == set(spec.allowed_double_counted), (
        f"{program.id}: courses in several categories {sorted(dups)} != spec "
        f"allowed_double_counted {sorted(spec.allowed_double_counted)}"
    )
    repo_ids = {c["course_id"] for c in _repository(boards["board"])}
    assert set(category_ids) == repo_ids, (
        f"{program.id}: category/repository mismatch: "
        f"listed-not-in-repository={sorted(set(category_ids) - repo_ids)}, "
        f"in-repository-uncategorized={sorted(repo_ids - set(category_ids))}"
    )

    # The spec's mandatory list is exactly what the two boards place.
    placed_ids = {c["course_id"] for rows in placed.values() for _sem, c in rows}
    assert {m.course_id for m in spec.mandatory_courses} == placed_ids, (
        f"{program.id}: spec mandatory vs placed mismatch: "
        f"spec-only={sorted({m.course_id for m in spec.mandatory_courses} - placed_ids)}, "
        f"placed-only={sorted(placed_ids - {m.course_id for m in spec.mandatory_courses})}"
    )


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


def test_prerequisite_references_resolve():
    """Every course in the program has a prerequisite record, and every
    prerequisite (and corequisite) leaf resolves to a course in the program, a
    documented external course (referenced_courses), or a course on another
    program's board. A leaf that resolves nowhere is a dangling reference."""
    program = _program()
    path = DATA / "prerequisites" / f"{program.institution}.json"
    assert path.exists(), f"{program.id}: no prerequisite source at {path}"
    catalog = json.loads(path.read_text(encoding="utf-8"))
    board_stems = {_sources(program)[key].stem for key in ("board", "early_years")}
    entries = {cid: entry for cid, entry in catalog["courses"].items()
               if board_stems & set(entry.get("boards") or [])}
    universe = _universe(program)
    assert set(entries) == universe, (
        f"{program.id}: prerequisite coverage mismatch: "
        f"no-record={sorted(universe - set(entries))}, "
        f"record-not-in-program={sorted(set(entries) - universe)}"
    )

    external = set()
    for cid, entry in entries.items():
        leaves = (_prereq_leaves(entry.get("expression"))
                  | _prereq_leaves(entry.get("corequisites")))
        assert cid not in leaves, f"{program.id}: {cid} is its own prerequisite"
        external |= leaves - universe
    documented = set(catalog.get("referenced_courses") or {}) | set(catalog["courses"])
    dangling = external - documented
    assert not dangling, (
        f"{program.id}: prerequisites pointing at undocumented courses: "
        f"{sorted(dangling)}"
    )

    referenced = catalog.get("referenced_courses") or {}
    retired = {cid for cid in external
               if cid in referenced
               and not referenced[cid].get("catalog", {}).get("found")}
    assert retired == KNOWN_RETIRED_EXTERNAL_PREREQS, (
        f"{program.id}: external prerequisites missing from the current catalog: "
        f"{sorted(retired)} (pinned: {sorted(KNOWN_RETIRED_EXTERNAL_PREREQS)})"
    )


def test_quota_and_category_consistency():
    """Quota agreement between spec and boards, and categories fillable from the
    courses actually offered. The two boards' total_required_hours mean
    different things (main = degree quota, Years 1-2 = window placed-hours
    subtotal); both are pinned to their meaning, as in the live gates."""
    program = _program()
    spec = load_spec(spec_path(program))
    board, early = _board(program, "board"), _board(program, "early_years")
    requirements = board["metadata"]["program_requirements_categories"]
    assert requirements["total_required_hours"] == spec.total_required_credits, (
        f"{program.id}: board total_required_hours "
        f"{requirements['total_required_hours']} != spec total_required_credits "
        f"{spec.total_required_credits}"
    )
    early_placed = {c["course_id"]: c for _sem, c in _placed(early)}
    early_total = early["metadata"]["program_requirements_categories"]["total_required_hours"]
    assert early_total == sum(c.get("weekly_hours") or 0 for c in early_placed.values()), (
        f"{program.id}: Years 1-2 total_required_hours {early_total} is not the "
        "window's placed weekly-hours subtotal it currently encodes"
    )

    board_categories = {cat["category_id"]: cat for cat in _categories(board)}
    for category in spec.categories:
        on_board = board_categories.get(category.category_id)
        assert on_board is not None, (
            f"{program.id}: category {category.category_id} missing from board"
        )
        assert set(on_board["course_ids"]) == set(category.course_ids), (
            f"{program.id}: category {category.category_id} course list differs "
            "spec vs board"
        )
        assert on_board["min_courses"] == category.min_courses, (
            f"{program.id}: category {category.category_id} min_courses differs "
            "spec vs board"
        )
    general = spec.general_requirement or {}
    if general:
        on_board = board_categories.get(general["category_id"])
        assert on_board is not None, (
            f"{program.id}: general requirement missing from board categories"
        )
        assert set(on_board["course_ids"]) == set(general["course_ids"])
        assert on_board["min_courses"] == general["min_courses"]

    repository = {c["course_id"]: c for c in _repository(board)}
    offered = {cid for cid, c in repository.items()
               if c.get("offered_in_year") is not False}
    for cat in _categories(board):
        fillable = len(set(cat["course_ids"]) & offered)
        assert (cat["min_courses"] or 0) <= fillable, (
            f"{program.id}: category {cat['category_id']} needs "
            f"{cat['min_courses']} courses but only {fillable} of its listed "
            "courses are offered this year"
        )
    for group, minimum in spec.group_minimums.items():
        pool = {cid for cat in spec.categories if cat.group == group
                for cid in cat.course_ids}
        assert minimum <= len(pool & offered), (
            f"{program.id}: group {group} needs {minimum} courses but only "
            f"{len(pool & offered)} offered courses are in the group"
        )
