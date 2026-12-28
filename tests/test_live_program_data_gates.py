"""Data-completeness gates for every live program (roadmap 1.1/4.5, launch gate 1).

Registry-driven: the programs gated here come from ``data/config/programs.json``
(status ``live``), so a program that goes live is gated automatically -- and a live
program with no committed data to gate fails here instead of being silently skipped.

Not duplicated from the existing gates:
- ``test_degree_checks_consistency.py::test_me_spec_passes_all`` runs the spec checks
  (credits known, double counting, mandatory offered, totals fit/reachable, plannable)
  but hardcodes mechanical_engineering_2027;
- ``test_board_data_integrity.py`` compares the ME 2027 boards to the official facts
  snapshot.
This file adds what neither covers: live-program data coverage, mandatory
hours/assessment completeness on the committed boards, the offered/not-offered
semester distinction in the repository, duplicate course codes across boards and
categories, prerequisite referential integrity, and board/spec quota agreement.

Honest-gate convention (same as the pinned unenforced-rule set in
``test_me_coverage_committed.py``): a real data gap is pinned below as an exact set
with its reason. The gate stays green only while the gap is exactly the pinned one --
a new gap fails, and closing a pinned gap fails until the pin is shrunk. Never widen
a pin to make a red gate pass, and never edit course data to satisfy a gate: a
missing datum is a finding to report, not a value to guess.
"""
import json
from collections import Counter
from pathlib import Path

import pytest

from app.degrees.registry import load_registry
from app.degrees.spec import load_spec, spec_path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# Live programs whose board/spec are not committed to the repo, so CI has nothing to
# gate: their boards exist only as board_json in the database (api/board.ts), and the
# committed 2025 files under data/programs/ are skeletal (empty mandatory/category
# lists). Until their data is committed (spec + boards, like ME 2027), data quality
# for these programs is unverifiable in CI -- that is the finding this pin records.
KNOWN_NO_COMMITTED_DATA = {
    "mechanical_engineering_2025",
    "mechanical_engineering_biomedical_track_2025",
}

# Mandatory courses with no assessment information on either board. Reality check:
# assessment_type is an AI-only field and is null everywhere today (pinned as such by
# test_pdf_program.py), so the assessment datum that exists is the syllabus text
# (syllabus_assessment_he). The main (Years 3-4) board carries it for every mandatory
# course; the Years 1-2 board builder carries no syllabus/assessment fields for its
# mandatory courses, so they are missing it unless evidence already in the repo fills
# them: 0509-1815 and 0581-1111 were closed that way on 2026-12-21 (same-course
# records in the electrical-engineering boards, sourced from the official TAU 2026
# syllabus pages; curation overlay keeps them across rebuilds). The remaining 21 have
# no assessment evidence anywhere in the repo -- see docs/data-gaps.md for what closes
# each. Shrink as early-years enrichment lands; do not add courses here to silence a
# regression on the main board.
KNOWN_MANDATORY_WITHOUT_ASSESSMENT = {
    # EE went live 2026-12-28 (owner waiver on unenforced rules, RELEASE.md):
    # the Years 1-2 board carries no assessment fields (same root cause as ME)
    # plus 0512-3513/0512-3561 on the main board; 7 of 29 mandatory carry
    # syllabus_assessment_he. Pins moved here from test_ee_live_gate_readiness.py.
    "electrical_engineering_2027": {
        "0509-1117", "0509-1118", "0509-1724", "0509-1745", "0509-1746",
        "0509-1747", "0509-1820", "0509-1829", "0509-1834", "0509-2801",
        "0509-2843", "0509-2844", "0509-2846", "0512-2508", "0512-2510",
        "0512-2525", "0512-2532", "0512-2830", "0512-2832", "0512-2835",
        "0512-3513", "0512-3561",
    },
    "mechanical_engineering_2027": {
        "0509-1624", "0509-1645", "0509-1646", "0509-1647",
        "0509-1829", "0509-1834", "0509-2805", "0509-2843", "0509-2844",
        "0509-2846", "0512-1205", "0542-1510", "0542-1800", "0542-1810",
        "0542-1820", "0542-1821", "0542-2110", "0542-2200", "0542-2600",
        "0542-3804", "0581-1132",
    },
}

