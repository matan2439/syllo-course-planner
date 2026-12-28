"""Consistency (spec vs. official course facts) and plannability (built board) gates.

``facts`` is one program's flat view of ``tau_course_facts_<year>.json``
(``app.degrees.facts.load_program_facts``):
``course_id -> {"offering": {"offered_semesters": [...], "status": ...}, "program": {"credits",
"weekly_hours"} | None, ...}``. Problems prefixed ``warn:`` never fail a check.
"""
from typing import Any, Optional

from app.analysis.board_audit import audit_board
# Deliberate coupling: the board's own category reader, so check_board_carries_requirements sees
# exactly what the builder/validation read (a parallel re-implementation could drift from it).
from app.analysis.program_requirements import _get_unified_categories
from app.degrees.checks import CheckResult
from app.degrees.offering_windows import offering_window_ordinals, window_semesters
from app.degrees.registry import load_institution
from app.degrees.metric_audit import CatalogScope, ResolvedTotalRule, ScopedFacts, audit_selection_total
from app.degrees.spec import DegreeSpec, spec_to_program

WARN = "warn:"


def _result(name: str, problems: list[str]) -> CheckResult:
    return CheckResult(
        name=name,
        passed=not any(not p.startswith(WARN) for p in problems),
        problems=sorted(problems),
    )


def _credits(facts: dict, extra: dict[str, float], cid: str) -> Optional[float]:
    program = (facts.get(cid) or {}).get("program")
    if program and program.get("credits") is not None:
        return float(program["credits"])
    value = extra.get(cid)
    return float(value) if value is not None else None


def _fmt(x: float) -> str:
    return str(int(x)) if float(x).is_integer() else f"{x:g}"


def _referenced(spec: DegreeSpec) -> list[str]:
    """Mandatory + category course ids (the general requirement is handled separately)."""
    ids = [m.course_id for m in spec.mandatory_courses]
    for cat in spec.categories:
        ids.extend(cat.course_ids)
    return list(dict.fromkeys(ids))


def check_courses_known(
    spec: DegreeSpec, facts: dict, extra_credits: Optional[dict[str, float]] = None
) -> CheckResult:
    """Every referenced course has credits; missing hours / unknown offering only warn.

    ``extra_credits`` supplements credits for courses the facts file does not cover
    (e.g. early-year courses sourced from the builder's own course index).
    """
    extra = extra_credits or {}
    problems: list[str] = []
    for cid in _referenced(spec):
        fact = facts.get(cid)
        if _credits(facts, extra, cid) is None:
            problems.append(f"no credits for {cid}")
        program = (fact or {}).get("program") or {}
        if program and program.get("weekly_hours") is None:
            problems.append(f"{WARN} no weekly hours for {cid}")
        offering = (fact or {}).get("offering") or {}
        if offering.get("status", "unknown") == "unknown":
            problems.append(f"{WARN} offering unknown for {cid}")
    gen = spec.general_requirement
    if gen:
        no_credit = [c for c in gen.get("course_ids", []) if _credits(facts, extra, c) is None]
        if no_credit:
            problems.append(f"{WARN} general requirement: {len(no_credit)} course(s) have no credits")
    return _result("courses_known", problems)


def check_double_counting(spec: DegreeSpec) -> CheckResult:
    allowed = set(spec.allowed_double_counted)
    problems: list[str] = []
    if spec.double_counting == "forbidden" and allowed:
        problems.append("allow-list set but double_counting is forbidden")
        allowed = set()
    homes: dict[str, list[str]] = {}
    for m in spec.mandatory_courses:
        homes.setdefault(m.course_id, []).append("mandatory")
    for cat in spec.categories:
        for cid in cat.course_ids:
            homes.setdefault(cid, []).append(cat.category_id)
    gen = spec.general_requirement or {}
    for cid in gen.get("course_ids", []):
        homes.setdefault(cid, []).append(gen.get("category_id", "general_requirement"))
    problems += [
        f"{cid} counted in several places: {', '.join(sorted(where))}"
        for cid, where in homes.items()
        if len(where) > 1 and cid not in allowed
    ]
    return _result("double_counting", problems)


