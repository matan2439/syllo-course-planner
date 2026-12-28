"""Unpublished TAU engineering candidate; not an app import, registry or board.

The source fixture is evidence. The 74-row projection is intentionally usable
only in a detached adapter rehearsal; the actual proposed requirement has an
empty pool and stays in review. No student eligibility is asserted.
"""
from copy import deepcopy
import json
from pathlib import Path

FIXTURE = Path(__file__).parent / "fixtures" / "tau_shaar_ruach_2026_reconciliation.json"
DRAFT_PROGRAMS = {
    "biomedical_engineering_2027": ("biomedical", "7623"),
    "materials_engineering_2027": ("materials", "7843"),
}
REVIEW_FLAGS = {
    "0608-2105": {"credit_hours_recognition_review"},
    "0609-1006": {"portal_timetable_term_mismatch"},
    "0609-1013": {"mandatory_in_person_session"},
    "0618-1030": {"corequisite_details_required"},
    "0631-2015": {"handbook_only_needs_listing_reconciliation", "arabic_speaker_condition"},
    "0631-4188": {"arabic_speaker_condition"},
    "0662-2648": {"handbook_only_needs_listing_reconciliation"},
    "0669-6175": {"credit_hours_recognition_review"},
    "0671-2063": {"prerequisite_details_required"},
    "0671-2126": {"prerequisite_details_required"},
    "0671-2537": {"prerequisite_details_required"},
    "0697-1002": {"handbook_only_needs_listing_reconciliation"},
}


def build_candidate(doc, *, program_id, institution, source_year, status, tcid):
    """Map the pinned reconciliation only for the two identified TAU drafts.

    Returns all 86 source membership rows, the quarantined 12 with reasons,
    and a 74-row detached board-format projection. Does not write any files.
    The only requirement returned for integration is an empty review hold.
    """
    if (institution, source_year, status) != ("tau", 2026, "draft"):
        raise ValueError("Only current TAU 2026/27 drafts are in scope")
    if program_id not in DRAFT_PROGRAMS:
        raise ValueError("Unverified destination program")
    program, source_tcid = DRAFT_PROGRAMS[program_id]
    if tcid != source_tcid or {"program": program, "tcid": tcid} not in [
        {k: v for k, v in item.items() if k in ("program", "tcid")}
        for item in doc["degree_program_sources"]
    ]:
        raise ValueError("Unverified destination handbook")
    if (doc["source_year"], doc["academic_year"], doc["handbook"]["tcid"]) != (2026, "2026/27", "7739"):
        raise ValueError("Wrong source scope")
    policy = doc["policy_findings"]
    if (policy["all_five_single_majors_require_shas"], policy["ordinary_course_shas"],
            policy["engineering_language_courses_excluded"]) != (6, 2, True):
        raise ValueError("Policy changed; new review required")
    records = deepcopy(doc["courses"])
    seen = set()
    blocked = []
    projection = []
    for row in records:
        cid = row["course_id"]
        if cid in seen:
            raise ValueError("Duplicate base course")
        seen.add(cid)
        flags = set(row["review_flags"])
        # A pinned audit may add reasons, but must never silently remove them.
        if not REVIEW_FLAGS.get(cid, set()) <= flags:
            raise ValueError("Review flag removed")
        groups = row["schedule_groups"]
        if not groups or any(g["term"] not in ("20261", "20262") for g in groups):
            raise ValueError("Unverified offering year")
        terms = sorted({"A" if g["term"] == "20261" else "B" for g in groups})
        if terms != sorted(row["schedule_semesters"]):
            raise ValueError("Unverified schedule terms")
        # Additional unknown or conflicting conditions are fail-closed.
        if flags or terms != sorted(row["portal_semesters"]) or (
                row["handbook_hours"], row["handbook_credits"]) != (2, 2):
            if not flags:
                raise ValueError("Unflagged source inconsistency")
            blocked.append(row)
            continue
        projection.append({
            "course_id": cid, "name_he": row["name_he"],
            "credits": 2, "offered_semesters": terms, "offered_in_year": True,
            "syllabus_url": None,
        })
    if len(seen) != 86 or {row["course_id"] for row in blocked} != set(REVIEW_FLAGS):
        raise ValueError("Candidate membership or review scope changed")
    return {
        "program_id": program_id, "institution": institution, "source_year": source_year,
        "status": status, "review_only": True,
        "personal_eligibility_verified": False, "activation_allowed": False,
        "membership": records, "review_rows": blocked,
        "general_requirement_hold": {
            "category_id": "shaar_ruach", "name_he": "קורסי שאר רוח",
            "credits_required": 6, "min_credits": 6,
            "course_ids": [], "needs_review": True,
            "note": "Current program membership is documented; personal conditions and recognition unresolved.",
        },
        "detached_catalog_rehearsal": {
            "review_only": True, "source_year": source_year,
            "_source": doc["handbook"]["url"], "courses": projection,
        },
    }


def source_doc():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def candidate(program_id="biomedical_engineering_2027", **overrides):
    values = dict(program_id=program_id, institution="tau", source_year=2026,
                  status="draft", tcid=DRAFT_PROGRAMS[program_id][1])
    values.update(overrides)
    return build_candidate(source_doc(), **values)


