"""Source-pinned review of one combined TAU pathway. Never register it in production."""
import json
import sys
from collections import defaultdict
from pathlib import Path

from app.degrees import registry
from app.degrees.checks import (
    check_courses_known, check_coverage, check_double_counting,
    check_known_gaps, check_mandatory_offered,
)
from app.degrees.evidence import EvidenceItem
from app.degrees.facts import program_view
from app.degrees.spec import load_spec, spec_to_program

ROOT = Path(__file__).resolve().parents[1]
D = ROOT / "data/degrees/tau/computer_engineering/2027"
ID = "computer_engineering_2027"
TCID = "8031"
sys.path.insert(0, str(ROOT / "scripts"))
import degree


def read(name):
    return json.loads((D / name).read_text(encoding="utf-8"))


def visible_ids(evidence):
    return {e["course_id"] for e in evidence if e["kind"] == "course_listing"
            and not e["cancelled"] and e["data"]["hidekurs"] != "1"}


def candidate_ids(spec):
    return {m.course_id for m in spec.mandatory_courses} | {
        c for cat in spec.categories for c in cat.course_ids
    }


def test_combined_source_identity_and_all_memberships():
    audit, evidence, spec = read("source-review.json"), read("evidence.json"), load_spec(D / "spec.json")
    assert audit["activationAllowed"] is False
    assert audit["identity"]["member_tcids"] == ["8031", "8002"]
    assert audit["identity"]["canonical_tclongkey"] == audit["identity"]["timetable_tclongkey"] == "051211040368"
    assert audit["identity"]["member_displayed_hours"] == {"8031": "180", "8002": "58"}
    assert audit["identity"]["published_timetable_flag"] == "1"
    for endpoint in ("ydtochnit", "ydmaarechet"):
        assert audit["source_hashes"][endpoint + ":8031"] == audit["source_hashes"][endpoint + ":8002"]
    assert audit["source_hashes"]["ydhesberklali:8031"] != audit["source_hashes"]["ydhesberklali:8002"]
    assert not any(e.id == ID for e in registry.load_registry())
    assert not (ROOT / "data/boards" / (ID + ".json")).exists()
    all_listings = [e for e in evidence if e["kind"] == "course_listing"]
    visible = [e for e in all_listings if not e["cancelled"] and e["data"]["hidekurs"] != "1"]
    assert len(all_listings) == 258 and len(visible) == 244
    by_id = defaultdict(list)
    for e in visible:
        by_id[e["course_id"]].append(e)
    assert len(by_id) == 205
    count = {cid for cid, rows in by_id.items() if len(rows) > 1}
    assert count == {x["course_id"] for x in audit["overlap_review"]} and len(count) == 30
    assert len(by_id["0512-4264"]) == 5 and len(by_id["0368-3030"]) == 2
    assert not any(x["allocation_certified"] for x in audit["overlap_review"])
    held = {x["course_id"] for x in audit["held_ids"]}
    assert len(held) == 33 and held & candidate_ids(spec) == set()
    assert held | candidate_ids(spec) == set(by_id)
    assert len(candidate_ids(spec)) == 172
    assert {x["course_id"] for x in audit["held_ids"] if x["status"] == "explicitly_excluded"} == {"0512-4264"}
    assert all(e["data"]["orginaltcid"] in {"8031", "8002", "7622"} for e in all_listings)
    assert any(e["data"]["hidekurs"] == "0" and e["course_id"] in candidate_ids(spec) for e in visible)
    assert check_double_counting(spec).passed


def test_current_group_exact_scope_and_no_false_offering():
    audit, evidence, spec = read("source-review.json"), read("evidence.json"), load_spec(D / "spec.json")
    groups = audit["timetable_groups"]
    keys = {(g["course_id"], g["group"], g["term"]) for g in groups}
    assert len(groups) == len(keys) == 732
    assert sum(len(g["section_paths"]) for g in groups) == 830
    assert all(g["group"] and g["term"] in {"20260", "20261", "20262"} for g in groups)
    terms = defaultdict(set)
    for g in groups:
        terms[g["course_id"]].add({"20260": "annual", "20261": "A", "20262": "B"}[g["term"]])
    assert len(terms) == 191 and set(terms) <= visible_ids(evidence)
    assert set(audit["missing_current_timetable_ids"]) == visible_ids(evidence) - set(terms)
    assert len(audit["missing_current_timetable_ids"]) == 14
    stored = read("draft_facts.json")
    assert not program_view(stored, "8002") and not program_view(stored, "7622") and not program_view(stored, "7583")
    facts = program_view(stored, TCID)
    assert set(facts) == candidate_ids(spec)
    for cid, fact in facts.items():
        expected = terms[cid]
        assert set(fact["offering"]["offered_semesters"]) == expected
        assert fact["offering"]["status"] == ("offered" if expected else "unknown")
        assert fact["ims"]["status"] == "unknown" and "syllabus_url" not in fact["ims"]
    assert sum(f["offering"]["status"] == "unknown" for f in facts.values()) == 11
    assert terms["0368-3569"] == {"annual"} and "0368-3569" not in facts
    assert {x["course_id"] for x in audit["held_ids"] if x["status"] == "held_annual_term"} == {"0368-3569"}
    assert all(m.semester in terms[m.course_id] for m in spec.mandatory_courses)
    assert check_courses_known(spec, facts).passed
    assert check_mandatory_offered(spec, facts).passed