def check_degree_length(spec: DegreeSpec) -> CheckResult:
    """The degree is ``spec.degree_years`` (N) long: the boards cover Years 1-2 (early window)
    and Years 3..N (main board).

    Fails for every mandatory course whose year is outside 1..N (the build would otherwise drop
    it silently). A year with no mandatory course (e.g. an electives-only final year) is fine.
    A ``study_duration`` rule that states the standard length (``params.semesters`` /
    ``params.years``) must agree with N. A disagreement stays red even when it is recorded in
    ``source_conflicts``: which official source governs is the owner's decision, so the problem
    names the rule and the matching conflict (one citing any of the rule's source ids).
    """
    n = spec.degree_years
    problems: list[str] = []
    for m in spec.mandatory_courses:
        if not 1 <= m.year <= n:
            problems.append(f"mandatory {m.course_id} is in year {m.year}, outside the degree's years 1-{n} "
                            f"(degree_years {n})")
    for r in spec.course_rules:
        if r.kind != "study_duration":
            continue
        semesters, years = r.params.get("semesters"), r.params.get("years")
        found = []
        if semesters is not None and semesters != 2 * n:
            whole = "" if semesters % 2 == 0 else " (not whole years: degree_years cannot express it yet)"
            found.append(f"says {semesters} semesters{whole}, but degree_years {n} is {2 * n} semesters")
        if years is not None and years != n:
            found.append(f"says {years} years, but degree_years is {n}")
        if not found:
            continue
        cited = set(r.source_ids)
        conflicts = [i for i, c in enumerate(spec.source_conflicts) if cited & set(c.sources)]
        if conflicts:
            refs = ", ".join(f"source_conflicts[{i}] ({spec.source_conflicts[i].description!r})" for i in conflicts)
            tail = f"; recorded as {refs} — the owner decides which source governs"
        else:
            tail = "; record a source_conflicts entry and ask the owner which source governs"
        problems += [f"study_duration rule {r.rule_id} {f}{tail}" for f in found]
    return _result("degree_length", problems)


def check_mandatory_offered(spec: DegreeSpec, facts: dict) -> CheckResult:
    problems: list[str] = []
    for m in spec.mandatory_courses:
        offering = (facts.get(m.course_id) or {}).get("offering")
        if not offering or offering.get("status", "unknown") == "unknown":
            problems.append(f"{WARN} no offering data for mandatory {m.course_id}")
            continue
        if offering["status"] == "not_offered":
            problems.append(f"mandatory {m.course_id} is not offered")
            continue
        semesters = offering.get("offered_semesters") or []
        if not semesters:
            problems.append(f"{WARN} mandatory {m.course_id} is offered but lists no semesters")
        if m.semester != "either" and semesters and m.semester not in semesters:
            problems.append(
                f"mandatory {m.course_id} placed in semester {m.semester} "
                f"but offered only in {','.join(semesters)}"
            )
    return _result("mandatory_offered", problems)