# Mandatory courses whose official weekly hours are genuinely zero, not missing:
# 0542-1800 (מבוא להנדסה מכנית) is listed by TAU with 0 credits / 0 weekly hours
# (official facts snapshot, program view). Any other zero/None is a data gap.
KNOWN_ZERO_HOUR_MANDATORY = {
    "mechanical_engineering_2027": {"0542-1800"},
    # 0512-4001 (פרוייקט שלב א') is listed by TAU with 0 credits / 0 weekly
    # hours; the 6-credit project load sits in 0512-4000 (פרוייקט שלב ב').
    "electrical_engineering_2027": {"0512-4001"},
}

# Courses placed on both window boards. 0542-2500 may be taken in semester 4 or 5
# (spec course rule window-0542-2500, currently unenforced): the Years 1-2 board
# fixes it in year_2_semester_b and the Years 3-4 board in year_3_semester_a, so the
# overlap is the documented encoding of that choice, not a duplicate placement.
KNOWN_CROSS_WINDOW_PLACEMENT = {
    "mechanical_engineering_2027": {"0542-2500"},
}

# Prerequisite leaves outside the program that are documented in
# data/prerequisites/tau.json referenced_courses but no longer exist in the TAU
# catalog (retired course numbers the registrar still lists as prerequisites).
# Some have an approved equivalence in data/prerequisites/equivalences.json
# (0509-1510, 0509-1824, 0509-1843, 0509-1845, 0542-1830). 0509-1846, 0512-2507
# and 0671-1035 have none and need none: in every requirement that lists them the
# registrar also lists a current alternative in the same "any" group (0509-1646 /
# 0509-1746, 0512-2830 and 0671-1045 respectively -- docs/data-audit/catalog-audit.md
# section 4, "No mapping needed"), so the prerequisite is satisfiable as listed.
# Pinned so a new retired reference is a visible finding, not a silent one.
KNOWN_RETIRED_EXTERNAL_PREREQS = {
    # CS went live 2026-12-28 (owner waiver on unenforced rules, RELEASE.md
    # beside its spec). 0365-1102 and 0510-7401 sit in "any" groups with
    # current alternatives, so those requirements are satisfiable as listed;
    # 0671-1001 is the sole prerequisite of the שאר רוח course 0671-2063,
    # which stays blocked until an equivalence or waiver is recorded.
    # Pins moved here from test_cs_live_gate_readiness.py.
    "computer_science_2027": {"0365-1102", "0510-7401", "0671-1001"},
    # EE retired references (moved from test_ee_live_gate_readiness.py):
    # 0509-1824/0509-1843/0509-1845/0512-3632 have approved equivalences;
    # 0509-1846/0512-2507/0512-2509/0512-2526/0512-2531/0671-1035 need none
    # (a current alternative sits in the same "any" group); 0512-4262 and
    # 0555-2250 are genuinely unresolved in equivalences.json.
    "electrical_engineering_2027": {
        "0509-1824", "0509-1843", "0509-1845", "0509-1846", "0512-2507",
        "0512-2509", "0512-2526", "0512-2531", "0512-3632", "0512-4262",
        "0555-2250", "0671-1035",
    },
    "mechanical_engineering_2027": {
        "0509-1510", "0509-1824", "0509-1843", "0509-1845", "0509-1846",
        "0512-2507", "0542-1830", "0671-1035",
    },
}


def _live_programs():
    return [p for p in load_registry() if p.status == "live"]