def test_source_rules_and_amount_review_fail_closed():
    spec, audit, ev = load_spec(D / "spec.json"), read("source-review.json"), read("evidence.json")
    facts = program_view(read("draft_facts.json"), TCID)
    fixed = {m.course_id for m in spec.mandatory_courses}
    assert len(fixed) == 26 and sum(m.year <= 2 for m in spec.mandatory_courses) == 22
    assert sum(facts[c]["program"]["weekly_hours"] for c in fixed) == 112
    assert sum(facts[c]["program"]["credits"] for c in fixed) == 106
    assert audit["amounts"]["degree_min_semester_hours"] == spec.total_required_credits == 180
    assert audit["amounts"]["degree_weighted_credit_quota"] is None
    assert spec_to_program(spec)["total_required_hours"] == 180
    assert facts["0512-4000"]["program"]["weekly_hours"] == 4
    assert facts["0512-4000"]["program"]["credits"] == 6
    assert audit["amounts"]["project_phase_b"]["status"] == "needs_review"
    assert {"0368-3030", "0368-2170", "0512-4000", "0512-4001"}.isdisjoint(fixed)
    cats = {c.category_id: c for c in spec.categories}
    assert cats["late_network_required"].course_ids == ["0368-3030"]
    assert cats["signal_track"].min_courses == 3 and len(cats["signal_track"].course_ids) == 5
    assert "0512-4100" not in cats["signal_track"].course_ids
    assert cats["physical_track"].min_courses == 2
    assert cats["cs_seminar"].min_courses == 1
    assert cats["comm_alternative"].min_courses == 0
    assert cats["engineering_project"].min_courses == cats["cs_workshop"].min_courses == 0
    assert set(spec.general_requirement["course_ids"]) == set()
    assert spec.general_requirement["credits_required"] == 4 and spec.general_requirement["min_courses"] == 2
    assert spec.general_requirement["needs_review"] is True
    assert not check_known_gaps(spec).passed and len(spec.known_gaps) == 8
    by_id = {e["id"]: e for e in ev}
    assert all(src in by_id for gap in spec.known_gaps for src in gap.source_ids)
    # Partial evidence only: every unmapped membership/section remains a real
    # coverage blocker, not a blanket mapping inferred from an ID match.
    assert not check_coverage([EvidenceItem.model_validate(e) for e in ev], spec).passed
    assert audit["activationAllowed"] is False


def test_actual_generic_builder_isolated_and_no_inherited_parent_courses(tmp_path, monkeypatch):
    # Test-only registry + scoped facts; no project registry change and no
    # production data. The existing build entrypoint uses the real board and
    # early-window builders, not reimplemented course placement.
    registry_original = registry.DEFAULT_PATH
    before = registry_original.read_bytes()
    scratch_registry = tmp_path / "registry.json"
    rows = json.loads(before)
    rows["programs"].append(read("entry-review.json"))
    scratch_registry.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(registry, "DEFAULT_PATH", scratch_registry)
    monkeypatch.setattr(degree, "DB_PATH", tmp_path / "absent-course-db.sqlite")
    entry = registry.get_program(ID)
    assert entry.status == "draft" and entry.public_planner is False and not entry.capabilities
    out = tmp_path / "out"
    facts_path = degree.build_facts_path(entry, out)
    facts_path.parent.mkdir(parents=True)
    facts_path.write_bytes((D / "draft_facts.json").read_bytes())
    paths = degree.build(entry, out, offline=True)
    early = json.loads(paths["early_years"].read_text())
    late = json.loads(paths["board"].read_text())
    spec = load_spec(D / "spec.json")
    fixed = {m.course_id: (m.year, m.semester) for m in spec.mandatory_courses}
    actual = {}
    for board in (early, late):
        for semester in board["semesters"]:
            for course in semester["courses"]:
                if course["course_id"] in fixed:
                    assert course["course_id"] not in actual
                    actual[course["course_id"]] = semester["semester_id"]
        assert all(c["course_id"] in candidate_ids(spec) for c in board["metadata"]["program_repository_courses"])
    assert actual == {c: f"year_{y}_semester_{s.lower()}" for c, (y, s) in fixed.items()}
    assert set(c["course_id"] for c in late["metadata"]["program_repository_courses"]) == {
        c for cat in spec.categories for c in cat.course_ids
    }
    assert all("0512-4264" not in [c["course_id"] for c in board["metadata"]["program_repository_courses"]] for board in (early, late))
    assert late["metadata"]["program_requirements_validation"]["valid"] is False
    assert not check_known_gaps(spec).passed
    assert registry_original.read_bytes() == before
    assert not (ROOT / "data/boards" / f"{ID}.json").exists()
