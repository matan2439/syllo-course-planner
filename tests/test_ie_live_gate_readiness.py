"""Live-gate readiness for industrial_engineering_2027 while it is still draft.

Same convention as ``test_cs_live_gate_readiness.py`` / the EE file: the
registry-driven live gates only run on ``status == "live"`` programs, so this
file runs the spec-level checks against IE *as a draft* and pins every gap as
an exact set. The gate stays green only while each gap is exactly the pinned
one -- a new gap fails, and closing a pinned gap fails until the pin is
shrunk. Never widen a pin to make a red gate pass, and never edit course data
to satisfy a gate.

IE state (2026-12-27): registered draft as data only (tcid 8913 verified,
182 = 152 mandatory + 24 clusters with at least 15 core + 6 שאר רוח),
evidence + coverage fully mapped (633/633, like ME/EE/CS). Still missing
before live: the mandatory course list and official facts, cluster
minimums/core tagging and course pools, a verified שאר רוח catalog,
prerequisites, boards, and Matan's decision on IE interest areas in the
ontology. ``docs/industrial-engineering-tau-source-audit.md`` records the
source audit.

When IE goes live, the registry-driven live gates take over: move any
still-open pins there and delete this file. The draft-status assertion below
is the tripwire that forces that move.
"""
import json
from collections import Counter
from pathlib import Path

from app.degrees.checks import (
    check_coverage,
    check_degree_length,
    check_known_gaps,
    check_rules_enforced,
)
from app.degrees.evidence import EvidenceItem
from app.degrees.registry import get_program
from app.degrees.spec import MappedTo, load_spec, spec_path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PROGRAM_ID = "industrial_engineering_2027"

KNOWN_MISSING_SOURCES = {"board", "early_years", "semester_board"}

# Categories recorded by name only: no minimums, no course pools yet.
KNOWN_CATEGORIES = {
    "operations_systems": (None, None, 0),
    "management": (None, None, 0),
    "information_systems": (None, None, 0),
    "faculty_elective": (None, None, 0),
}

# Seven faculty-wide rules from Terms_BA.pdf (the identical PDF EE maps) plus
# two program rules the coverage mapping surfaced; nothing enforces any of
# them yet (no boards), so all are enforced_by="none".
KNOWN_UNENFORCED_RULES = {
    "load-min-75pct-approval",
    "duration-8-semesters",
    "duration-extension",
    "prereq-before-or-concurrent",
    "year-progression",
    "graduate-courses-max-2-per-semester",
    "prereq-conditional-reserve-or-eligible-student",
    "concurrent-0571-4126-0571-4152",
    "year-faculty-elective-nano-satellites",
}

KNOWN_GAPS = {
    "mandatory-and-facts-not-mapped",
    "cluster-minimums-and-core-not-mapped",
    "general-requirement-catalog-unverified",
    "english-requirement-not-in-evidence",
    "prerequisites-equivalences-not-mapped",
    "capabilities-partial-ontology-gap",
    "boards-not-built",
}


def _program():
    return get_program(PROGRAM_ID)


def _spec():
    return load_spec(spec_path(_program()))


def test_ie_is_still_draft_with_only_the_pinned_missing_sources():
    program = _program()
    assert program.status == "draft", (
        f"{PROGRAM_ID} is {program.status!r}, not draft: the live gates in "
        "test_live_program_data_gates.py now gate it -- move any still-open pins "
        "from this file there and delete this file."
    )
    assert program.source_ids == {"tcid": "8913"}
    sources = {
        "spec": spec_path(program),
        "board": DATA / "boards" / f"{program.id}.json",
        "early_years": DATA / "boards" / f"{program.base}_years_1_2_{program.year}.json",
        "semester_board": DATA / "parsed_json" / program.board_json_file,
        "evidence": spec_path(program).parent / "evidence.json",
    }
    missing = {key for key, path in sources.items() if not path.exists()}
    assert missing == KNOWN_MISSING_SOURCES


def test_quota_categories_and_general_requirement():
    spec = _spec()
    assert spec.total_required_credits == 182
    assert spec.degree_years == 4
    # Verified from the faculty regulations PDF sentences, not copied.
    assert spec.catalog_year_policy == "start_year"
    assert spec.group_minimums == {}
    assert spec.mandatory_courses == []
    categories = {
        cat.category_id: (cat.min_courses, cat.min_credits, len(cat.course_ids))
        for cat in spec.categories
    }
    assert categories == KNOWN_CATEGORIES
    general = spec.general_requirement
    assert general["credits_required"] == 6
    assert general["needs_review"] is True
    assert general["course_ids"] == []
    result = check_degree_length(spec)
    assert result.passed and result.problems == []


def test_unenforced_rules_and_known_gaps_are_exactly_pinned():
    spec = _spec()
    assert {r.rule_id for r in spec.course_rules if r.enforced_by == "none"} \
        == KNOWN_UNENFORCED_RULES
    assert len(spec.course_rules) == 9
    result = check_rules_enforced(spec)
    assert not result.passed
    unenforced = {p.split(":")[0].removeprefix("unenforced rule ")
                  for p in result.problems}
    assert unenforced == KNOWN_UNENFORCED_RULES

    assert {g.gap_id for g in spec.known_gaps} == KNOWN_GAPS
    gaps = check_known_gaps(spec)
    assert not gaps.passed
    assert {p.split(":")[0].removeprefix("known gap ") for p in gaps.problems} \
        == KNOWN_GAPS


def test_evidence_coverage_fully_mapped():
    """Coverage mapped 2026-12-27, like ME/EE/CS: all 633 evidence items
    accounted for (270 mapped_to, 363 not_planning_rule with a stated reason)
    and check_coverage passes. The 364 faculty-regulations (pdf:*) sentences
    are the identical Terms_BA.pdf EE maps, classified verbatim; the program
    items map to the quota, categories, general_requirement, the two new
    program rules, or the pinned known gaps (mandatory/facts and cluster
    minimums are not in the spec yet, so their listings/facts map to those
    gaps, not to invented homes). Still open, not coverage: 64 IMS items are
    not_fetched (offline collection), so freshness cannot pass until they
    are fetched live."""
    spec = _spec()
    path = spec_path(_program()).parent / "evidence.json"
    items = [EvidenceItem(**i) for i in json.loads(path.read_text(encoding="utf-8"))]
    assert Counter(i.kind for i in items) == {
        "course_fact": 123, "course_listing": 66, "policy_text": 11,
        "program_text": 3, "rule_text": 409, "section": 21,
    }
    assert len(spec.coverage) == len(items) == 633
    by_kind = Counter(
        (i.kind, "mapped" if isinstance(spec.coverage[i.id], MappedTo) else "not_planning")
        for i in items
    )
    assert by_kind == {
        ("course_fact", "mapped"): 123,
        ("course_listing", "mapped"): 66,
        ("policy_text", "mapped"): 1,
        ("policy_text", "not_planning"): 10,
        ("program_text", "not_planning"): 3,
        ("rule_text", "mapped"): 59,
        ("rule_text", "not_planning"): 350,
        ("section", "mapped"): 21,
    }
    result = check_coverage(items, spec)
    assert result.passed and result.problems == []
    ims = [i for i in items if i.id.startswith("tau:ims:")]
    assert len(ims) == 64 and all(i.data.get("not_fetched") for i in ims)