def _check_explicit_totals(spec: DegreeSpec, facts: dict, catalog_scope: CatalogScope | None) -> CheckResult:
    """Exact total only for a forced complete selection. Variable elective pools
    and rule interactions need an actual feasibility model, not a greedy guess.
    """
    declared = spec.total_metric
    if catalog_scope is None or catalog_scope != declared.scope:
        return _result("totals", ["cannot compute explicit total: catalog scope missing or mismatched"])
    if spec.source_conflicts:
        return _result("totals", ["cannot compute explicit total: unresolved official source conflicts"])
    ids = [m.course_id for m in spec.mandatory_courses]
    if spec.general_requirement or spec.group_minimums or spec.course_rules:
        return _result("totals", ["cannot compute explicit total: general/group/course rules require feasibility audit"])
    for cat in spec.categories:
        if cat.min_credits is not None or cat.max_credits is not None:
            return _result("totals", [f"cannot compute explicit total: category {cat.category_id} has unscoped metric bounds"])
        if (cat.min_courses or 0) != len(cat.course_ids) or (
            cat.max_courses is not None and cat.max_courses < len(cat.course_ids)
        ):
            return _result("totals", [f"cannot compute explicit total: variable selection in category {cat.category_id} requires feasibility audit"])
        ids.extend(cat.course_ids)
    # The legacy extra_credits supplement is deliberately ignored on this path.
    rule = ResolvedTotalRule(
        scope=declared.scope, metric=declared.metric, minimum=spec.total_required_credits,
        maximum=spec.total_required_credits, source_ids=tuple(declared.source_ids),
    )
    audit = audit_selection_total(rule, ScopedFacts(catalog_scope, facts), ids, selection_complete=True)
    if audit.status == "passes_total":
        return _result("totals", [])
    return _result("totals", [f"explicit {audit.metric}: {p}" for p in audit.problems])


def check_totals(
    spec: DegreeSpec, facts: dict, extra_credits: Optional[dict[str, float]] = None,
    *, catalog_scope: CatalogScope | None = None,
) -> CheckResult:
    """Minimum required credits must fit the total, and a full selection must reach it.

    required = all mandatory credits + per category the larger of (its ``min_courses``
    smallest courses, ``min_credits``) + extra group-minimum courses (smallest remaining
    in the group) + the general requirement's credits when determinable (its official
    ``credits_required`` when stated, else from its courses' credits). A category whose
    pool is a subset of an already-accounted category's pool is nested inside it (e.g.
    IE's 15 core credits inside its 24 cluster credits): only the part of its minimum
    exceeding the containing minimum adds to required, never the whole minimum again.
    reachable = mandatory + every category course + the general requirement's capped amount.
    """
    if spec.total_metric is not None:
        return _check_explicit_totals(spec, facts, catalog_scope)
    extra = extra_credits or {}
    problems: list[str] = []

    def credit(cid: str) -> Optional[float]:
        return _credits(facts, extra, cid)

    missing = sorted({c for c in _referenced(spec) if credit(c) is None})
    if missing:
        return _result("totals", [f"cannot compute totals: no credits for {', '.join(missing)}"])

    mandatory_ids = {m.course_id for m in spec.mandatory_courses}
    mandatory = sum(credit(c) for c in mandatory_ids)
    required = mandatory
    parts = [f"mandatory {_fmt(mandatory)}"]

    picked: set[str] = set()
    group_counts: dict[str, int] = {}
    needs: list[tuple[Any, float]] = []
    for cat in spec.categories:
        ranked = sorted(cat.course_ids, key=lambda c: (credit(c), c))
        n = cat.min_courses or 0
        if n > len(ranked):
            problems.append(f"category {cat.category_id} needs {n} courses but lists {len(ranked)}")
            n = len(ranked)
        need = max(sum(credit(c) for c in ranked[:n]), cat.min_credits or 0.0)
        picked.update(ranked[:n])
        if cat.group:
            group_counts[cat.group] = group_counts.get(cat.group, 0) + n
        needs.append((cat, need))
    # Nested minimums: largest pools first, so a subset category (core inside
    # clusters) is accounted inside its container instead of added on top. A
    # nested category adds only its excess over the smallest containing
    # minimum; a zero-minimum pool view never contains anything, so disjoint
    # minimum categories inside it still add up in full.
    accounted: list[tuple[set, float]] = []
    for cat, need in sorted(needs, key=lambda item: (-len(set(item[0].course_ids)), -item[1])):
        pool = set(cat.course_ids)
        containers = [entry for entry in accounted if entry[1] > 0 and pool <= entry[0]]
        if not containers:
            contribution = need
        else:
            smallest = min(containers, key=lambda entry: len(entry[0]))
            contribution = max(0.0, need - smallest[1])
        accounted.append((pool, need))
        required += contribution
        if contribution:
            parts.append(f"{cat.category_id} {_fmt(contribution)}")

    for group, minimum in spec.group_minimums.items():
        extra_n = minimum - group_counts.get(group, 0)
        if extra_n <= 0:
            continue
        pool = sorted(
            {c for cat in spec.categories if cat.group == group for c in cat.course_ids} - picked,
            key=lambda c: (credit(c), c),
        )
        if len(pool) < extra_n:
            problems.append(f"group {group} needs {extra_n} more courses but only {len(pool)} remain")
        need = sum(credit(c) for c in pool[:extra_n])
        required += need
        parts.append(f"{group} group extra {_fmt(need)}")

    gen_min = gen_max = 0.0
    gen = spec.general_requirement
    if gen:
        gen_credits = sorted(c for c in (credit(i) for i in gen.get("course_ids", [])) if c is not None)
        n = gen.get("min_courses") or 0
        stated = gen.get("credits_required")
        gen_min = max(float(gen.get("min_credits") or 0.0), float(stated or 0.0))
        if n and len(gen_credits) >= n:
            gen_min = max(gen_min, sum(gen_credits[:n]))
            gen_max = max(gen_min, sum(gen_credits[-n:]))
        else:
            gen_max = gen_min
            if n and not gen_min:
                problems.append(
                    f"{WARN} general requirement credits unknown ({n} courses); excluded from totals"
                )
        required += gen_min
        if gen_min:
            parts.append(f"general {_fmt(gen_min)}")

    total = spec.total_required_credits
    if required > total:
        problems.append(f"minimum required {_fmt(required)} exceeds total {_fmt(total)} ({' + '.join(parts)})")

    reachable = mandatory + gen_max + sum(
        credit(c) for c in {i for cat in spec.categories for i in cat.course_ids} - mandatory_ids
    )
    if reachable < total:
        problems.append(
            f"a full selection reaches only {_fmt(reachable)} of {_fmt(total)} "
            f"(mandatory {_fmt(mandatory)} + all category courses + general {_fmt(gen_max)})"
        )
    return _result("totals", problems)


