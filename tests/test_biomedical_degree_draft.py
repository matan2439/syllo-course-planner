"""Source-pinned, non-published TAU 2026/27 BME onboarding contract."""
from collections import defaultdict
import json
from app.degrees.checks.coverage import check_coverage
from app.degrees.evidence import EvidenceItem
from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path

def _draft():
    entry = get_program("biomedical_engineering_2027")
    path = spec_path(entry)
    return entry, load_spec(path), [EvidenceItem.model_validate(x) for x in
                                   json.loads(path.with_name("evidence.json").read_text())]

def test_bme_current_program_and_mandatory_hours_are_source_pinned():
    entry, spec, items = _draft()
    assert entry.status == "draft" and not entry.capabilities
    assert entry.source_ids["tcid"] == "7623" and entry.source_year == 2026
    assert spec.degree_years == 4 and spec.total_required_credits == 190
    official = defaultdict(set)
    mandatory_ids = {m.course_id for m in spec.mandatory_courses}
    for item in items:
        if item.kind == "course_listing" and item.course_id in mandatory_ids:
            official[item.course_id].add(float(item.data["shaotuni"]))
    assert len(official) == len(mandatory_ids) == 36
    assert all(len(values) == 1 for values in official.values())
    assert sum(next(iter(values)) for values in official.values()) == 144
    alternating = {m.course_id for m in spec.mandatory_courses if m.semester == "either"}
    assert alternating == {"0555-3190", "0555-4422"}

def test_bme_track_catalog_and_incomplete_rules_cannot_look_ready():
    _, spec, items = _draft()
    categories = {c.category_id: c for c in spec.categories}
    all_electives = categories["bme_electives"]
    assert all_electives.min_courses == 10 and all_electives.min_credits is None
    assert set(categories) == {"bme_electives"}
    assert next(r for r in spec.course_rules if r.rule_id == "bme-two-track-core-selection").params["minimum_total_semester_hours"] == 40
    assert len(all_electives.course_ids) == len(set(all_electives.course_ids)) == 47
    assert spec.general_requirement["credits_required"] == 6
    assert spec.general_requirement["needs_review"] and not spec.general_requirement["course_ids"]
    assert len(spec.known_gaps) == 12
    assert {"track-selection", "syllabus-prerequisites"} <= {g.gap_id for g in spec.known_gaps}
    assert check_coverage(items, spec).passed
    assert not any(c.min_courses for key, c in categories.items() if key != "bme_electives")


def test_exact_compound_track_requirements_remain_blocked_not_approximated():
    from app.degrees.checks.consistency import check_rules_enforced, check_double_counting
    _, spec, items = _draft()
    rule = next(r for r in spec.course_rules if r.rule_id == "bme-two-track-core-selection")
    assert rule.kind == "selected_track_allocation"
    assert rule.params["selected_track_count"] == 2
    assert rule.params["courses_per_selected_track"] == 4
    assert rule.params["required_core_members"] == {
        "imaging_and_sensing": ["0555-3170", "0555-4510", "0555-4575"],
        "materials_and_tissue": ["0555-3160", "0555-4750", "0555-4760"],
        "biomechanics": ["0555-2407", "0555-3140", "0555-4711"],
    }
    assert rule.params["additional_elective_count"] == 2
    assert rule.params["minimum_track_semester_hours"] == {"biomechanics": 17.5}
    official_hours = defaultdict(set)
    for item in items:
        if item.kind == "course_listing" and item.course_id in rule.course_ids and not item.cancelled:
            official_hours[item.course_id].add(float(item.data["shaotuni"]))
    assert all(len(v) == 1 for v in official_hours.values())
    assert rule.params["semester_hours_by_course"] == {k: next(iter(v)) for k, v in official_hours.items()}
    bio_core = rule.params["required_core_members"]["biomechanics"]
    bio_options = set(rule.params["track_members"]["biomechanics"]) - set(bio_core)
    max_four = sum(rule.params["semester_hours_by_course"][c] for c in bio_core) + max(rule.params["semester_hours_by_course"][c] for c in bio_options)
    assert max_four == 17 < 17.5
    assert any("17.5" in conflict.description for conflict in spec.source_conflicts)
    assert rule.enforced_by == "none"
    assert not check_rules_enforced(spec).passed
    assert check_double_counting(spec).passed  # track membership is not a second countable bucket
    assert {"hour-credit-metric", "overlapping-track-counting", "early-elective-repository", "biomechanics-source-conflict"} <= {
        g.gap_id for g in spec.known_gaps}
    # Source uses distinct weighted credit and semester hour measures.
    ids = {m.course_id for m in spec.mandatory_courses}
    weights = {i.course_id: float(i.data["mishkal"]) for i in items
               if i.kind == "course_listing" and i.course_id in ids}
    assert sum(weights.values()) == 137.5


