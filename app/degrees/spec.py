"""DegreeSpec: the one structured requirements format every degree uses (spec.json).

Generic fields are the source of truth for what they cover. ``legacy`` holds, verbatim,
only what the current board builder needs that has no generic home yet, so
``spec_to_program`` can rebuild the exact enriched-program dict the builder consumes today.
"""
import json
import re
from pathlib import Path
from typing import Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.degrees.registry import ProgramEntry, load_institution
from app.degrees.metric_audit import CatalogScope, Metric

ROOT = Path(__file__).resolve().parents[2]
DEGREES_DIR = ROOT / "data" / "degrees"
EARLY_YEAR_INDEX = ROOT / "data" / "config" / "early_year_courses.json"

CatalogYearPolicy = Literal["start_year", "may_opt_newer", "always_latest"]
Semester = Literal["A", "B", "either"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExplicitAmountMetric(_Strict):
    """Scope and named source evidence for an independently interpreted amount."""
    scope: CatalogScope
    metric: Metric
    source_ids: list[str] = Field(min_length=1)

    @model_validator(mode="after")
    def _source_present(self):
        if any(not source.strip() for source in self.source_ids):
            raise ValueError("each metric source must be named")
        return self


class MandatoryCourse(_Strict):
    course_id: str
    year: int
    semester: Semester
    placement_rule: str


class Category(_Strict):
    category_id: str
    name_he: str
    min_courses: Optional[int] = None
    min_credits: Optional[float] = None
    # Caps are first-class like the minimums: None/absent = no cap, 0 = none
    # allowed. Enforced wherever min_* is (validate / recompute / planner).
    max_courses: Optional[int] = Field(default=None, ge=0)
    max_credits: Optional[float] = Field(default=None, ge=0)
    # For opt-in exact audit only. Never infer this from the degree metric.
    amount_metric: ExplicitAmountMetric | None = None
    course_ids: list[str]
    group: Optional[str] = None

    @model_validator(mode="after")
    def _max_not_below_min(self):
        if self.max_courses is not None and self.max_courses < (self.min_courses or 0):
            raise ValueError(
                f"category {self.category_id}: max_courses {self.max_courses} "
                f"is below min_courses {self.min_courses or 0}")
        if (self.max_credits is not None and self.min_credits is not None
                and self.max_credits < self.min_credits):
            raise ValueError(
                f"category {self.category_id}: max_credits {self.max_credits} "
                f"is below min_credits {self.min_credits}")
        return self


class MappedTo(_Strict):
    # One spec home, or several when a single evidence item states several rules.
    mapped_to: Union[str, list[str]]

    @property
    def targets(self) -> list[str]:
        return [self.mapped_to] if isinstance(self.mapped_to, str) else list(self.mapped_to)

    def maps_to(self, path: str) -> bool:
        return path in self.targets


class NotPlanningRule(_Strict):
    not_planning_rule: str


CoverageEntry = Union[MappedTo, NotPlanningRule]


RuleKind = Literal[
    "equivalent_to", "prerequisite_substitute", "year_restriction", "cohort_restriction",
    "offering_window", "annual", "same_semester", "general_requirement_exemption",
    # "N courses from K different categories" (e.g. TAU EE: 4 core courses from 4 tracks).
    # params: min_courses, min_distinct_categories, category_members {category_id: [course ids]}.
    "distinct_categories",
    "selected_track_allocation",
    # The source says the courses overlap and cannot both be taken.
    "mutually_exclusive",
    # A degree-wide requirement on the language of instruction (e.g. N courses in English).
    "language_requirement",
    # Bounds on what a semester may hold (e.g. under 75% of a full load needs approval; at most
    # N graduate courses per semester). course_ids empty when it applies to every course.
    "load_limit",
    # The degree's standard length or its extension (e.g. 8 semesters; one extra year with
    # approval).
    "study_duration",
    # How prerequisites are interpreted degree-wide (e.g. a prerequisite may be taken in parallel).
    "prerequisite_policy",
]


SELECTED_TRACK_ALLOCATION_PARAMS = {
    "selected_track_count", "courses_per_selected_track", "track_members",
    "required_core_members", "additional_elective_count",
    "minimum_total_semester_hours", "minimum_track_semester_hours",
    "semester_hours_by_course",
}


def selected_track_allocation_shape(course_ids: list[str], params: dict) -> bool:
    """Mirror the shared selected-track allocator's bounded, explicit shape."""
    def nonempty(x):
        return isinstance(x, str) and bool(x.strip())

    def natural(x):
        return type(x) is int and x >= 0

    def half_hours(x):
        return type(x) in (int, float) and x > 0 and x < float("inf") and (x * 2) % 1 == 0

    def unique_strings(x):
        return isinstance(x, list) and all(nonempty(i) for i in x) and len(set(x)) == len(x)

    if not unique_strings(course_ids) or not (1 <= len(course_ids) <= 300):
        return False
    ids = set(course_ids)
    selected = params.get("selected_track_count")
    per_track = params.get("courses_per_selected_track")
    extra = params.get("additional_elective_count")
    members = params.get("track_members")
    core = params.get("required_core_members")
    track_hours = params.get("minimum_track_semester_hours")
    hours = params.get("semester_hours_by_course")
    if (not natural(selected) or not 1 <= selected <= 8
            or not natural(per_track) or not 1 <= per_track <= 12
            or not natural(extra) or not half_hours(params.get("minimum_total_semester_hours"))
            or not all(isinstance(x, dict) for x in (members, core, track_hours, hours))):
        return False
    if (len(members) < selected or not all(nonempty(k) for k in members)
            or set(core) != set(members) or set(hours) != ids
            or not all(half_hours(v) for v in hours.values())
            or not set(track_hours) <= set(members)
            or not all(half_hours(v) for v in track_hours.values())):
        return False
    covered = set()
    for key, pool in members.items():
        required = core[key]
        if (not unique_strings(pool) or len(pool) < per_track or not set(pool) <= ids
                or not unique_strings(required) or not 1 <= len(required) <= per_track
                or not set(required) <= set(pool)):
            return False
        covered.update(pool)
    return covered == ids and selected * per_track + extra <= len(ids)


class CourseRule(_Strict):
    """An official course-level rule the generic requirement fields cannot hold.

    ``enforced_by`` says honestly where it is enforced today: ``board`` only when the built
    board demonstrably encodes it (the ``note`` names the board field), ``evaluator`` only
    when the shared generic evaluator classifies the rule ``evaluated`` (supported kind,
    sound shape, no unmodeled params — a rule that can only fail on part of its conditions
    or can never pass stays ``none``), otherwise ``none`` (``check_rules_enforced`` then
    fails until something enforces it).
    """

    rule_id: str = Field(min_length=1)
    kind: RuleKind
    course_ids: list[str]
    params: dict = {}
    source_ids: list[str]
    enforced_by: Literal["board", "evaluator", "none"]
    note: str = Field(min_length=1, pattern=r"\S")


class GroupLegacyKeys(_Strict):
    """Legacy requirement keys one category group is emitted under, as spec data.

    A group with an entry here is written to the legacy program dict under these
    keys (its minimum and its category list, categories carrying no ``group``
    field) instead of the generic ``group_minimums`` / ``elective_categories``
    path. This is how a migrated program keeps its exact legacy shape (ME's
    ``core`` group) with no group name hardcoded in code; a new program simply
    omits the entry and rides the generic path.
    """

    minimum_key: str = Field(min_length=1)
    categories_key: str = Field(min_length=1)


class KnownGap(_Strict):
    """An official source that was not read, so it may hold rules the spec does not have.

    ``check_known_gaps`` fails while any gap is recorded: a gap is closed by reading the
    source and mapping what it says, never by deleting the entry.
    """

    gap_id: str = Field(min_length=1)
    description: str = Field(min_length=1, pattern=r"\S")
    source_ids: list[str]


class SourceConflict(_Strict):
    """Official sources disagree (about a course, or program-wide when ``course_id`` is None);
    recorded instead of silently resolved."""

    course_id: Optional[str] = None
    description: str
    sources: list[str]


class ExplicitTotalMetric(ExplicitAmountMetric):
    """An explicitly resolved *exact* total, for the offline audit only."""
    comparison: Literal["exact"]
    # Source/cohort and constraint completeness must be attested before an
    # exact numeric result is certified. This does not attest schedulability.
    constraints_complete: bool = Field(default=False, strict=True)


class DegreeAmountReview(_Strict):
    """Source-backed descriptive amounts only. Never a validated degree quota."""
    status: Literal["needs_review"]
    scope: CatalogScope
    reported_degree_semester_hours: float = Field(ge=0, allow_inf_nan=False)
    reported_mandatory_semester_hours: float = Field(ge=0, allow_inf_nan=False)
    listed_mandatory_semester_hours: float = Field(ge=0, allow_inf_nan=False)
    listed_mandatory_weighted_credits: float = Field(ge=0, allow_inf_nan=False)
    degree_weighted_credit_quota: None = None
    degree_source_ids: list[str] = Field(min_length=1)
    mandatory_source_ids: list[str] = Field(min_length=1)

    @model_validator(mode="after")
    def _source_present(self):
        if any(not source.strip() for source in self.degree_source_ids + self.mandatory_source_ids):
            raise ValueError("each review source must be named")
        return self


class DegreeAmountRangeReview(DegreeAmountReview):
    """A descriptive source interval, not an exact required target or a cap."""
    reported_degree_semester_hours: None
    reported_degree_semester_hours_range: tuple[float, float]
    reported_mandatory_weighted_credits: float = Field(ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _valid_range(self):
        from math import isfinite
        low, high = self.reported_degree_semester_hours_range
        if not (isfinite(low) and isfinite(high) and 0 <= low < high):
            raise ValueError("source review needs a finite descriptive range")
        return self


class DegreeSpec(_Strict):
    """A degree's requirements in the one generic format.

    ``mandatory_courses`` covers every year of the degree. It is currently a mirror kept
    synchronized with the builder input files (the legacy ``courses_file`` for Y3/Y4 and
    ``data/config/early_year_courses.json`` for Y1/Y2), enforced by
    ``tests/test_degree_spec.py::test_mandatory_courses_match_builder_inputs``. A course the
    two sources place differently appears once here and is listed in ``source_conflicts``.
    A later task makes the builder inputs generated from the spec.

    ``degree_years`` is the degree's standard length (from the program page's year sections).
    It sets the board windows: the early board is Years 1-2, the main board Years 3..N. It is
    spec-only (the legacy program has no equivalent) and never reaches ``spec_to_program``.
    """

    program_id: str
    institution: str
    source_year: int
    total_required_credits: float
    # The numeric legacy field is unchanged; an explicit contract is opt-in.
    # This slice does not model normative intervals or ambiguous source ranges.
    total_metric: ExplicitTotalMetric | None = None
    degree_amount_review: DegreeAmountReview | DegreeAmountRangeReview | None = None
    degree_years: int = Field(default=4, ge=3, le=6)
    catalog_year_policy: Optional[CatalogYearPolicy] = None
    mandatory_courses: list[MandatoryCourse]
    categories: list[Category]
    group_minimums: dict[str, int]
    group_legacy_keys: dict[str, GroupLegacyKeys] = {}
    general_requirement: Optional[dict] = None
    double_counting: Literal["forbidden", "allowed_listed"] = "forbidden"
    allowed_double_counted: list[str] = []
    ui: dict
    legacy: dict
    coverage: dict[str, CoverageEntry] = {}
    source_conflicts: list[SourceConflict] = []
    course_rules: list[CourseRule] = []
    known_gaps: list[KnownGap] = []

    @model_validator(mode="before")
    @classmethod
    def _explicit_total_number(cls, raw):
        if isinstance(raw, dict) and raw.get("total_metric") is not None:
            if type(raw.get("total_required_credits")) not in (int, float):
                raise ValueError("explicit total requires a numeric target")
            from math import isfinite
            for cat in raw.get("categories", []):
                if not isinstance(cat, dict):
                    continue
                for key in ("min_courses", "max_courses"):
                    value = cat.get(key)
                    if value is not None and (type(value) is not int or value < 0):
                        raise ValueError(f"explicit category {key} requires a nonnegative integer")
                for key in ("min_credits", "max_credits"):
                    value = cat.get(key)
                    if value is not None and (
                        type(value) not in (int, float) or not isfinite(value) or value < 0
                    ):
                        raise ValueError(f"explicit category {key} requires a finite nonnegative number")
        return raw

    @model_validator(mode="after")
    def _total_metric_scope(self):
        if self.degree_amount_review is not None:
            review = self.degree_amount_review
            if (review.scope.institution, review.scope.program_id, review.scope.source_year) != (
                self.institution, self.program_id, self.source_year
            ):
                raise ValueError("degree amount review scope disagrees with spec")
            if isinstance(review, DegreeAmountRangeReview):
                if review.reported_degree_semester_hours_range[0] != self.total_required_credits:
                    raise ValueError("legacy layout target must remain the reported range's lower end")
            elif review.reported_degree_semester_hours != self.total_required_credits:
                raise ValueError("reported degree hours disagree with exact source summary")
            if self.total_metric is not None:
                raise ValueError("unresolved amount review cannot coexist with a resolved total metric")
        if self.total_metric is not None:
            from math import isfinite
            scope = self.total_metric.scope
            if (scope.institution, scope.program_id, scope.source_year) != (
                self.institution, self.program_id, self.source_year
            ):
                raise ValueError("total metric scope disagrees with spec")
            if not isfinite(self.total_required_credits) or self.total_required_credits < 0:
                raise ValueError("explicit total must be finite and nonnegative")
        for cat in self.categories:
            if cat.amount_metric is None:
                continue
            if self.total_metric is None:
                raise ValueError("explicit category metric requires an explicit degree metric")
            if cat.amount_metric.scope != self.total_metric.scope:
                raise ValueError(f"category {cat.category_id}: amount metric scope disagrees with degree")
            if cat.min_credits is None and cat.max_credits is None:
                raise ValueError(f"category {cat.category_id}: amount metric needs a declared bound")
        return self

    @model_validator(mode="after")
    def _distinct_category_rules(self):
        category_ids = {c.category_id for c in self.categories}
        for r in self.course_rules:
            if r.kind == "selected_track_allocation":
                if not selected_track_allocation_shape(r.course_ids, r.params):
                    raise ValueError(f"rule {r.rule_id}: invalid selected-track allocation")
                # Track members are non-counting views, not category buckets:
                # their union belongs to one canonical degree elective pool.
                if sum(set(cat.course_ids) == set(r.course_ids) for cat in self.categories) != 1:
                    raise ValueError(f"rule {r.rule_id}: expected one canonical elective category")
                continue
            if r.kind != "distinct_categories":
                continue
            p = r.params
            members = p.get("category_members")
            if not isinstance(p.get("min_courses"), int) or not isinstance(p.get("min_distinct_categories"), int):
                raise ValueError(f"rule {r.rule_id}: distinct_categories needs integer min_courses and "
                                 f"min_distinct_categories")
            if not isinstance(members, dict) or not members:
                raise ValueError(f"rule {r.rule_id}: distinct_categories needs category_members")
            unknown = sorted(set(members) - category_ids)
            if unknown:
                raise ValueError(f"rule {r.rule_id}: category_members names unknown categories {unknown}")
            listed = {c for ids in members.values() for c in ids}
            if listed != set(r.course_ids):
                raise ValueError(f"rule {r.rule_id}: course_ids must equal the union of category_members")
        return self

    @model_validator(mode="after")
    def _group_legacy_keys_sane(self):
        reserved = {"group_minimums", "elective_categories", "general_requirements"}
        seen: dict[str, str] = {}
        for group, keys in self.group_legacy_keys.items():
            for key in (keys.minimum_key, keys.categories_key):
                if key in reserved:
                    raise ValueError(f"group {group!r}: legacy key {key!r} collides with a generic key")
                if key in seen:
                    raise ValueError(f"legacy key {key!r} claimed by both {seen[key]!r} and {group!r}")
                seen[key] = group
        return self

    @model_validator(mode="after")
    def _unique_rule_ids(self):
        ids = [r.rule_id for r in self.course_rules]
        dups = sorted({i for i in ids if ids.count(i) > 1})
        if dups:
            raise ValueError(f"duplicate course rule ids: {dups}")
        gaps = [g.gap_id for g in self.known_gaps]
        dups = sorted({i for i in gaps if gaps.count(i) > 1})
        if dups:
            raise ValueError(f"duplicate known gap ids: {dups}")
        return self


# ---------------------------------------------------------------- io


def spec_path(program: ProgramEntry) -> Path:
    return DEGREES_DIR / program.institution / program.base / str(program.year) / "spec.json"


def load_spec(path: Path) -> DegreeSpec:
    return DegreeSpec.model_validate_json(Path(path).read_text(encoding="utf-8"))


def write_spec(spec: DegreeSpec, path: Path) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = spec.model_dump(mode="json")
    for key in ("total_metric", "degree_amount_review"):
        if data.get(key) is None:
            data.pop(key, None)
    # Unstated caps stay absent from the file (like the legacy emission), so
    # rewriting a shipped spec does not add null max_* noise to every category.
    for cat in data.get("categories", []):
        for field in ("max_courses", "max_credits", "amount_metric"):
            if cat.get(field) is None:
                cat.pop(field, None)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_bytes(text.encode("utf-8"))  # LF on every OS


# ---------------------------------------------------------------- spec -> legacy program

# Legacy enriched-program keys rebuilt from generic fields (everything else is in legacy).
_GENERIC_PROGRAM_KEYS = {"program_id", "total_required_hours", "ui", "requirements"}
_GENERIC_REQUIREMENT_KEYS = {"general_requirements"}
_LEGACY_CATEGORY_KEYS = {"category_id", "name_he", "min_courses", "min_credits",
                         "max_courses", "max_credits", "course_ids"}
# general_requirement keys the legacy program has no equivalent for (never emitted to it)
_SPEC_ONLY_GENERAL_KEYS = {"credits_required"}


def _number(value: float):
    return int(value) if float(value).is_integer() else value


def _category_to_legacy(cat: Category, legacy_groups: set[str] = frozenset()) -> dict:
    # min_courses is always explicit: an unstated minimum is "no minimum" (0), never the board's
    # old implicit "at least 1". (Every migrated legacy category states it, so ME round-trips.)
    # A category in a legacy-keyed group carries no ``group`` field: its group is
    # named by the legacy categories key it is emitted under (see GroupLegacyKeys).
    out: dict = {"category_id": cat.category_id, "name_he": cat.name_he, "min_courses": cat.min_courses or 0}
    if cat.min_credits is not None:
        out["min_credits"] = _number(cat.min_credits)
    # Caps only when stated: an uncapped category emits exactly as before.
    if cat.max_courses is not None:
        out["max_courses"] = cat.max_courses
    if cat.max_credits is not None:
        out["max_credits"] = _number(cat.max_credits)
    if cat.group is not None and cat.group not in legacy_groups:
        out["group"] = cat.group
    out["course_ids"] = list(cat.course_ids)
    return out


def spec_to_program(spec: DegreeSpec) -> dict:
    """Rebuild the enriched-program dict ``build_semester_board(program=...)`` consumes.

    Only legacy pieces are emitted: mandatory_courses (all years) is not part of the
    enriched dict, which points at its Y3/Y4 courses file via legacy requirements.
    """
    if spec.total_metric is not None:
        raise ValueError("explicit total metric cannot reach the legacy runtime yet")
    legacy = spec.legacy
    cats = {c.category_id: c for c in spec.categories}

    requirements: dict = dict(legacy.get("requirements", {}))
    legacy_groups = set(spec.group_legacy_keys)
    for group, keys in spec.group_legacy_keys.items():
        if group in spec.group_minimums:
            requirements[keys.minimum_key] = spec.group_minimums[group]
    generic_minimums = {g: n for g, n in spec.group_minimums.items() if g not in legacy_groups}
    if generic_minimums:
        requirements["group_minimums"] = generic_minimums
    for group, keys in spec.group_legacy_keys.items():
        members = [_category_to_legacy(c, legacy_groups) for c in spec.categories if c.group == group]
        if members:
            requirements[keys.categories_key] = members
    keyed = legacy.get("requirement_category_keys", {})
    for key, category_id in keyed.items():
        requirements[key] = _category_to_legacy(cats[category_id], legacy_groups)
    # A category with no legacy key and no group (any degree but a migrated one) goes to the
    # builder's classic ``elective_categories`` list. That format is read INSTEAD of the PDF
    # one, so it then lists every unkeyed category, legacy-grouped ones included.
    keyed_ids = set(keyed.values())
    if generic_minimums or any(c.group is None and c.category_id not in keyed_ids for c in spec.categories):
        requirements["elective_categories"] = [
            _category_to_legacy(c, legacy_groups) for c in spec.categories if c.category_id not in keyed_ids
        ]
    if spec.general_requirement is not None:
        requirements["general_requirements"] = {
            k: v for k, v in spec.general_requirement.items() if k not in _SPEC_ONLY_GENERAL_KEYS
        }

    program: dict = dict(legacy.get("program", {}))
    program["program_id"] = spec.program_id
    program["total_required_hours"] = _number(spec.total_required_credits)
    if spec.degree_amount_review is not None:
        program["degree_amount_review"] = spec.degree_amount_review.model_dump(mode="json")
    program["requirements"] = requirements
    program["ui"] = spec.ui
    if spec.ui.get("validate_course_rules"):
        program["course_rules"] = [rule.model_dump() for rule in spec.course_rules]

    order = legacy.get("key_order", {})
    return {
        **{k: program[k] for k in order.get("program", []) if k in program},
        **program,
        "requirements": {
            **{k: requirements[k] for k in order.get("requirements", []) if k in requirements},
            **requirements,
        },
    }


# ---------------------------------------------------------------- legacy program -> spec (migration)

_SEMESTER_ID = re.compile(r"^year_(\d+)_semester_([ab])$")


def _parse_semester_ids(ids: list[str], course_id: str) -> tuple[int, Semester]:
    parsed = []
    for sid in ids:
        m = _SEMESTER_ID.match(sid)
        if not m:
            raise ValueError(f"{course_id}: unrecognized semester id {sid!r}")
        parsed.append((int(m.group(1)), m.group(2).upper()))
    years = {y for y, _ in parsed}
    if len(years) != 1:
        raise ValueError(f"{course_id}: allowed semesters span several years {ids}")
    semesters = {s for _, s in parsed}
    return years.pop(), (semesters.pop() if len(semesters) == 1 else "either")


def _category_from_legacy(raw: dict, group: Optional[str]) -> Category:
    unknown = set(raw) - _LEGACY_CATEGORY_KEYS
    if unknown:
        raise ValueError(f"category {raw.get('category_id')!r} has unmapped keys {sorted(unknown)}")
    return Category(**raw, group=group)


def _early_year_mandatory(program_id: str) -> list[MandatoryCourse]:
    if not EARLY_YEAR_INDEX.exists():
        return []
    rows = json.loads(EARLY_YEAR_INDEX.read_text(encoding="utf-8")).get(program_id, [])
    out = []
    for row in rows:
        year, semester = _parse_semester_ids([row["semesterId"]], row["courseId"])
        out.append(MandatoryCourse(course_id=row["courseId"], year=year, semester=semester,
                                   placement_rule="fixed_semester"))
    return out


def _late_year_mandatory(program: dict) -> list[MandatoryCourse]:
    ref = program.get("requirements", {}).get("mandatory_courses") or {}
    if not ref.get("courses_file"):
        return []
    rows = json.loads((ROOT / ref["courses_file"]).read_text(encoding="utf-8"))["courses"]
    page_rules = {c["course_id"]: c.get("placement_rule") for c in program.get("mandatory_courses_from_page", [])}
    out = []
    for row in rows:
        cid = row["course_id"]
        allowed = row.get("allowed_semesters") or []
        year, semester = _parse_semester_ids(allowed, cid)
        if row.get("year") is not None and row["year"] != year:
            raise ValueError(f"{cid}: year {row['year']} disagrees with allowed semesters {allowed}")
        rule = page_rules.get(cid) or ("fixed_semester" if len(allowed) == 1 else "choose_one_allowed_semester")
        out.append(MandatoryCourse(course_id=cid, year=year, semester=semester, placement_rule=rule))
    return out


def program_to_spec(program: dict, entry: ProgramEntry) -> DegreeSpec:
    """Express a legacy enriched program as a DegreeSpec (migration only)."""
    if program.get("program_id") != entry.id:
        raise ValueError(f"program_id {program.get('program_id')!r} != registry id {entry.id!r}")
    reqs = program.get("requirements", {})

    # All years: Y3/Y4 from the legacy mandatory file win over a Y1/Y2 duplicate, because
    # that file is what the board builder places today.
    # A course both sources place differently is kept once (late placement) and recorded.
    late = _late_year_mandatory(program)
    late_by_id = {m.course_id: m for m in late}
    early = _early_year_mandatory(entry.id)
    mandatory = [m for m in early if m.course_id not in late_by_id] + late
    early_src = EARLY_YEAR_INDEX.relative_to(ROOT).as_posix()
    late_src = (reqs.get("mandatory_courses") or {}).get("courses_file", "")
    conflicts = []
    for m in early:
        other = late_by_id.get(m.course_id)
        if other is None or (other.year, other.semester) == (m.year, m.semester):
            continue
        conflicts.append(SourceConflict(
            course_id=m.course_id,
            description=(
                f"listed Y{m.year}/{m.semester} in {early_src} and Y{other.year}/{other.semester} "
                f"in {late_src}; both current boards place it. mandatory_courses keeps "
                f"Y{other.year}/{other.semester}."
            ),
            sources=[early_src, late_src],
        ))

    # Legacy group shape, discovered by key pattern, never by group name: a
    # ``<group>_categories`` list of category dicts plus an optional
    # ``<group>_courses_total_min``. The group name is whatever the legacy keys
    # say; it is recorded as spec data (``group_legacy_keys``) so the round trip
    # re-emits the exact legacy keys. ``elective_categories`` is the classic
    # generic list, not a group.
    group_legacy_keys: dict[str, GroupLegacyKeys] = {}
    for key, value in reqs.items():
        if key.endswith("_categories") and key != "elective_categories" and isinstance(value, list):
            group = key[: -len("_categories")]
            group_legacy_keys[group] = GroupLegacyKeys(
                minimum_key=f"{group}_courses_total_min", categories_key=key)
    for key in reqs:
        if key.endswith("_courses_total_min"):
            group = key[: -len("_courses_total_min")]
            group_legacy_keys.setdefault(group, GroupLegacyKeys(
                minimum_key=key, categories_key=f"{group}_categories"))
    legacy_group_keys = {k for keys in group_legacy_keys.values()
                         for k in (keys.minimum_key, keys.categories_key)}

    categories = [
        _category_from_legacy(c, group)
        for group, keys in group_legacy_keys.items()
        for c in reqs.get(keys.categories_key, [])
    ]
    category_keys: dict[str, str] = {}
    for key, value in reqs.items():
        if key in _GENERIC_REQUIREMENT_KEYS or key in legacy_group_keys:
            continue
        if not (isinstance(value, dict) and "category_id" in value):
            continue
        categories.append(_category_from_legacy(value, None))
        category_keys[key] = value["category_id"]

    group_minimums = {
        group: reqs[keys.minimum_key]
        for group, keys in group_legacy_keys.items() if keys.minimum_key in reqs
    }

    policy = entry.catalog_year_policy or load_institution(entry.institution).get("catalogYearPolicy")

    legacy = {
        "program": {k: v for k, v in program.items() if k not in _GENERIC_PROGRAM_KEYS},
        "requirements": {
            k: v for k, v in reqs.items()
            if k not in _GENERIC_REQUIREMENT_KEYS and k not in legacy_group_keys and k not in category_keys
        },
        "requirement_category_keys": category_keys,
        "key_order": {"program": list(program), "requirements": list(reqs)},
    }

    return DegreeSpec(
        program_id=entry.id,
        institution=entry.institution,
        source_year=entry.source_year,
        total_required_credits=program["total_required_hours"],
        catalog_year_policy=policy,
        mandatory_courses=mandatory,
        categories=categories,
        group_minimums=group_minimums,
        group_legacy_keys=group_legacy_keys,
        general_requirement=reqs.get("general_requirements"),
        ui=program.get("ui", {}),
        legacy=legacy,
        coverage={},
        source_conflicts=conflicts,
    )


# ---------------------------------------------------------------- path resolution

_BRACKET = r"\[([^\[\]]+)\]"
_PATHS = {
    "mandatory": re.compile(rf"^mandatory_courses{_BRACKET}$"),
    "category": re.compile(rf"^categories{_BRACKET}$"),
    "category_course": re.compile(rf"^categories{_BRACKET}\.course_ids{_BRACKET}$"),
    "group": re.compile(r"^group_minimums\.([^.\[\]]+)$"),
    "rule": re.compile(rf"^course_rules{_BRACKET}$"),
    "gap": re.compile(rf"^known_gaps{_BRACKET}$"),
}


def resolve_spec_path(spec: DegreeSpec, path: str) -> bool:
    """True when ``path`` names an existing target in ``spec``; False otherwise (never raises)."""
    try:
        if not isinstance(path, str):
            return False
        if path == "total_required_credits":
            return spec.total_required_credits is not None
        if path == "general_requirement":
            return spec.general_requirement is not None
        if path == "catalog_year_policy":
            return spec.catalog_year_policy is not None
        if path == "degree_years":
            return True  # always set (default 4)
        if m := _PATHS["mandatory"].match(path):
            return any(c.course_id == m.group(1) for c in spec.mandatory_courses)
        if m := _PATHS["category"].match(path):
            return any(c.category_id == m.group(1) for c in spec.categories)
        if m := _PATHS["category_course"].match(path):
            return any(c.category_id == m.group(1) and m.group(2) in c.course_ids for c in spec.categories)
        if m := _PATHS["gap"].match(path):
            return any(g.gap_id == m.group(1) for g in spec.known_gaps)
        if m := _PATHS["rule"].match(path):
            return any(r.rule_id == m.group(1) for r in spec.course_rules)
        if m := _PATHS["group"].match(path):
            return m.group(1) in spec.group_minimums
        return False
    except Exception:
        return False