def test_both_drafts_get_same_scope_and_empty_requirement_hold():
    bme = candidate()
    mat = candidate("materials_engineering_2027")
    assert bme["membership"] == mat["membership"]
    assert len(bme["membership"]) == 86
    assert len(bme["detached_catalog_rehearsal"]["courses"]) == 74
    assert {r["course_id"] for r in bme["review_rows"]} == set(REVIEW_FLAGS)
    for r in bme["review_rows"]:
        assert set(r["review_flags"]) >= REVIEW_FLAGS[r["course_id"]]
    for result in (bme, mat):
        assert not result["activation_allowed"] and not result["personal_eligibility_verified"]
        hold = result["general_requirement_hold"]
        assert hold["needs_review"] and hold["course_ids"] == []
        assert hold["min_credits"] == 6 and "catalog_file" not in hold
    assert bme["membership"] == source_doc()["courses"]


def test_wrong_scope_and_removed_condition_are_rejected():
    values = dict(program_id="biomedical_engineering_2027", institution="tau",
                  source_year=2026, status="draft", tcid="7623")
    for override in ({"institution": "other"}, {"source_year": 2025}, {"status": "live"},
                     {"tcid": "7843"}, {"program_id": "mechanical_engineering_2027"}):
        try:
            build_candidate(source_doc(), **{**values, **override})
        except ValueError:
            pass
        else:
            raise AssertionError("Accepted unverified program scope")
    data = source_doc()
    next(r for r in data["courses"] if r["course_id"] == "0609-1013")["review_flags"] = []
    try:
        build_candidate(data, **values)
    except ValueError:
        pass
    else:
        raise AssertionError("Removed personal condition accepted")


def test_real_board_adapter_quarantines_review_rows(tmp_path):
    from app.analysis.semester_board import _build_program_repository_courses
    from app.analysis.program_requirements import validate_program_plan
    result = candidate()
    catalog = result["detached_catalog_rehearsal"]
    path = tmp_path / "detached_candidate.json"
    path.write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8")
    hold = result["general_requirement_hold"]
    program = {"requirements": {"general_requirements": {**hold, "catalog_file": str(path)}}}
    assert _build_program_repository_courses(program) == []
    # Even an isolated optimistic all-86 adapter rehearsal cannot ingest the
    # 12 excluded rows; never persist this deliberately overridden program.
    all_ids = [r["course_id"] for r in result["membership"]]
    simulated = {"requirements": {"general_requirements": {
        **hold, "catalog_file": str(path), "course_ids": all_ids, "needs_review": False}}}
    board_rows = _build_program_repository_courses(simulated)
    expected = {r["course_id"]: r for r in catalog["courses"]}
    assert {r["course_id"] for r in board_rows} == set(expected)
    assert len(board_rows) == 74
    for row in board_rows:
        assert row["credits"] == row["weekly_hours"] == 2
        assert row["offered_semesters"] == expected[row["course_id"]]["offered_semesters"]
        assert row["does_not_count_as_engineering_elective"]
    # An optimistic all-ID allow-list is unsafe for credit validation even
    # when the repository omits them. Use only the actual safe projection
    # in this simulation, and never mount the simulation as a program.
    simulated["requirements"]["general_requirements"]["course_ids"] = sorted(expected)
    review_ids = sorted(REVIEW_FLAGS)
    board = {"semesters": [], "metadata": {"program_repository_courses": board_rows}}
    for req in (program, simulated):
        validation = validate_program_plan(board, req, review_ids)
        category = next(c for c in validation["category_results"] if c["category_id"] == "shaar_ruach")
        assert category["selected_count"] == category["selected_credits"] == 0
        assert not category["satisfied"]
    assert board["semesters"] == []

def test_real_spec_and_onboarding_keep_candidate_unpublished():
    from app.degrees.spec import DegreeSpec, spec_to_program
    from app.degrees.registry import ProgramEntry
    from app.degrees.onboarding import onboarding_report
    for program_id, (_, tcid) in DRAFT_PROGRAMS.items():
        result = candidate(program_id)
        base = program_id.removesuffix("_2027")
        # Synthetic remainder of the spec on purpose; test only humanities
        # carriage and the live gate, not the degree's actual total/quota.
        spec = DegreeSpec(program_id=program_id, institution="tau", source_year=2026,
                          total_required_credits=0, mandatory_courses=[], categories=[],
                          group_minimums={}, ui={}, legacy={},
                          general_requirement=result["general_requirement_hold"],
                          known_gaps=[{"gap_id": "humanities-review", "description":
                                       "Current course recognition and conditions unresolved",
                                       "source_ids": ["7739"]}])
        entry = ProgramEntry(id=program_id, base=base, institution="tau", year=2027,
                             source_year=2026, name_he="בדיקה", name_en="Rehearsal",
                             family_id=base, family_description_he="", description_he="",
                             year_label_he="2027", board_json_file="not-a-real-board.json",
                             source_ids={"tcid": tcid}, status="draft", public_planner=False,
                             is_family_default=True, capabilities=[])
        req = spec_to_program(spec)["requirements"]["general_requirements"]
        assert req["needs_review"] and req["course_ids"] == [] and req["min_credits"] == 6
        assert "catalog_file" not in req
        items = {item.key: item for item in onboarding_report(
            entry, spec, has_evidence=False, has_board=False, has_early_board=False)}
        assert not items["known_gaps"].done and not items["live_gate"].done
        assert not items["boards"].done
