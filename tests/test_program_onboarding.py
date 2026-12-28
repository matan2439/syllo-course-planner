"""Generic onboarding: a new degree is data, not code.

The synthetic program below exists nowhere in the registry or codebase; the
same checklist that reports ME/EE/CS reports it, and a complete synthetic
spec passes every item. Real programs pin today's state so EE/CS cannot
silently look ready and ME live cannot regress unnoticed.
"""
from app.degrees.onboarding import onboarding_report, render_onboarding
from app.degrees.registry import ProgramEntry, get_program
from app.degrees.spec import DegreeSpec, load_spec, spec_path


def _synthetic_entry() -> ProgramEntry:
    return ProgramEntry(
        id="synthetic_degree_2028", institution="tau", base="synthetic_degree",
        year=2028, source_year=2027, name_he="תואר סינתטי", name_en="Synthetic",
        track=None, family_id="synthetic_degree", family_description_he="",
        description_he="", year_label_he="2028",
        board_json_file="synthetic_semester_board_2028.json",
        source_ids={"tcid": "0000"}, status="draft", is_family_default=True,
        capabilities=[])


def _synthetic_spec() -> DegreeSpec:
    return DegreeSpec(
        program_id="synthetic_degree_2028", institution="tau", source_year=2027,
        total_required_credits=120, degree_years=3,
        mandatory_courses=[{"course_id": "0000-1001", "year": 1, "semester": "A",
                            "placement_rule": "fixed"}],
        categories=[{"category_id": "core", "name_he": "ליבה", "min_courses": 2,
                     "min_credits": 8, "course_ids": ["0000-2001", "0000-2002"],
                     "group": "core"}],
        group_minimums={"core": 2},
        general_requirement={"credits_required": 6},
        ui={}, legacy={}, coverage={"ev-1": {"mapped_to": "total_required_credits"}},
        course_rules=[{"rule_id": "excl-1", "kind": "mutually_exclusive",
                       "course_ids": ["0000-2001", "0000-2002"], "params": {},
                       "source_ids": ["ev-1"], "enforced_by": "board",
                       "note": "board metadata degree_rules"}])


def test_synthetic_degree_onboards_from_data_alone():
    entry, spec = _synthetic_entry(), _synthetic_spec()
    items = onboarding_report(entry, spec, has_evidence=True, has_board=True,
                              has_early_board=True)
    by_key = {i.key: i.done for i in items}
    assert by_key == {"registry": True, "quota": True, "mandatory": True,
                      "categories": True, "general_requirement": True,
                      "rules": True, "evidence": True, "known_gaps": True,
                      "boards": True, "live_gate": False}  # draft until publish
    assert "9/10 done" in render_onboarding(entry, items)


def test_empty_spec_reports_what_is_missing():
    entry = _synthetic_entry()
    items = onboarding_report(entry, None, has_evidence=False, has_board=False,
                              has_early_board=False)
    assert [i.key for i in items] == ["registry", "spec"]
    assert not items[1].done


def _real(program_id: str):
    entry = get_program(program_id)
    spec = load_spec(spec_path(entry))
    return entry, {i.key: i for i in onboarding_report(
        entry, spec, has_evidence=True, has_board=True, has_early_board=True)}


def test_real_programs_state_is_pinned():
    _, me = _real("mechanical_engineering_2027")
    assert me["live_gate"].done and me["quota"].done
    assert not me["rules"].done  # 14 spec rules, most not carried to the board yet

    _, ee = _real("electrical_engineering_2027")
    # Live since 2026-12-28 with the owner's unenforced-rules waiver, exactly
    # like ME: live_gate done, rules item still honestly not done.
    assert ee["live_gate"].done and not ee["rules"].done
    # annual/study_duration/load_limit now have generic evaluator branches;
    # the rules item still fails on enforced_by=none (owner decision), not
    # on a missing evaluator.
    assert "load_limit" not in ee["rules"].detail
    assert "study_duration" not in ee["rules"].detail
    assert "annual" not in me["rules"].detail
    # equivalent_to and cohort_restriction now have generic evaluator
    # branches; ME rules still fail the item on enforced_by=none / board
    # carriage, not on that. language_requirement deliberately has no
    # pass/fail branch (explanatory needs_review only, no pass/fail
    # without language-of-instruction data).
    assert "equivalent_to" not in me["rules"].detail
    assert "cohort_restriction" not in ee["rules"].detail
    assert "cohort_restriction" not in me["rules"].detail
    assert "language_requirement" in ee["rules"].detail

    _, cs = _real("computer_science_2027")
    # Live since 2026-12-28 with the owner's unenforced-rules waiver, exactly
    # like ME/EE: live_gate and known_gaps done, rules item honestly not done.
    assert cs["quota"].done and cs["categories"].done
    assert cs["evidence"].done and cs["boards"].done
    assert cs["known_gaps"].done and cs["live_gate"].done
    assert not cs["rules"].done
    assert "language_requirement" in cs["rules"].detail
    assert "prerequisite_substitute" in cs["rules"].detail


def test_onboarding_names_capped_categories():
    spec = _synthetic_spec()
    spec.categories[0].max_courses = 2
    items = onboarding_report(_synthetic_entry(), spec, has_evidence=True,
                              has_board=True, has_early_board=True)
    categories = next(i for i in items if i.key == "categories")
    assert categories.done and "capped=['core']" in categories.detail
    # Uncapped specs keep the previous detail string exactly.
    items = onboarding_report(_synthetic_entry(), _synthetic_spec(),
                              has_evidence=True, has_board=True, has_early_board=True)
    assert "capped" not in next(i for i in items if i.key == "categories").detail