def check_rules_enforced(
    spec: DegreeSpec, boards: dict | None = None, facts: dict | None = None,
) -> CheckResult:
    """Every recorded course rule is enforced somewhere; ``enforced_by: none`` fails.

    ``enforced_by: evaluator`` is only honest for a kind the shared generic
    evaluator interprets (mirrors EVALUATED_DEGREE_RULE_KINDS in
    shared/planner/degree-rule-schema.ts, which additionally requires the
    rule to classify ``evaluated`` — no unmodeled params).
    """
    # Mirror of SUPPORTED_RULE_PARAMS in shared/planner/degree-rule-schema.ts:
    # an evaluator claim is honest only for a supported kind whose shape the
    # evaluator interprets and whose params carry no unmodeled condition
    # (classification "evaluated" there). The release gate must reject the
    # same claims the TypeScript validator rejects.
    supported_params = {
        "mutually_exclusive": set(),
        "equivalent_to": set(),
        "distinct_categories": {"min_courses", "min_distinct_categories",
                                "category_members",
                                "same_track_requires_third_lab",
                                "third_lab_counts_toward_theory_credits"},
        "year_restriction": {"years", "from_semester", "min_average",
                             "admission_interview"},
        "offering_window": {"semesters", "max_courses"},
        "annual": {"semesters"},
        "same_semester": {"semesters"},
        "study_duration": {"max_semesters", "semesters", "years"},
        "load_limit": {"max_courses", "scope", "max_per_semester",
                       "min_load_fraction_without_approval"},
        "cohort_restriction": {"cohort", "semesters", "years", "min_average",
                               "completed_recommended_plan", "program",
                               "registration"},
    }

    def evaluator_claim_problem(rule) -> str | None:
        if rule.kind not in supported_params:
            return (f"rule {rule.rule_id} claims evaluator enforcement but "
                    f"kind {rule.kind} has no evaluator")
        unmodeled = sorted(set(rule.params) - supported_params[rule.kind])
        if unmodeled:
            return (f"rule {rule.rule_id} claims evaluator enforcement but "
                    f"params {unmodeled} are not modeled by the evaluator")
        ids, params = rule.course_ids, rule.params
        distinct = len(set(ids)) == len(ids) and all(ids)
        shape_ok = {
            "mutually_exclusive": distinct and len(ids) >= 2,
            "equivalent_to": distinct and len(ids) >= 2,
            "distinct_categories": bool(ids) and all(
                k in params for k in
                ("min_courses", "min_distinct_categories", "category_members")),
            "year_restriction": bool(ids) and bool(
                {"years", "from_semester"} & set(params)),
            "offering_window": bool(ids) and bool(params.get("semesters")),
            "same_semester": distinct and len(ids) >= 2
                             and isinstance(params.get("semesters"), list)
                             and bool(params.get("semesters"))
                             and all(type(n) is int and n > 0 for n in params.get("semesters", []))
                             and len(set(params.get("semesters", []))) == len(params.get("semesters", [])),
            "annual": distinct and isinstance(params.get("semesters"), list)
                      and len(params["semesters"]) >= 2,
            "study_duration": bool(
                {"max_semesters", "semesters", "years"} & set(params)),
            "load_limit": bool(
                {"max_courses", "max_per_semester",
                 "min_load_fraction_without_approval",
                 "max_timetable_overlap_hours_without_approval",
                 "exam_overlap_requires_approval"} & set(params)),
            "cohort_restriction": distinct and bool(ids) and bool(params),
        }[rule.kind]
        if not shape_ok:
            return (f"rule {rule.rule_id} claims evaluator enforcement but "
                    f"its {rule.kind} shape is not interpretable")
        return None

    problems = [
        f"unenforced rule {r.rule_id}: {r.note}" for r in spec.course_rules if r.enforced_by == "none"
    ] + [
        problem for r in spec.course_rules if r.enforced_by == "evaluator"
        for problem in [evaluator_claim_problem(r)] if problem
    ]
    for rule in spec.course_rules:
        if rule.kind != "offering_window" or rule.enforced_by != "board":
            continue
        definition = rule.model_dump()
        ordinals = offering_window_ordinals(definition)
        if ordinals is None:
            problems.append(f"{rule.rule_id}: unsupported board offering window")
            continue
        course_id = rule.course_ids[0]
        offering = (facts or {}).get(course_id, {}).get("offering", {})
        status = offering.get("status")
        if status not in {"offered", "not_offered"}:
            problems.append(f"{rule.rule_id}: missing verified offering for {course_id}")
            continue
        offered = offering["offered_semesters"] if status == "offered" else []
        for name in ("board", "early_years"):
            board = (boards or {}).get(name)
            if board is None:
                problems.append(f"{rule.rule_id}: missing built {name}")
                continue
            meta = board.get("metadata", {})
            expected = window_semesters(board, ordinals, offered)
            rows = [c for c in meta.get("program_repository_courses", []) if c["course_id"] == course_id]
            if (definition not in meta.get("degree_rules", []) or len(rows) != 1
                    or rows[0].get("offering_window_semesters") != expected
                    or rows[0].get("effective_allowed_semesters") != expected):
                problems.append(f"{rule.rule_id}: {name} does not encode the offering window {expected}")
    return _result("rules_enforced", problems)


