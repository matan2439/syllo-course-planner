import copy
import importlib.util
import json
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
module_spec = importlib.util.spec_from_file_location("audit_ie", ROOT / "scripts/audit_ie_interest_catalog.py")
audit = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(audit)


@pytest.fixture
def sources():
    return [json.loads((audit.IE / "spec.json").read_text()),
            json.loads((audit.IE / "evidence.json").read_text()),
            json.loads((ROOT / "data/official/tau_course_facts_2026.json").read_text())]


def test_exact_current_degree_and_cluster_coverage(sources):
    result = audit.build_catalog(*sources)
    assert result == audit.build_catalog(*sources)
    assert result["scope"] == "review_only_official_listings_not_syllabus_content"
    assert [s["course_count"] for s in result["sections"]] == [8, 9, 9]
    courses = result["courses"]
    assert len(courses) == len({c["course_id"] for c in courses}) == 64
    assert Counter(c["requirement"] for c in courses) == {"mandatory": 38, "elective": 26}
    assert Counter(c["offering_status"] for c in courses) == {"offered": 59, "not_offered": 5}
    assert sum(bool(c["title_topic_hints"]) for c in courses) == 40
    assert all(c["syllabus_topic_status"] == "not_verified" for c in courses)


def test_cluster_does_not_create_title_claim_or_registration(sources):
    by_id = {c["course_id"]: c for c in audit.build_catalog(*sources)["courses"]}
    environment = by_id["0542-4125"]
    assert environment["cluster_memberships"][0]["category_id"] == "operations_systems"
    assert environment["title_topic_hints"] == []
    logistics = by_id["0571-4153"]
    assert logistics["title_topic_hints"][0]["area"] == "operations_logistics"
    assert logistics["offering_status"] == "not_offered"
    assert logistics["offered_semesters"] == []
    assert by_id["0571-4175"]["title_topic_hints"][0]["area"] == "organizational_management"
    assert by_id["0571-4160"]["title_topic_hints"][0]["area"] == "information_systems"
    assert by_id["0509-1424"]["title_topic_hints"] == []  # degree-name suffix is not management evidence


def test_conflicting_or_stale_sources_fail_closed(sources):
    spec, evidence, facts = sources
    changed = copy.deepcopy(spec)
    changed["categories"][0]["course_ids"].pop()
    with pytest.raises(ValueError, match="listing/spec mismatch"):
        audit.build_catalog(changed, evidence, facts)
    changed = copy.deepcopy(evidence)
    next(r for r in changed if r["id"] == "tau:8913:2026:rama:14:kurs:0571-4153")["raw_text"] = "שם אחר"
    with pytest.raises(ValueError, match="stale title hint"):
        audit.build_catalog(spec, changed, facts)
    changed = copy.deepcopy(evidence)
    next(r for r in changed if r["id"] == "tau:8913:2026:rama:10:kurs:0571-4126")["raw_text"] = "שם אחר"
    with pytest.raises(ValueError, match="conflicting official title"):
        audit.build_catalog(spec, changed, facts)


def test_missing_program_offering_does_not_inherit_another_program(sources):
    spec, evidence, facts = sources
    changed = copy.deepcopy(facts)
    changed["0571-4160"]["programs"]["9999"] = changed["0571-4160"]["programs"].pop("8913")
    course = next(c for c in audit.build_catalog(spec, evidence, changed)["courses"] if c["course_id"] == "0571-4160")
    assert course["offering_status"] == "unknown"
    assert course["offered_semesters"] == []
    assert course["title_topic_hints"][0]["area"] == "information_systems"


def test_wrong_year_and_missing_mandatory_source_fail_closed(sources):
    spec, evidence, facts = sources
    with pytest.raises(ValueError, match="program identity"):
        audit.build_catalog({**spec, "source_year": 2025}, evidence, facts)
    changed = [r for r in evidence if r["id"] != "tau:8913:2026:rama:6:kurs:0509-1424"]
    with pytest.raises(ValueError, match="mandatory listing/spec mismatch"):
        audit.build_catalog(spec, changed, facts)


def test_committed_preview_snapshot_matches_exact_current_audit(sources):
    snapshot = json.loads((audit.IE / "interest-catalog-review.json").read_text(encoding="utf-8"))
    assert snapshot == audit.build_catalog(*sources)
