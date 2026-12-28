"""Opt-in, offline *total only* audit; deliberately not a release/runtime gate.

TAU records semester hours (shaotuni) and weighted grade credits (mishkal)
separately. Never use the latter as a fallback for the former, or vice versa.
An explicit, resolved rule must name both the metric and the comparison.
"""
from dataclasses import dataclass
from decimal import Decimal, DecimalException, Inexact, localcontext
from math import isfinite
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.degrees.facts import program_view


Metric = Literal["semester_hours", "weighted_credits"]
Status = Literal["passes_total", "fails_total", "needs_review"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class CatalogScope(_Strict):
    institution: str = Field(min_length=1, pattern=r"\S")
    program_id: str = Field(min_length=1, pattern=r"\S")
    source_year: int = Field(gt=0)
    tcid: str = Field(min_length=1, pattern=r"\S")


class ResolvedTotalRule(_Strict):
    """A normative minimum or interval, not an observed/ambiguous source range.

    Its provenance and cohort applicability must be resolved by the caller
    before constructing it; this class cannot verify the underlying texts.
    """

    scope: CatalogScope
    metric: Metric
    minimum: Decimal = Field(ge=0, allow_inf_nan=False)
    maximum: Decimal | None = Field(default=None, ge=0, allow_inf_nan=False)
    source_ids: tuple[str, ...] = Field(min_length=1)

    @field_validator("minimum", "maximum", mode="before")
    @classmethod
    def _numeric_bound(cls, value):
        if value is not None and type(value) not in (int, float, Decimal):
            raise ValueError("bound must be an explicit number")
        return value

    @model_validator(mode="after")
    def _interval(self):
        if self.maximum is not None and self.maximum < self.minimum:
            raise ValueError("maximum is less than minimum")
        if any(not source.strip() for source in self.source_ids):
            raise ValueError("every source id must be non-empty")
        return self


class UnresolvedTotalRule(_Strict):
    """Recorded disagreement/conditional or descriptive range, not a rule."""

    scope: CatalogScope
    explanation: str = Field(min_length=1, pattern=r"\S")
    source_ids: tuple[str, ...] = Field(min_length=1)


@dataclass(frozen=True)
class ScopedFacts:
    scope: CatalogScope
    rows: dict


def select_scoped_facts(snapshot: dict, scope: CatalogScope) -> ScopedFacts:
    """Use the same per-program lookup as the normal official facts loader.

    The caller must load the actual year-specific snapshot named by scope.
    This function cannot authenticate that file's acquisition date or origin.
    """
    return ScopedFacts(scope, program_view(snapshot, scope.tcid))


@dataclass(frozen=True)
class TotalAudit:
    status: Status
    metric: Metric | None
    total: Decimal | None
    problems: tuple[str, ...] = ()


_FIELDS = {"semester_hours": "weekly_hours", "weighted_credits": "credits"}


def _read_amount(row: dict | None, metric: Metric) -> Decimal | None:
    if not isinstance(row, dict):
        return None
    program = row.get("program")
    if not isinstance(program, dict):
        return None
    value = program.get(_FIELDS[metric])
    # Zero is valid; booleans, strings, Infinity, negatives and absence aren't.
    # Decimal(str(value)) retains the JSON decimal without binary-float summing.
    if type(value) not in (int, float, Decimal):
        return None
    if isinstance(value, float) and not isfinite(value):
        return None
    try:
        amount = Decimal(str(value))
    except (ValueError, DecimalException):
        return None
    if not amount.is_finite() or amount < 0:
        return None
    return amount


def audit_selection_total(
    rule: ResolvedTotalRule | UnresolvedTotalRule,
    facts: ScopedFacts,
    course_ids: list[str],
    *,
    selection_complete: bool,
) -> TotalAudit:
    """Audit just the numeric total for a declared complete course selection.

    No category, prerequisites, enrollment, offering, exemption, duplication
    allowance, or personal eligibility claims. Cross-window/annual placements
    must be normalized to one authorized degree contribution before calling;
    repeated IDs are not silently deduplicated. Credit supplements without an
    explicit metric/provenance (the old extra_credits dict) are not accepted.
    """
    if isinstance(rule, UnresolvedTotalRule):
        return TotalAudit("needs_review", None, None, (rule.explanation,))
    metric = rule.metric
    if facts.scope != rule.scope:
        return TotalAudit("needs_review", metric, None, ("catalog scope mismatch",))
    if selection_complete is not True:
        return TotalAudit("needs_review", metric, None, ("selection incomplete",))
    if not course_ids or any(not isinstance(cid, str) or not cid.strip() for cid in course_ids):
        return TotalAudit("needs_review", metric, None, ("selection has no valid course IDs",))
    if len(set(course_ids)) != len(course_ids):
        return TotalAudit("needs_review", metric, None, ("duplicate course IDs require placement resolution",))

    amounts = {cid: _read_amount(facts.rows.get(cid), metric) for cid in course_ids}
    unknown = tuple(f"missing or invalid {metric} for {cid}" for cid in sorted(amounts) if amounts[cid] is None)
    if unknown:
        return TotalAudit("needs_review", metric, None, unknown)
    # Never silently round an amount outside the arithmetic context's exact
    # precision. These official course quantities are normally very small.
    try:
        with localcontext() as ctx:
            ctx.traps[Inexact] = True
            total = sum((x for x in amounts.values() if x is not None), Decimal(0))
    except DecimalException:
        return TotalAudit("needs_review", metric, None, ("exact total outside supported arithmetic precision",))
    if total < rule.minimum:
        return TotalAudit("fails_total", metric, total, (f"below minimum {rule.minimum}",))
    if rule.maximum is not None and total > rule.maximum:
        return TotalAudit("fails_total", metric, total, (f"above maximum {rule.maximum}",))
    return TotalAudit("passes_total", metric, total)