def check_known_gaps(spec: DegreeSpec) -> CheckResult:
    """Official sources not yet read: one failing problem per recorded gap."""
    problems = [f"known gap {g.gap_id}: {g.description}" for g in spec.known_gaps]
    return _result("known_gaps", problems)


def check_board_carries_requirements(spec: DegreeSpec) -> CheckResult:
    """Every spec requirement reaches the board; one failing problem per one that cannot.

    The board consumes only what ``spec_to_program`` emits, read the way the builder reads it
    (``_get_unified_categories``). A group minimum is carried either generically
    (``group_minimums``) or under the legacy keys the spec declares for that group
    (``group_legacy_keys``). Category ``min_credits``/``max_courses``/``max_credits`` are
    carried the same way and enforced by board validation, so a stated value that does not
    reach the emitted category list is a problem. Unsupported requirements include a
    category the builder never reads (e.g. an unkeyed grouped category with no plain
    category beside it). A dropped requirement stays red until the board carries it --
    never a silent drop.
    """
    if spec.total_metric is not None:
        return _result("board_carries_requirements", ["explicit total metric cannot reach the legacy runtime yet"])
    problems: list[str] = []
    program = spec_to_program(spec)
    reqs = program["requirements"]
    for group, minimum in sorted(spec.group_minimums.items()):
        legacy_keys = spec.group_legacy_keys.get(group)
        if legacy_keys is not None and reqs.get(legacy_keys.minimum_key) == minimum:
            continue
        if legacy_keys is None and reqs.get("group_minimums", {}).get(group) == minimum:
            continue
        problems.append(f"group_minimums.{group} ({minimum} courses) cannot reach the board: "
                        f"its group minimum was not emitted")
    unified = _get_unified_categories(program)
    read = {c.get("category_id") for c in unified}
    emitted = {c.get("category_id"): c for c in unified}
    key_of = {cid: key for key, cid in spec.legacy.get("requirement_category_keys", {}).items()}
    for cat in spec.categories:
        # A stated cap must reach the board's category list verbatim; validation
        # enforces max_* from there, so a dropped cap would silently uncap.
        for field in ("max_courses", "max_credits"):
            stated = getattr(cat, field)
            if stated is None or cat.category_id not in emitted:
                continue
            carried = emitted[cat.category_id].get(field)
            if carried is None or float(carried) != float(stated):
                problems.append(f"categories[{cat.category_id}].{field} ({_fmt(float(stated))}) "
                                f"cannot reach the board: emitted as {carried!r}")
        if cat.category_id not in read:
            key = key_of.get(cat.category_id)
            if key and "elective_categories" in reqs:
                cause = (f"keyed as requirements.{key}, but shadowed: elective_categories takes precedence "
                         f"over the PDF-format reader that reads requirement keys")
            elif key:
                cause = f"keyed as requirements.{key}, a key the board's reader does not read"
            else:
                cause = (f"no requirement key, and group {cat.group!r} has no legacy categories key "
                         f"while no plain category emits an elective_categories list")
            problems.append(f"categories[{cat.category_id}] never reaches the board's category list: {cause}")
    problems += _general_credits_problems(spec)
    return _result("board_carries_requirements", problems)


