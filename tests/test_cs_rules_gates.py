"""Data gates for the documented CS (computer_science_2027) rules.

CS went live 2026-12-28 like EE/ME, with a conscious owner waiver on the
recorded-but-unenforced rules (RELEASE.md beside the spec): they are shown
to users as not yet enforced, exactly as in the already-live mechanical
degree. These tests pin the exact enforced/unenforced sets so a board
rebuild or a spec edit cannot silently drop, weaken or over-claim a rule.
The registry-driven live gates (test_live_program_data_gates.py) carry the
board/data pins that used to live in test_cs_live_gate_readiness.py.
"""
import json
from pathlib import Path

from app.degrees.checks import check_known_gaps, check_rules_enforced
from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

SPEC = json.loads(
    (DATA / "degrees/tau/computer_science/2027/spec.json").read_text(encoding="utf-8")
)
BOARDS = {
    name: json.loads((DATA / "boards" / file).read_text(encoding="utf-8"))
    for name, file in (
        ("main", "computer_science_2027.json"),
        ("early", "computer_science_years_1_2_2027.json"),
    )
}
RULES = {r["rule_id"]: r for r in SPEC["course_rules"]}

# Evaluator-enforced: the generic evaluator fully interprets each of these
# (classification ``evaluated``, no unmodeled params). The three cohort
# registration/admission rules closed the registration known_gap on
# 2026-12-28: unselected passes, selected stays needs_review naming the
# interview/approval/cohort evidence the planner cannot verify.
EVALUATOR_ENFORCED = {
    "merhivei-daat-max-one",
    "excl-0368-3273-0365-2304",
    "excl-0368-3095-0368-3079",
    "admission-0368-3245-interview",
    "registration-0368-4178-lecturer-approval",
    "cohort-0368-3569-research-track",
}

# Board-enforced: category accounting counts surplus cs_core courses beyond
# the core minimums toward the cs_elective minimums (one way only), driven
# by the category_substitutions board field derived from this rule.
BOARD_ENFORCED = {"core-substitutes-elective-one-way"}

# The five rules that stay unenforced under the waiver: none may be silently
# flipped to evaluator/board. Each note names why honest enforcement is not
# possible today (no language-of-instruction data, admission gate with
# grades/committee exception, annual span vs single-entry board, no
# lesson/exam times, no grades/approvals).
UNENFORCED_WAIVED = {
    "english-two-courses",
    "year-two-gate",
    "annual-0368-3569",
    "registration-overlap-approval",
    "prereq-registration-policy",
}


def board_rules(board):
    return {r["rule_id"]: r for r in board["metadata"].get("degree_rules", [])}


def test_cs_is_live_with_no_known_gaps():
    program = get_program("computer_science_2027")
    assert program.status == "live"
    spec = load_spec(spec_path(program))
    assert spec.known_gaps == []
    result = check_known_gaps(spec)
    assert result.passed and result.problems == []


def test_enforced_and_waived_rule_sets_are_exact():
    assert {rid for rid, r in RULES.items() if r["enforced_by"] == "evaluator"} \
        == EVALUATOR_ENFORCED
    assert {rid for rid, r in RULES.items() if r["enforced_by"] == "none"} \
        == UNENFORCED_WAIVED
    assert {rid for rid, r in RULES.items() if r["enforced_by"] == "board"} \
        == BOARD_ENFORCED
    assert len(RULES) == 12

    spec = load_spec(spec_path(get_program("computer_science_2027")))
    result = check_rules_enforced(spec)
    assert not result.passed  # the waived set, and only it
    unenforced = {p.split(":")[0].removeprefix("unenforced rule ")
                  for p in result.problems}
    assert unenforced == UNENFORCED_WAIVED
    assert len(result.problems) == len(UNENFORCED_WAIVED)


def test_registration_admission_rules_are_data():
    assert RULES["admission-0368-3245-interview"]["params"] == {
        "registration": "admission_interview"}
    assert RULES["registration-0368-4178-lecturer-approval"]["params"] == {
        "registration": "lecturer_approval_space_available"}
    assert RULES["cohort-0368-3569-research-track"]["params"] == {
        "cohort": "research_track_high_achievers", "registration": "not_bidding"}
    assert RULES["annual-0368-3569"]["params"] == {"semesters": [5, 6]}
    assert RULES["registration-overlap-approval"]["params"] == {
        "max_timetable_overlap_hours_without_approval": 1,
        "exam_overlap_requires_approval": True,
    }


def test_main_board_carries_every_spec_rule_verbatim():
    carried = board_rules(BOARDS["main"])
    assert set(carried) == set(RULES)
    for rule_id, rule in RULES.items():
        for field in ("kind", "course_ids", "params", "enforced_by", "note"):
            assert carried[rule_id][field] == rule[field], (rule_id, field)


def test_early_board_carries_only_early_window_rules():
    # Placement-local kinds whose courses are placeable in Years 1-2: the
    # year-two gate (year-1 mandatory courses) and the two exclusion pairs.
    # Degree-wide, Year-3-category and annual rules stay on the main board.
    assert set(board_rules(BOARDS["early"])) == {
        "year-two-gate",
        "excl-0368-3273-0365-2304",
        "excl-0368-3095-0368-3079",
    }


# Repository courses with no syllabus_assessment_he after the 2026-12-28 IMS
# fetch of all 143 repository courses (official 2026 syllabus pages through
# the existing parser), shrunk 2026-12-29 when a per-group sweep closed
# 0366-2123 (group 04) and 0366-2132 (group 03) from their published group
# syllabi: 132 carry assessment text read from the page, these 11 have none
# to read -- 3 verified not offered in תשפ"ז (0368-3090, 0368-3429, 0368-3568;
# IMS search + prerequisite catalog agree) and 8 offered courses whose every
# group's official syllabus page is still unpublished ("טרם פורסם הסילבוס").
# Nothing is inferred from a course name or type. Cross-program pin with
# reasons: tests/test_repository_assessment_gaps.py.
KNOWN_REPOSITORY_WITHOUT_ASSESSMENT = {
    "0368-3090", "0368-3173", "0368-3407", "0368-3410", "0368-3417",
    "0368-3429", "0368-3568", "0368-3569", "0368-4097", "0368-4210",
    "0671-2126",
}


def test_repository_assessment_coverage_is_exactly_pinned():
    repository = BOARDS["main"]["metadata"]["program_repository_courses"]
    assert len(repository) == 143
    without = {c["course_id"] for c in repository
               if not (c.get("syllabus_assessment_he") or "").strip()}
    assert without == KNOWN_REPOSITORY_WITHOUT_ASSESSMENT
    not_offered = {c["course_id"] for c in repository
                   if c.get("offered_in_year") is False}
    assert not_offered == {"0368-3090", "0368-3429", "0368-3568"}
