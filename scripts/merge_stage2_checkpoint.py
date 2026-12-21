#!/usr/bin/env python3
"""
Merge Stage 2 extraction results into a program's enriched-profile cache.

Input: a Stage 2 checkpoint (scripts/stage2_semantic_enrichment.py output) or a
plain mapping {course_id: {courseId, snapshotHash, claims: [...]}}.
Output: data/enriched_profiles/<program>.json updated in place, plus a review
queue file with every claim that was NOT merged and why.

Merge gates (all must pass for a claim to enter the cache):
  1. capability is in the program capability set ('general' claims stay in
     the checkpoint/review queue — the cache never evaluates them);
  2. inferenceLevel in {explicit, derived, estimated} and strength is capped
     deterministically by level (0.9 / 0.6 / 0.3);
  3. at least one evidence excerpt, 20-200 chars, verbatim substring of the
     course's extractionContent AND of its normalizedContent (the cache is
     keyed by normalizedContent hash, so evidence must ground there);
  4. claim not flagged needsHumanReview and confidence >= 0.6
     (estimated claims are exempt from the confidence floor, mirroring
     _flag_claim in stage2_semantic_enrichment.py, but still need a span);
  5. existing 'captured-review-v1' profiles are never overwritten.

Provenance is explicit: --extractor-name/--extractor-kind describe who really
produced the claims. Agent-reviewed extractions use kind 'captured' (the
cache enum is live_semantic|captured|legacy); only a real provider API run
may use 'live_semantic'.

Usage:
  python3 scripts/merge_stage2_checkpoint.py \
      --program electrical_engineering_2027 \
      --checkpoint data/enriched_profiles/stage2_checkpoint_electrical_engineering_2027.json \
      --extractor-name muse-stage2-review-v1 --extractor-kind captured \
      [--dry-run]
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).parent.parent

_spec = importlib.util.spec_from_file_location(
    "stage2", Path(__file__).parent / "stage2_semantic_enrichment.py"
)
_stage2 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_stage2)

PROGRAM_CAPABILITIES = _stage2.PROGRAM_CAPABILITIES
BOARD_FILE = _stage2.BOARD_FILE
build_extraction_content = _stage2.build_extraction_content
build_normalized_content = _stage2.build_normalized_content
collect_courses = _stage2.collect_courses
sha256_hex = _stage2.sha256_hex

STRENGTH_CAP = {"explicit": 0.9, "derived": 0.6, "estimated": 0.3}
MIN_EXCERPT = 20
MAX_EXCERPT = 200
REVIEW_CONFIDENCE_THRESHOLD = 0.60
PROTECTED_EXTRACTORS = {"captured-review-v1"}


def _source_url(course: dict[str, Any]) -> tuple[str | None, int | None, str | None]:
    url = course.get("syllabus_source_url") or course.get("syllabus_url")
    year = None
    if url:
        m = re.search(r"year=(\d{4})", url)
        year = int(m.group(1)) if m else None
    return url, year, course.get("syllabus_last_fetched_at")


def validate_claim(
    claim: dict[str, Any],
    program_caps: list[str],
    extraction_content: str,
    normalized_content: str,
) -> tuple[bool, str | None, list[dict[str, Any]]]:
    """Return (accepted, reject_reason, grounded_spans)."""
    cap = claim.get("capability", "")
    if cap not in program_caps:
        return False, f"capability {cap!r} outside program scope", []
    level = claim.get("inferenceLevel")
    if level not in STRENGTH_CAP:
        return False, f"inferenceLevel {level!r} not mergeable", []
    if claim.get("needsHumanReview"):
        return False, f"flagged needsHumanReview: {claim.get('reviewReason')}", []
    confidence = claim.get("confidence", 0)
    if level != "estimated" and confidence < REVIEW_CONFIDENCE_THRESHOLD:
        return False, f"confidence {confidence} < {REVIEW_CONFIDENCE_THRESHOLD}", []
    spans = claim.get("evidenceSpans") or []
    grounded: list[dict[str, Any]] = []
    for span in spans:
        excerpt = span.get("excerpt", "")
        if not (MIN_EXCERPT <= len(excerpt) <= MAX_EXCERPT):
            continue
        if excerpt not in extraction_content:
            continue
        if excerpt not in normalized_content:
            continue
        start = normalized_content.find(excerpt)
        grounded.append(
            {
                "excerpt": excerpt,
                "section": span.get("section"),
                "startOffset": start,
                "endOffset": start + len(excerpt),
            }
        )
    if not grounded:
        return False, "no excerpt verbatim in normalizedContent (20-200 chars)", []
    return True, None, grounded


def claim_to_evidence(
    claim: dict[str, Any],
    course: dict[str, Any],
    grounded_spans: list[dict[str, Any]],
) -> dict[str, Any]:
    level = claim["inferenceLevel"]
    strength = min(float(claim.get("strength", STRENGTH_CAP[level])), STRENGTH_CAP[level])
    url, year, retrieved = _source_url(course)
    return {
        "courseId": course["course_id"],
        "capability": claim["capability"],
        "claim": claim.get("rationale") or f"stage2 {level} evidence",
        "strength": strength,
        "sourceType": "official_syllabus",
        "sourceUrl": url,
        "sourceAuthority": "tau_official_syllabus",
        "sourceYear": year,
        "extractedEvidence": " … ".join(s["excerpt"] for s in grounded_spans),
        "inferenceLevel": level,
        "confidence": min(float(claim.get("confidence", strength)), STRENGTH_CAP[level] + 0.1),
        "retrievedAt": retrieved,
        "evidenceSpans": grounded_spans,
    }


def merge(
    program_id: str,
    extractions: dict[str, dict[str, Any]],
    extractor_name: str,
    extractor_kind: str,
    created_at: str,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, int]]:
    board = json.loads((REPO_ROOT / BOARD_FILE[program_id]).read_text(encoding="utf-8"))
    courses = {c["course_id"]: c for c in collect_courses(board)}
    cache_path = REPO_ROOT / f"data/enriched_profiles/{program_id}.json"
    cache = json.loads(cache_path.read_text(encoding="utf-8"))
    program_caps = PROGRAM_CAPABILITIES[program_id]

    review_queue: list[dict[str, Any]] = []
    stats = {"courses_seen": 0, "profiles_updated": 0, "claims_accepted": 0,
             "claims_review": 0, "protected_skipped": 0, "unknown_course": 0}

    for course_id, entry in sorted(extractions.items()):
        extraction = entry.get("extraction", entry)
        stats["courses_seen"] += 1
        course = courses.get(course_id)
        if course is None:
            stats["unknown_course"] += 1
            continue
        existing = cache["profiles"].get(course_id)
        if existing and existing.get("extractorName") in PROTECTED_EXTRACTORS:
            stats["protected_skipped"] += 1
            continue
        extraction_content = build_extraction_content(course)
        normalized_content = build_normalized_content(course)
        accepted: list[dict[str, Any]] = []
        for claim in extraction.get("claims", []):
            ok, reason, grounded = validate_claim(
                claim, program_caps, extraction_content, normalized_content
            )
            if ok:
                accepted.append(claim_to_evidence(claim, course, grounded))
                stats["claims_accepted"] += 1
            else:
                stats["claims_review"] += 1
                review_queue.append(
                    {"courseId": course_id, "capability": claim.get("capability"),
                     "reviewReason": reason, "claim": claim}
                )
        if not accepted:
            continue
        # Union with existing evidence by capability, keeping the stronger.
        by_cap: dict[str, dict[str, Any]] = {}
        for ev in (existing or {}).get("evidence", []):
            by_cap[ev["capability"]] = ev
        for ev in accepted:
            prev = by_cap.get(ev["capability"])
            if prev is None or ev["strength"] >= prev.get("strength", 0):
                by_cap[ev["capability"]] = ev
        cache["profiles"][course_id] = {
            "courseId": course_id,
            "snapshotHash": sha256_hex(normalized_content),
            "schemaVersion": cache.get("schemaVersion", "1"),
            "ontologyVersion": cache.get("ontologyVersion", "1"),
            "extractorVersion": cache.get("extractorVersion", "1"),
            "extractorName": extractor_name,
            "extractorKind": extractor_kind,
            "evaluatedCapabilities": list(program_caps),
            "evidence": sorted(by_cap.values(), key=lambda e: e["capability"]),
            "quarantined": (existing or {}).get("quarantined", []),
            "createdAt": created_at,
        }
        stats["profiles_updated"] += 1

    if stats["profiles_updated"]:
        cache["generatedAt"] = f"{created_at}T00:00:00.000Z"
    return cache, review_queue, stats


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--program", required=True, choices=list(BOARD_FILE.keys()))
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--extractor-name", required=True)
    parser.add_argument("--extractor-kind", required=True,
                        choices=["live_semantic", "captured", "legacy"])
    parser.add_argument("--created-at", default="2026-12-21")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    extractions = json.loads(Path(args.checkpoint).read_text(encoding="utf-8"))
    cache, review_queue, stats = merge(
        args.program, extractions, args.extractor_name, args.extractor_kind, args.created_at
    )
    print(json.dumps(stats, indent=2))
    print(f"review queue: {len(review_queue)} claims")
    if args.dry_run:
        print("DRY RUN — nothing written.")
        return 0
    cache_path = REPO_ROOT / f"data/enriched_profiles/{args.program}.json"
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    queue_path = REPO_ROOT / "data/enriched_profiles/stage2_review_queue.json"
    queue_path.write_text(json.dumps(review_queue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {cache_path}")
    print(f"wrote {queue_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
