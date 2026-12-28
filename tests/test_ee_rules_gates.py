"""Data gates for the documented EE (electrical_engineering_2027) rules.

These tests pin what main already declares/enforces so a board rebuild or a
spec edit cannot silently drop or weaken a rule. Owner decision 2026-12-27:
the twelve rules the generic evaluator fully interprets (classification
``evaluated``, no unmodeled params) are ``enforced_by: evaluator``. The seven
remaining rules — unmodeled conditions, malformed shapes, kinds without an
evaluator — must stay ``enforced_by: none`` until their blocker is resolved;
claiming evaluator enforcement for them would be over-enforcement on paper.
EE is live since 2026-12-28 (owner waiver on the unenforced rules below).
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

SPEC = json.loads(
    (DATA / "degrees/tau/electrical_engineering/2027/spec.json").read_text(encoding="utf-8")
)
BOARDS = {
    name: json.loads((DATA / "boards" / file).read_text(encoding="utf-8"))
    for name, file in (
        ("main", "electrical_engineering_2027.json"),
        ("early", "electrical_engineering_years_1_2_2027.json"),
    )
}
RULES = {r["rule_id"]: r for r in SPEC["course_rules"]}

# The six definite overlap pairs from the PR #142 audit. The sixth was
# self-referential as printed (05124506) and is resolved by name to
# 0512-4507, the course of that name on the same official page.
DEFINITE_OVERLAP_PAIRS = {
    "excl-0512-4264-0368-3235": {"0512-4264", "0368-3235"},
    "excl-0512-1820-0368-2161": {"0512-1820", "0368-2161"},
    "excl-0512-4400-0512-4495": {"0512-4400", "0512-4495"},
    "excl-0512-4402-0368-2162": {"0512-4402", "0368-2162"},
    "excl-0512-4861-0512-4860": {"0512-4861", "0512-4860"},
    "excl-0512-4506-0512-4507": {"0512-4506", "0512-4507"},
}

# Evaluator-enforced since the owner decision of 2026-12-27: exactly the
# rules classifyDegreeRule calls ``evaluated`` minus the board-enforced
# offering window. No other rule may claim evaluator enforcement.
EVALUATOR_ENFORCED = {
    "core-four-distinct-tracks",
    "labs-two-distinct-tracks",
    "excl-0512-4264-0368-3235",
    "excl-0512-1820-0368-2161",
    "excl-0512-4400-0512-4495",
    "excl-0512-4402-0368-2162",
    "excl-0512-4861-0512-4860",
    "excl-0512-4506-0512-4507",
    "cohort-spring-0512-4162",
    "year-0512-3000",
    "cohort-0512-4013",
    "year-0509-4010",
}

# The seven rules that stay unenforced: none may be silently flipped.
# core-four-distinct-tracks closed 2026-12-27: its within-track-12/labs
# params duplicated group_minimums.track (enforced in builder/planner,
# advanced_labs outside the track group), so the rule now records only the
# distinct-track core minimum the evaluator checks. year-0509-4010 closed
# the same day: min_average/admission_interview are recognized eligibility
# params on year_restriction (cohort pattern) -- timing fails, selected
# stays needs_review, unselected passes.
OPEN_AUDIT_ITEMS = [
    "english-two-courses",
    "load-min-75pct-approval",
    "duration-extension",
    "graduate-courses-max-2-per-semester",
    "prereq-before-or-concurrent",
    "year-progression",
    "prereq-conditional-reserve-or-eligible-student",
]


def board_rules(board):
    return {r["rule_id"]: r for r in board["metadata"]["degree_rules"]}


def test_ee_is_live():
    programs = json.loads((DATA / "config/programs.json").read_text(encoding="utf-8"))
    entries = programs if isinstance(programs, list) else programs["programs"]
    ee = next(p for p in entries if p["id"] == "electrical_engineering_2027")
    assert ee["status"] == "live"


def test_main_board_carries_every_spec_rule_verbatim():
    main = board_rules(BOARDS["main"])
    assert set(main) == set(RULES)
    for rule_id, rule in RULES.items():
        carried = main[rule_id]
        for field in ("kind", "course_ids", "params", "enforced_by"):
            assert carried[field] == rule[field], (rule_id, field)


def test_both_windows_encode_the_six_definite_overlap_pairs():
    for name, board in BOARDS.items():
        carried = board_rules(board)
        for rule_id, pair in DEFINITE_OVERLAP_PAIRS.items():
            assert rule_id in carried, (name, rule_id)
            assert set(carried[rule_id]["course_ids"]) == pair, (name, rule_id)
            assert carried[rule_id]["kind"] == "mutually_exclusive"


def test_self_referential_overlap_resolved_by_name():
    rule = RULES["excl-0512-4506-0512-4507"]
    # The printed note names 0512-4506 itself (a typo); the course of the
    # printed name on the same official page is 0512-4507.
    assert rule["course_ids"] == ["0512-4506", "0512-4507"]
    assert rule["params"] == {}
    assert rule["enforced_by"] == "evaluator"


def test_track_minimum_and_core_rule_are_consistent():
    assert SPEC["group_minimums"]["track"] == 12
    group_results = BOARDS["main"]["metadata"]["program_requirements_validation"]["group_results"]
    track = next(g for g in group_results if g["group"] == "track")
    assert track["min_courses"] == 12

    core = RULES["core-four-distinct-tracks"]
    assert core["params"]["min_courses"] == 4
    assert core["params"]["min_distinct_categories"] == 4
    # The 12-track minimum (labs excluded) lives in group_minimums.track,
    # asserted above; advanced_labs must stay outside the track group so
    # labs never count toward it, and the rule must not re-record it.
    assert "within_track_courses_min" not in core["params"]
    assert "labs_excluded_from_track_count" not in core["params"]
    labs_cat = next(c for c in SPEC["categories"]
                    if c["category_id"] == "advanced_labs")
    assert labs_cat.get("group") != "track"
    members = core["params"]["category_members"]
    union = set().union(*(set(v) for v in members.values()))
    assert union == set(core["course_ids"])


def test_lab_route_data_is_consistent():
    labs = RULES["labs-two-distinct-tracks"]
    assert labs["params"]["min_courses"] == 2
    assert labs["params"]["min_distinct_categories"] == 2
    assert labs["params"]["same_track_requires_third_lab"] is True
    assert labs["params"]["third_lab_counts_toward_theory_credits"] is False
    members = labs["params"]["category_members"]
    union = set().union(*(set(v) for v in members.values()))
    assert union == set(labs["course_ids"])

    advanced = next(c for c in SPEC["categories"] if c["category_id"] == "advanced_labs")
    assert advanced["min_courses"] == 2
    # Every advanced-labs category course is countable by the rule. The one
    # rule course outside the category (0512-4190, communications) is a
    # documented gap: counting it toward the distinct-track route while it
    # cannot satisfy the category minimum needs a source check.
    assert set(advanced["course_ids"]) <= set(labs["course_ids"])
    assert set(labs["course_ids"]) - set(advanced["course_ids"]) == {"0512-4190"}


def test_hardware_lab_window_declared_in_both_windows():
    for name, board in BOARDS.items():
        rule = board_rules(board)["window-0512-4013"]
        assert rule["enforced_by"] == "board", name
        assert rule["params"] == {"semesters": [2, 3], "max_courses": 1}, name


def test_open_audit_items_stay_unenforced_until_unblocked():
    for rule_id in OPEN_AUDIT_ITEMS:
        assert RULES[rule_id]["enforced_by"] == "none", rule_id


def test_evaluator_enforced_set_is_exactly_the_evaluated_rules():
    assert {rid for rid, r in RULES.items()
            if r["enforced_by"] == "evaluator"} == EVALUATOR_ENFORCED
    assert {rid for rid, r in RULES.items()
            if r["enforced_by"] == "board"} == {
        "window-0512-4013", "duration-8-semesters"}
    # Every rule is accounted for: 12 evaluator + 2 board + 7 none = 21.
    assert len(EVALUATOR_ENFORCED) + 2 + len(OPEN_AUDIT_ITEMS) == len(RULES) == 21


# Why each spec rule absent from the years 1-2 board stays on the main
# board only. The window board carries placement-local rules (exclusions,
# year/offering windows, and cohort eligibility for a course placeable in
# the window); degree-wide minima and explanatory policies would imply
# completion by year 2 or duplicate an unresolved needs_review in both
# windows. See docs/ee-rules-triage.md ("Early-window board gap").
EARLY_WINDOW_EXCLUSIONS = {
    "cohort-spring-0512-4162":
        "explicit semester-5 window, outside years 1-2; judged on the main board",
    "core-four-distinct-tracks":
        "degree-wide minimum (4 core courses, 4 tracks, within 12 track courses); "
        "the evaluator fails a partial plan, so it must not imply completion by year 2",
    "duration-8-semesters":
        "already encoded structurally by both boards' semester_ids "
        "(year_1_semester_a..year_4_semester_b, 8 semesters); a data copy would "
        "only add a needs_review for the nine-semester-program exception list",
    "duration-extension":
        "extension beyond year 4; neither window board has semesters there",
    "english-two-courses":
        "degree-wide minimum with no language-of-instruction data; always "
        "needs_review, surfaced once on the main board",
    "graduate-courses-max-2-per-semester":
        "no course-level (graduate) data and no course_ids; always needs_review, "
        "surfaced once on the main board",
    "labs-two-distinct-tracks":
        "degree-wide minimum (2 advanced labs, 2 tracks); the evaluator fails a "
        "partial plan, so it must not imply completion by year 2",
    "load-min-75pct-approval":
        "minimum-load fraction needs a full-load baseline and approval state the "
        "context does not carry; always needs_review, surfaced once on the main board",
    "prereq-before-or-concurrent":
        "global prerequisite policy with no attendance/exam-eligibility model; "
        "explanatory needs_review, surfaced once on the main board",
    "prereq-conditional-reserve-or-eligible-student":
        "student-status policy with no status/conditional-approval model; "
        "explanatory needs_review, surfaced once on the main board",
}

def test_early_window_rule_gap_is_exactly_the_documented_set():
    """The years 1-2 board carries 11 of 21 spec rules, each verbatim.

    Pinning the exact missing set with a rationale per rule (see
    docs/ee-rules-triage.md) means any change to window coverage is a
    deliberate, reviewed diff. cohort-0512-4013 rides the early board:
    0512-4013 is placeable only in this window (semesters 2-3), so its
    eligibility (average 85+, recommended plan, bidding) must be judged
    where the course can be placed, not only on the main board.
    """
    early = board_rules(BOARDS["early"])
    for rule_id, rule in early.items():
        for field in ("kind", "course_ids", "params", "enforced_by"):
            assert rule[field] == RULES[rule_id][field], (rule_id, field)
    assert set(RULES) - set(early) == set(EARLY_WINDOW_EXCLUSIONS)
    assert all(reason.strip() for reason in EARLY_WINDOW_EXCLUSIONS.values())
    assert "cohort-0512-4013" in early
    # The course the cohort rule judges is placeable in this window only.
    repo = {c["course_id"]: c
            for c in BOARDS["early"]["metadata"]["program_repository_courses"]}
    assert repo["0512-4013"]["effective_allowed_semesters"] == [
        "year_1_semester_b", "year_2_semester_a"]
    # duration-8-semesters is the boards' own shape: 4 + 4 semesters.
    semester_ids = [s["semester_id"] for board in (BOARDS["early"], BOARDS["main"])
                    for s in board["semesters"]]
    assert semester_ids == [
        f"year_{year}_semester_{half}" for year in (1, 2, 3, 4) for half in ("a", "b")]