def _general_credits_problems(spec: DegreeSpec) -> list[str]:
    """``general_requirement.credits_required`` is spec-only (the board enforces its ``min_courses``),
    so it is carried only when it equals min_courses x the institution's
    ``generalRequirement.creditsPerCourse``. If that can't be verified, it counts as not carried."""
    gen = spec.general_requirement or {}
    stated = gen.get("credits_required")
    if stated is None:
        return []
    try:
        per_course = load_institution(spec.institution)["generalRequirement"]["creditsPerCourse"]
    except (KeyError, TypeError):
        per_course = None
    n = gen.get("min_courses") or 0
    if per_course is not None and float(stated) == n * float(per_course):
        return []
    why = (f"{spec.institution} states no generalRequirement.creditsPerCourse to verify it"
           if per_course is None else f"min_courses {n} x {_fmt(float(per_course))} credits per course "
                                      f"= {_fmt(n * float(per_course))}")
    return [f"general_requirement.credits_required ({_fmt(float(stated))}) cannot reach the board: it "
            f"enforces the general min_courses only, and {why}"]


def check_plannable(board: dict[str, Any]) -> CheckResult:
    problems = [
        f"{i.check}: {i.course_id or '-'}: {i.message}"
        for i in audit_board(board)
        if i.level == "error"
    ]
    return _result("plannable", problems)
