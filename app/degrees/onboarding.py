"""Generic program onboarding report: what a new degree still needs, from data alone.

One checklist for every program, derived only from its registry entry and spec —
no per-program code. A degree is onboarded by filling data (registry entry,
spec.json, evidence, facts, boards) until every item passes; `degree.py publish`
remains the live gate. This report never opens a program: draft stays draft
until publish's live checks all pass.
"""
from __future__ import annotations

from dataclasses import dataclass

from app.degrees.registry import ProgramEntry
from app.degrees.spec import DegreeSpec

# Rule kinds the shared evaluator interprets generically today
# (shared/planner/degree-rule-schema.ts EVALUATED_DEGREE_RULE_KINDS).
# language_requirement is deliberately absent: it has an explanatory
# needs_review branch only and can never pass/fail without
# language-of-instruction data, so it still counts as without an evaluator.
EVALUATED_RULE_KINDS = {"mutually_exclusive", "equivalent_to", "distinct_categories",
                        "year_restriction", "offering_window", "annual", "same_semester",
                        "study_duration", "load_limit", "cohort_restriction"}


@dataclass(frozen=True)
class OnboardingItem:
    key: str
    done: bool
    detail: str


def onboarding_report(entry: ProgramEntry, spec: DegreeSpec | None,
                      *, has_evidence: bool, has_board: bool,
                      has_early_board: bool) -> list[OnboardingItem]:
    """Checklist for one program. Pure: callers supply file-existence facts."""
    items = [OnboardingItem("registry", True,
                            f"{entry.id} registered as {entry.status}")]
    if spec is None:
        items.append(OnboardingItem("spec", False, "no spec.json yet — run degree.py init"))
        return items
    items.append(OnboardingItem(
        "quota", spec.total_required_credits > 0,
        f"total_required_credits={spec.total_required_credits:g}, degree_years={spec.degree_years}"))
    items.append(OnboardingItem(
        "mandatory", bool(spec.mandatory_courses),
        f"{len(spec.mandatory_courses)} mandatory courses mapped"))
    cats = spec.categories
    capped = [c.category_id for c in cats
               if c.max_courses is not None or c.max_credits is not None]
    items.append(OnboardingItem(
        "categories", bool(cats) and all(c.course_ids for c in cats),
        f"{len(cats)} categories, group_minimums={spec.group_minimums or '{}'}"
        + (f", capped={capped}" if capped else "")))
    items.append(OnboardingItem(
        "general_requirement", spec.general_requirement is not None,
        "שאר רוח / general requirement mapped" if spec.general_requirement
        else "general requirement (שאר רוח) not mapped"))
    unenforced = [r.rule_id for r in spec.course_rules if r.enforced_by == "none"]
    unevaluated = sorted({r.kind for r in spec.course_rules
                          if r.kind not in EVALUATED_RULE_KINDS})
    items.append(OnboardingItem(
        "rules", not unenforced,
        f"{len(spec.course_rules)} course_rules; unenforced={unenforced or '[]'}"
        + (f"; kinds without evaluator={unevaluated}" if unevaluated else "")))
    items.append(OnboardingItem(
        "evidence", has_evidence and bool(spec.coverage),
        f"evidence={'yes' if has_evidence else 'missing'}, "
        f"coverage entries={len(spec.coverage)}"))
    items.append(OnboardingItem(
        "known_gaps", not spec.known_gaps,
        f"{len(spec.known_gaps)} known gaps open"))
    items.append(OnboardingItem(
        "boards", has_board and has_early_board,
        f"main board={'yes' if has_board else 'missing'}, "
        f"early-years board={'yes' if has_early_board else 'missing'}"))
    items.append(OnboardingItem(
        "live_gate", entry.status == "live",
        "live" if entry.status == "live"
        else f"{entry.status} — publish only via degree.py publish (live checks)"))
    return items


def render_onboarding(entry: ProgramEntry, items: list[OnboardingItem]) -> str:
    lines = [f"# Onboarding — {entry.id} ({entry.status})", ""]
    lines += [f"- [{'x' if i.done else ' '}] {i.key}: {i.detail}" for i in items]
    done = sum(i.done for i in items)
    lines += ["", f"{done}/{len(items)} done"]
    return "\n".join(lines) + "\n"
