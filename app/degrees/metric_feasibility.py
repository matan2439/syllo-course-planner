"""Bounded, exact numeric elective feasibility; deliberately not a runtime gate.

This works only for a complete, independently reviewed set of disjoint category
pools. It does not solve scheduling, prerequisite/eligibility or conditional
rules. No approximate bounds and no partial result on budget exhaustion.
"""
from dataclasses import dataclass
from decimal import Decimal, DecimalException, Inexact, localcontext
from itertools import combinations
from typing import Literal, Mapping

from app.degrees.metric_audit import Metric, ResolvedTotalRule, ScopedFacts, _read_amount
from app.degrees.spec import DegreeSpec

HARD_MAX_STEPS = 50_000


@dataclass(frozen=True)
class Feasibility:
    status: Literal["feasible_total", "infeasible_total", "needs_review"]
    attainable_totals: tuple[Decimal, ...] | None = None
    problems: tuple[str, ...] = ()


class _BudgetExceeded(Exception):
    pass


def audit_elective_totals(
    spec: DegreeSpec,
    facts: ScopedFacts,
    category_bounds: Mapping[str, ResolvedTotalRule],
    *,
    constraints_complete: bool,
    step_budget: int = 10_000,
) -> Feasibility:
    """Enumerate exact degree totals for a bounded independent numeric problem.

    The caller must attest that source coverage, cohort, placement normalization,
    and numeric category/count rules are complete. Each category with a credit
    bound must carry an independently sourced typed metric whose bounds match
    the spec. Count-only categories need no metric declaration. All pool
    members must have affirmative offering evidence and quantities in the
    applicable metric(s), even when a feasible plan would not select them.
    An attainable total is not a valid student schedule.
    """
    def refuse(message: str) -> Feasibility:
        return Feasibility("needs_review", problems=(message,))

    declared = spec.total_metric
    if not declared or facts.scope != declared.scope:
        return refuse("explicit total metric and matching catalog scope required")
    if constraints_complete is not True or spec.known_gaps:
        return refuse("incomplete constraint coverage")
    if spec.source_conflicts:
        return refuse("unresolved source conflicts")
    if spec.general_requirement is not None or spec.group_minimums or spec.course_rules:
        return refuse("general/group/conditional rules require additional modeling")
    if spec.double_counting != "forbidden" or spec.allowed_double_counted:
        return refuse("double-counting rules require additional modeling")
    if not isinstance(step_budget, int) or isinstance(step_budget, bool) or not 1 <= step_budget <= HARD_MAX_STEPS:
        return refuse("invalid search budget")

    category_ids = [cat.category_id for cat in spec.categories]
    if len(set(category_ids)) != len(category_ids):
        return refuse("duplicate category identifiers")
    if set(category_bounds) - set(category_ids):
        return refuse("metric bound for unknown category")
    ids = [m.course_id for m in spec.mandatory_courses]
    for cat in spec.categories:
        if cat.group is not None:
            return refuse("group membership requires additional modeling")
        ids.extend(cat.course_ids)
        if (cat.min_courses is not None and cat.min_courses < 0):
            return refuse(f"invalid count bound for {cat.category_id}")
        has_bounds = cat.min_credits is not None or cat.max_credits is not None
        bound = category_bounds.get(cat.category_id)
        if has_bounds:
            if not isinstance(bound, ResolvedTotalRule) or bound.scope != facts.scope:
                return refuse(f"missing or mismatched explicit category metric for {cat.category_id}")
            minimum = Decimal(str(cat.min_credits)) if cat.min_credits is not None else Decimal(0)
            maximum = Decimal(str(cat.max_credits)) if cat.max_credits is not None else None
            if not minimum.is_finite() or not (maximum is None or maximum.is_finite()):
                return refuse(f"invalid credit bound for {cat.category_id}")
            if bound.minimum != minimum or bound.maximum != maximum:
                return refuse(f"category metric bound does not match spec for {cat.category_id}")
        elif bound is not None:
            return refuse(f"unexpected metric bound for count-only category {cat.category_id}")
    if not ids or any(not cid.strip() for cid in ids):
        return refuse("no valid course pool")
    if len(ids) != len(set(ids)):
        return refuse("overlapping or duplicate course IDs")
    mandatory = {course.course_id: course for course in spec.mandatory_courses}

    amounts: dict[tuple[str, Metric], Decimal] = {}
    for cid in ids:
        row = facts.rows.get(cid)
        offering = row.get("offering") if isinstance(row, dict) else None
        semesters = offering.get("offered_semesters") if isinstance(offering, dict) else None
        if (not isinstance(semesters, list) or not semesters
                or any(s not in ("A", "B") for s in semesters)
                or offering.get("status") != "offered"):
            return refuse(f"missing or unconfirmed offering for {cid}")
        if cid in mandatory and mandatory[cid].semester not in ("either", *semesters):
            return refuse(f"mandatory offering placement not verified for {cid}")
        amount = _read_amount(row, declared.metric)
        if amount is None:
            return refuse(f"missing or invalid {declared.metric} for {cid}")
        amounts[cid, declared.metric] = amount
    for cat in spec.categories:
        bound = category_bounds.get(cat.category_id)
        if bound is not None:
            for cid in cat.course_ids:
                amount = _read_amount(facts.rows[cid], bound.metric)
                if amount is None:
                    return refuse(f"missing or invalid {bound.metric} for {cid}")
                amounts[cid, bound.metric] = amount

    steps = 0

    def spend(cost=1):
        nonlocal steps
        steps += cost
        if steps > step_budget:
            raise _BudgetExceeded

    def total_for(course_ids, metric):
        return sum((amounts[cid, metric] for cid in course_ids), Decimal(0))

    try:
        with localcontext() as ctx:
            ctx.traps[Inexact] = True
            spend(len(ids))
            attainable = {total_for(mandatory, declared.metric)}
            for cat in spec.categories:
                totals = set()
                lower = cat.min_courses or 0
                upper = len(cat.course_ids) if cat.max_courses is None else min(cat.max_courses, len(cat.course_ids))
                bound = category_bounds.get(cat.category_id)
                for n in range(lower, upper + 1):
                    for selected in combinations(cat.course_ids, n):
                        spend(1 + n)
                        if bound is not None:
                            category_total = total_for(selected, bound.metric)
                            if category_total < bound.minimum or (
                                bound.maximum is not None and category_total > bound.maximum
                            ):
                                continue
                        totals.add(total_for(selected, declared.metric))
                next_totals = set()
                # All choices are independent because every ID is disjoint.
                for left in sorted(attainable):
                    for right in sorted(totals):
                        spend()
                        next_totals.add(left + right)
                attainable = next_totals
            result = tuple(sorted(attainable))
    except _BudgetExceeded:
        return refuse("exact feasibility search budget exceeded")
    except DecimalException:
        return refuse("exact arithmetic precision exceeded")
    status = "feasible_total" if Decimal(str(spec.total_required_credits)) in result else "infeasible_total"
    return Feasibility(status, result)