def test_exact_group_syllabus_evidence_never_borrows_other_terms_or_guesses_weights():
    _, spec, items = _draft()
    by_id = {i.id: i for i in items}
    syllabi = [i for i in items if ":syllabus:" in i.id]
    assert len(syllabi) == 11
    assert len([i for i in syllabi if i.data["published"]]) == 7
    for item in syllabi:
        data = item.data
        assert data["source_year"] == 2026
        key = f'tau:ims:2026:{item.course_id}:group:{data["group"]}:{data["semester"]}'
        assert by_id[key].data["syllabus_url"] == item.source_url
        assert data["assessment_weights"] is None
        if not data["published"]:
            assert data["prerequisite_course_ids"] is None and data["assignment_label"] is None
    # Same course: A syllabus is published, B is explicitly not published.
    assert by_id["tau:ims:2026:0555-3190:syllabus:01:A"].data["prerequisite_course_ids"] == ["0555-2106"]
    assert by_id["tau:ims:2026:0555-3190:syllabus:03:B"].data["prerequisite_course_ids"] is None
    assert check_coverage(items, spec).passed


def test_mixed_year_category_projection_is_not_a_second_countable_requirement():
    from scripts.build_early_years_board import official_years_from_evidence, window_categories
    from app.degrees.checks.consistency import check_double_counting
    from app.degrees.spec import Category, spec_to_program

    _, spec, items = _draft()
    years = official_years_from_evidence([e.model_dump(mode="json") for e in items])
    assert years["0555-2910"] == {1, 2, 3, 4}
    assert years["0509-1820"] == {1}
    categories = spec_to_program(spec)["requirements"]["elective_categories"]
    eligible_early = {cid for cat in categories for cid in cat["course_ids"] if years[cid] & {1, 2}}
    assert eligible_early == {"0555-2910"}
    # Existing builder rejects an entire mixed-year category, losing the one
    # officially eligible course; keeping the whole category would leak late-only courses.
    assert window_categories({"categories": categories}, years, [1, 2]) == []
    # Adding a second category for the early lab survives the window filter...
    candidate = spec.model_copy(deep=True)
    candidate.categories.append(Category(category_id="early_lab", name_he="מעבדה יצירתית",
                                         course_ids=["0555-2910"], min_courses=0))
    projected = window_categories({"categories": spec_to_program(candidate)["requirements"]["elective_categories"]},
                                  years, [1, 2])
    assert [c["course_ids"] for c in projected] == [["0555-2910"]]
    # ...but that is another countable home, not a placement projection of a
    # single degree-level course. Do not waive the double-counting guard.
    assert any("0555-2910 counted in several places" in p for p in check_double_counting(candidate).problems)

    rule = next(r for r in spec.course_rules if r.rule_id == "bme-creative-laboratory-early")
    assert rule.params["max_degree_elective_count"] == 1
    assert rule.params["verified_prerequisite_course_id"] == "0509-1820"
    assert rule.params["accepted_equivalence_requires_confirmation"] is True
    assert rule.enforced_by == "none"


def test_distinct_category_shortcut_accepts_source_member_courses_without_any_track_core():
    _, spec, _ = _draft()
    rule = next(r for r in spec.course_rules if r.rule_id == "bme-two-track-core-selection")
    members = {k: set(v) for k, v in rule.params["track_members"].items()}
    core = {k: set(v) for k, v in rule.params["required_core_members"].items()}
    general_shared = set.intersection(*members.values()) - set.union(*core.values())
    no_track_core = set(sorted(general_shared)[:10])
    assert len(no_track_core) == 10
    # Every course is a source-listed member of all three tracks, so any
    # minimum-8 + distinct-2 matching criterion accepts this abstract selection.
    assert all(no_track_core <= pool for pool in members.values())
    assert all(not (no_track_core & required) for required in core.values())
    # Thus the generic distinct-category rule cannot represent the official
    # conditional core requirement, even with unique course identities.
    assert rule.enforced_by == "none"


def test_bme_single_pool_and_actual_board_rule_emission():
    from app.degrees.spec import spec_to_program
    _, spec, items = _draft()
    program = spec_to_program(spec)
    assert [c["category_id"] for c in program["requirements"]["elective_categories"]] == ["bme_electives"]
    rule = next(r for r in program["course_rules"] if r["rule_id"] == "bme-two-track-core-selection")
    assert rule["kind"] == "selected_track_allocation" and rule["enforced_by"] == "none"
    assert rule["params"]["minimum_total_semester_hours"] == 40
    assert check_coverage(items, spec).passed
