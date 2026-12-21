"""Merge gates for Stage 2 checkpoint -> enriched profile cache."""
import importlib.util
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    "merge_stage2",
    Path(__file__).parent.parent / "scripts" / "merge_stage2_checkpoint.py",
)
merge_stage2 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(merge_stage2)

CAPS = merge_stage2.PROGRAM_CAPABILITIES["electrical_engineering_2027"]
CONTENT = "הקורס עוסק בעיבוד אותות דיגיטלי ובתכן מסננים ספרתיים מתקדמים לסטודנטים"
NORMALIZED = CONTENT


def claim(**over):
    base = {
        "courseId": "0512-0001",
        "capability": "signal_processing",
        "relationship": "primary",
        "strength": 0.9,
        "inferenceLevel": "explicit",
        "confidence": 0.9,
        "evidenceSpans": [
            {"excerpt": "עיבוד אותות דיגיטלי ובתכן מסננים ספרתיים",
             "section": "summary", "startOffset": -1, "endOffset": -1}
        ],
        "rationale": "core topic",
        "needsHumanReview": False,
        "reviewReason": None,
    }
    base.update(over)
    return base


def test_accepts_grounded_explicit():
    ok, reason, spans = merge_stage2.validate_claim(claim(), CAPS, CONTENT, NORMALIZED)
    assert ok, reason
    assert spans[0]["startOffset"] == NORMALIZED.find(spans[0]["excerpt"])


def test_rejects_capability_outside_program():
    ok, reason, _ = merge_stage2.validate_claim(
        claim(capability="fluids"), CAPS, CONTENT, NORMALIZED)
    assert not ok and "outside program scope" in reason


def test_rejects_non_verbatim_excerpt():
    bad = claim(evidenceSpans=[{"excerpt": "טקסט שלא מופיע בסילבוס הזה בכלל ממש",
                                "section": None, "startOffset": -1, "endOffset": -1}])
    ok, reason, _ = merge_stage2.validate_claim(bad, CAPS, CONTENT, NORMALIZED)
    assert not ok and "verbatim" in reason


def test_rejects_excerpt_only_in_extraction_content():
    # Excerpt grounded in prerequisites/assessment but not normalizedContent
    # must not enter the normalizedContent-keyed cache.
    extraction = CONTENT + " \n דרישות קדם: מבוא למעגלים חשמליים אנלוגיים"
    c = claim(capability="circuits_electronics",
              evidenceSpans=[{"excerpt": "מבוא למעגלים חשמליים אנלוגיים",
                              "section": "prerequisites", "startOffset": -1, "endOffset": -1}])
    ok, reason, _ = merge_stage2.validate_claim(c, CAPS, extraction, NORMALIZED)
    assert not ok


def test_rejects_review_flagged_and_low_confidence():
    ok, _, _ = merge_stage2.validate_claim(
        claim(needsHumanReview=True, reviewReason="sparse"), CAPS, CONTENT, NORMALIZED)
    assert not ok
    ok, _, _ = merge_stage2.validate_claim(
        claim(confidence=0.5), CAPS, CONTENT, NORMALIZED)
    assert not ok


def test_strength_capped_by_level():
    course = {"course_id": "0512-0001"}
    ev = merge_stage2.claim_to_evidence(
        claim(strength=1.0, inferenceLevel="derived"), course,
        [{"excerpt": "x" * 25, "section": None, "startOffset": 0, "endOffset": 25}])
    assert ev["strength"] == 0.6


def test_protected_profile_never_overwritten():
    # Real cache: captured-review-v1 profiles exist; merging a claim for one
    # must skip it and leave the profile untouched.
    import json
    cache_path = (Path(__file__).parent.parent
                  / "data/enriched_profiles/electrical_engineering_2027.json")
    cache_before = json.loads(cache_path.read_text(encoding="utf-8"))
    protected = [cid for cid, p in cache_before["profiles"].items()
                 if p.get("extractorName") == "captured-review-v1"]
    assert protected
    cid = protected[0]
    extractions = {cid: {"courseId": cid, "claims": [claim(courseId=cid)]}}
    cache, _queue, stats = merge_stage2.merge(
        "electrical_engineering_2027", extractions,
        "muse-stage2-review-v1", "captured", "2026-12-21")
    assert stats["protected_skipped"] == 1
    assert cache["profiles"][cid] == cache_before["profiles"][cid]
