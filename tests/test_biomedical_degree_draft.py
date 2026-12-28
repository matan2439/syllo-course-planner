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
    assert all_electives.min_courses == 10 and all_electives.min_credits == 40
    assert len(all_electives.course_ids) == len(set(all_electives.course_ids)) == 47
    assert spec.general_requirement["credits_required"] == 6
    assert spec.general_requirement["needs_review"] and not spec.general_requirement["course_ids"]
    assert len(spec.known_gaps) == 8
    assert {"track-selection", "syllabus-prerequisites"} <= {g.gap_id for g in spec.known_gaps}
    assert check_coverage(items, spec).passed
    assert not any(c.min_courses for key, c in categories.items() if key != "bme_electives")