def _sources(program):
    """Committed data sources for a program; board paths mirror scripts/degree.py
    board_paths (early window is always Years 1-2)."""
    return {
        "spec": spec_path(program),
        "board": DATA / "boards" / f"{program.id}.json",
        "early_years": DATA / "boards" / f"{program.base}_years_1_2_{program.year}.json",
        "semester_board": DATA / "parsed_json" / program.board_json_file,
    }


def _programs_with_committed_data():
    return [p for p in _live_programs()
            if all(path.exists() for path in _sources(p).values())]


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
    counts as present if either window's record carries it (0542-2500 is placed on
    both boards; only the main board's record has syllabus fields)."""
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
    return set(_mandatory_records(program)) | {c["course_id"] for c in _repository(_board(program, "board"))}


# Parametrize at collection time over the live programs that have committed data;
# test_live_programs_have_committed_data_or_pinned_exception below is what keeps a
# data-less live program from being silently absent from this list.
GATED = _programs_with_committed_data()


@pytest.fixture(params=GATED, ids=[p.id for p in GATED])
def program(request):
    return request.param


def test_live_programs_have_committed_data_or_pinned_exception():
    live = _live_programs()
    assert live, "registry lists no live programs"
    complete, partial, missing = set(), {}, set()
    for entry in live:
        sources = _sources(entry)
        present = {k for k, path in sources.items() if path.exists()}
        if present == set(sources):
            complete.add(entry.id)
        elif present:
            partial[entry.id] = sorted(set(sources) - present)
        else:
            missing.add(entry.id)
    assert not partial, f"live programs with only some committed sources: {partial}"
    assert missing == KNOWN_NO_COMMITTED_DATA, (
        f"live programs without committed data changed: {sorted(missing)} "
        f"(pinned: {sorted(KNOWN_NO_COMMITTED_DATA)}). A new live program must commit "
        "its spec + boards so these gates can run on it; a pinned program that gained "
        "committed data must be removed from KNOWN_NO_COMMITTED_DATA."
    )
    assert complete, "no live program has committed data to gate"


def test_mandatory_courses_have_hours_credits_and_assessment(program):
    mandatory = _mandatory_records(program)
    assert mandatory, f"{program.id}: no placed mandatory courses"

    no_hours = {cid for cid, c in mandatory.items() if not c.get("weekly_hours")}
    assert no_hours == KNOWN_ZERO_HOUR_MANDATORY.get(program.id, set()), (
        f"{program.id}: mandatory courses without weekly_hours: {sorted(no_hours)}"
    )
    no_credits = {cid for cid, c in mandatory.items() if c.get("credits") is None}
    assert not no_credits, f"{program.id}: mandatory courses without credits: {sorted(no_credits)}"

    no_assessment = {
        cid for cid, c in mandatory.items()
        if not (c.get("syllabus_assessment_he") or "").strip() and not c.get("assessment_type")
    }
    assert no_assessment == KNOWN_MANDATORY_WITHOUT_ASSESSMENT.get(program.id, set()), (
        f"{program.id}: mandatory courses without assessment information: "
        f"{sorted(no_assessment)} (pinned: "
        f"{sorted(KNOWN_MANDATORY_WITHOUT_ASSESSMENT.get(program.id, set()))})"
    )


def test_semester_data_distinguishes_not_offered(program):
    """A course with no offered semester is legitimate only when it is verified not
    offered this year (offered_in_year is False) -- e.g. 0542-4226. The two must
    agree exactly in the repository: no semester without the not-offered flag is an
    unknown, and the flag with a semester is a contradiction. Placed mandatory
    courses must additionally carry legal semesters (effective_allowed_semesters,
    the field final-plan validation reads) and never be not-offered. The Years 1-2
    board does not copy offered_semesters/offered_in_year onto placed courses
    (offering confidence there is unverified); the facts-level offering check is
    check_mandatory_offered in test_degree_checks_consistency.py."""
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
                f"offered_in_year={course.get('offered_in_year')!r}; a missing semester "
                "must mean verified not-offered, never unknown"
            )


def test_no_duplicate_course_codes(program):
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
    assert overlap == KNOWN_CROSS_WINDOW_PLACEMENT.get(program.id, set()), (
        f"{program.id}: courses placed on both window boards: {sorted(overlap)}"
    )

    # Categories partition the repository, except a course the spec explicitly
    # lists in allowed_double_counted (EE multi-track courses and CS
    # math-elective courses sit in several categories by design): the
    # duplicated set must be exactly that
    # documented list, none listed but absent from the repository, none
    # uncategorized.
    spec = load_spec(spec_path(program))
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


def test_prerequisite_references_resolve(program):
    """Every course in the program has a prerequisite record, and every prerequisite
    (and corequisite) leaf resolves to a course in the program, a documented
    external course (referenced_courses), or a course on another program's board.
    A leaf that resolves nowhere is a dangling reference."""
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
        leaves = _prereq_leaves(entry.get("expression")) | _prereq_leaves(entry.get("corequisites"))
        assert cid not in leaves, f"{program.id}: {cid} is its own prerequisite"
        external |= leaves - universe
    documented = set(catalog.get("referenced_courses") or {}) | set(catalog["courses"])
    dangling = external - documented
    assert not dangling, (
        f"{program.id}: prerequisites pointing at undocumented courses: {sorted(dangling)}"
    )

    referenced = catalog.get("referenced_courses") or {}
    retired = {cid for cid in external
               if cid in referenced and not referenced[cid].get("catalog", {}).get("found")}
    assert retired == KNOWN_RETIRED_EXTERNAL_PREREQS.get(program.id, set()), (
        f"{program.id}: external prerequisites missing from the current catalog: "
        f"{sorted(retired)} (pinned: "
        f"{sorted(KNOWN_RETIRED_EXTERNAL_PREREQS.get(program.id, set()))})"
    )


def test_quota_and_category_consistency(program):
    """Quota agreement between spec and boards, and categories fillable from the
    courses actually offered. (Whether the category minimums fit inside the degree
    quota at all is check_totals, already gated for ME 2027; category minimums are
    course counts, not hours, so there is no category-hours sum to equal the quota.)
    Note the two boards' total_required_hours mean different things: the main
    board's is the degree quota, the Years 1-2 board's is the window's placed-hours
    subtotal. Both are pinned to their meaning here so neither drifts silently."""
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
        assert on_board is not None, f"{program.id}: category {category.category_id} missing from board"
        assert set(on_board["course_ids"]) == set(category.course_ids), (
            f"{program.id}: category {category.category_id} course list differs spec vs board"
        )
        assert on_board["min_courses"] == category.min_courses, (
            f"{program.id}: category {category.category_id} min_courses differs spec vs board"
        )
    general = spec.general_requirement or {}
    if general:
        on_board = board_categories.get(general["category_id"])
        assert on_board is not None, f"{program.id}: general requirement missing from board categories"
        assert set(on_board["course_ids"]) == set(general["course_ids"])
        assert on_board["min_courses"] == general["min_courses"]

    repository = {c["course_id"]: c for c in _repository(board)}
    offered = {cid for cid, c in repository.items() if c.get("offered_in_year") is not False}
    for cat in _categories(board):
        fillable = len(set(cat["course_ids"]) & offered)
        assert (cat["min_courses"] or 0) <= fillable, (
            f"{program.id}: category {cat['category_id']} needs {cat['min_courses']} "
            f"courses but only {fillable} of its listed courses are offered this year"
        )
    for group, minimum in spec.group_minimums.items():
        pool = {cid for cat in spec.categories if cat.group == group for cid in cat.course_ids}
        assert minimum <= len(pool & offered), (
            f"{program.id}: group {group} needs {minimum} courses but only "
            f"{len(pool & offered)} offered courses are in the group"
        )
