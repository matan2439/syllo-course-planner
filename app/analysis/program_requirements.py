"""
Generic program requirements engine.

Loads and validates degree-completion requirements from a program JSON file.
Supports two requirement formats:

  Classic format  — requirements.elective_categories (list of category dicts)
  PDF format      — requirements.core_categories + requirements.advanced_labs
                    + requirements.other_specialization, course details in
                    elective_courses and other_specialization_electives arrays.

Both formats are normalised internally by _get_unified_categories(), so all
public functions work with either.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.analysis.eligibility_engine import normalize_course_id
from app.parsing.tau_curriculum_document import CurriculumPlannerRequirements
from app.pipeline.bulk_import_courses import load_course_ids


@dataclass(frozen=True)
class CrossTrackRequirementStatus:
    selected_track_courses: int
    selected_core_courses: int
    distinct_core_tracks: int
    selected_advanced_labs: int
    distinct_lab_tracks: int
    valid: bool


def _maximum_distinct_track_assignment(
    selected_course_ids: set[str],
    track_pools: list[tuple[str, set[str]]],
) -> int:
    """Return the largest one-course-per-track assignment supported by facts."""
    assigned_course_by_track: dict[str, str] = {}

    def assign(course_id: str, visited_tracks: set[str]) -> bool:
        for track_name, course_ids in track_pools:
            if course_id not in course_ids or track_name in visited_tracks:
                continue
            visited_tracks.add(track_name)
            existing_course = assigned_course_by_track.get(track_name)
            if existing_course is None or assign(existing_course, visited_tracks):
                assigned_course_by_track[track_name] = course_id
                return True
        return False

    for course_id in sorted(selected_course_ids):
        assign(course_id, set())
    return len(assigned_course_by_track)


def validate_cross_track_requirements(
    selected_course_ids: tuple[str, ...] | list[str] | set[str],
    requirements: CurriculumPlannerRequirements,
) -> CrossTrackRequirementStatus:
    """Validate global course and distinct-track minima without double counting."""
    selected = {normalize_course_id(course_id) for course_id in selected_course_ids}
    track_ids = {
        normalize_course_id(course_id)
        for category in requirements.track_categories
        for course_id in category.course_ids
    }
    core_ids = {
        normalize_course_id(course_id)
        for category in requirements.track_categories
        for course_id in category.core_course_ids
    }
    lab_ids = {
        normalize_course_id(course_id)
        for category in requirements.advanced_lab_categories
        for course_id in category.course_ids
    }
    selected_track_ids = selected & track_ids
    selected_core_ids = selected & core_ids
    selected_lab_ids = selected & lab_ids
    distinct_core_tracks = _maximum_distinct_track_assignment(
        selected_core_ids,
        [
            (
                category.track_name,
                {normalize_course_id(course_id) for course_id in category.core_course_ids},
            )
            for category in requirements.track_categories
        ],
    )
    distinct_lab_tracks = _maximum_distinct_track_assignment(
        selected_lab_ids,
        [
            (
                category.track_name,
                {normalize_course_id(course_id) for course_id in category.course_ids},
            )
            for category in requirements.advanced_lab_categories
        ],
    )
    mandatory_ids = {
        normalize_course_id(course_id)
        for course_id in requirements.mandatory_course_ids
    }
    valid = (
        mandatory_ids <= selected
        and len(selected_track_ids) >= requirements.total_track_courses
        and len(selected_core_ids) >= requirements.minimum_core_courses
        and distinct_core_tracks >= requirements.minimum_distinct_core_tracks
        and len(selected_lab_ids) >= requirements.advanced_labs_required
        and distinct_lab_tracks >= requirements.minimum_distinct_lab_tracks
    )
    return CrossTrackRequirementStatus(
        selected_track_courses=len(selected_track_ids),
        selected_core_courses=len(selected_core_ids),
        distinct_core_tracks=distinct_core_tracks,
        selected_advanced_labs=len(selected_lab_ids),
        distinct_lab_tracks=distinct_lab_tracks,
        valid=valid,
    )


# ---------------------------------------------------------------------------
# Internal normalisation
# ---------------------------------------------------------------------------

def _get_unified_categories(program_requirements: dict[str, Any]) -> list[dict[str, Any]]:
    """
    Return a unified list of category dicts regardless of program format.

    Classic format: reads requirements.elective_categories directly.

    PDF format: merges requirements.core_categories, requirements.advanced_labs,
    and requirements.other_specialization.  course_ids come from the
    requirements.*[].course_ids fields (already embedded in the JSON).
    """
    reqs = program_requirements.get("requirements", {})
    if not isinstance(reqs, dict):
        return []

    # --- Classic format -------------------------------------------------------
    # (plus the general requirement, which both formats keep under its own key)
    if "elective_categories" in reqs:
        cats = list(reqs["elective_categories"])
        general = reqs.get("general_requirements")
        if isinstance(general, dict) and general.get("category_id") not in {c.get("category_id") for c in cats}:
            cats.append(dict(general))
        return cats

    # --- PDF format -----------------------------------------------------------
    cats: list[dict[str, Any]] = []

    for cc in reqs.get("core_categories", []):
        cats.append(dict(cc))

    adv = reqs.get("advanced_labs")
    if isinstance(adv, dict):
        cats.append(dict(adv))

    other = reqs.get("other_specialization")
    if isinstance(other, dict):
        cats.append(dict(other))

    # General degree requirements outside the engineering elective pool (e.g.
    # קורסי שער רוח) — same shape as advanced_labs/other_specialization, kept
    # under its own key so it's never mixed into the engineering categories.
    general = reqs.get("general_requirements")
    if isinstance(general, dict):
        cats.append(dict(general))

    return cats


def get_all_program_course_ids(program_requirements: dict[str, Any]) -> set[str]:
    """
    Return the set of all normalised course IDs covered by a program,
    across all categories (both formats).  Used for filtering allowed electives.
    """
    ids: set[str] = set()
    for cat in _get_unified_categories(program_requirements):
        for cid in cat.get("course_ids", []):
            ids.add(normalize_course_id(cid))
        fpath_str = cat.get("course_ids_file")
        if fpath_str:
            fpath = Path(fpath_str)
            if fpath.exists():
                for cid in load_course_ids(fpath):
                    ids.add(normalize_course_id(cid))
    return ids


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def load_program_requirements(program_json_path: str | Path) -> dict[str, Any]:
    """Load and return the full program dict from *program_json_path*."""
    path = Path(program_json_path)
    return json.loads(path.read_text(encoding="utf-8"))


def build_course_category_map(
    program_requirements: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    """
    Return course_id → {category_id, name_he, needs_review}.

    Works with both classic (elective_categories) and PDF (core_categories …)
    formats.  Mandatory courses are also mapped to category_id="mandatory".
    """
    cats   = _get_unified_categories(program_requirements)
    cat_map: dict[str, dict[str, Any]] = {}

    for cat in cats:
        cat_id    = cat.get("category_id", "")
        name_he   = cat.get("name_he", "")
        needs_rev = bool(cat.get("needs_review", False))

        for cid in cat.get("course_ids", []):
            cat_map[normalize_course_id(cid)] = {
                "category_id":  cat_id,
                "name_he":      name_he,
                "needs_review": needs_rev,
            }

        fpath_str = cat.get("course_ids_file")
        if fpath_str:
            fpath = Path(fpath_str)
            if fpath.exists():
                for cid in load_course_ids(fpath):
                    cat_map[normalize_course_id(cid)] = {
                        "category_id":  cat_id,
                        "name_he":      name_he,
                        "needs_review": needs_rev,
                    }

    reqs           = program_requirements.get("requirements", {}) if isinstance(program_requirements.get("requirements"), dict) else {}
    mandatory      = reqs.get("mandatory_courses", {})
    mandatory_name = mandatory.get("name_he", "קורסי חובה")
    for cid in mandatory.get("course_ids", []):
        norm = normalize_course_id(cid)
        if norm not in cat_map:
            cat_map[norm] = {
                "category_id":  "mandatory",
                "name_he":      mandatory_name,
                "needs_review": False,
            }

    return cat_map


def resolve_category_course_ids(cat: dict[str, Any]) -> list[str]:
    """
    Return the full normalised course-ID list for one category entry,
    expanding course_ids_file entries if the file exists.
    """
    ids: list[str] = [normalize_course_id(c) for c in cat.get("course_ids", [])]
    fpath_str = cat.get("course_ids_file")
    if fpath_str:
        fpath = Path(fpath_str)
        if fpath.exists():
            ids.extend(normalize_course_id(c) for c in load_course_ids(fpath))
    return ids


def category_substitution_rules(
    program_requirements: dict[str, Any],
) -> list[dict[str, str]]:
    """One-way category substitutions recorded as spec data (CS core -> elective).

    A ``prerequisite_substitute`` rule whose params name distinct
    ``from_category``/``to_category`` with ``one_way`` true and
    ``reverse_allowed`` false: surplus courses of the from-category, beyond
    its own minimums, count toward the to-category minimums. The reverse
    never counts. Programs without such a rule (ME/EE live) get an empty
    list and validate exactly as before.
    """
    rules = program_requirements.get("course_rules")
    if not isinstance(rules, list):
        return []
    substitutions = []
    for rule in rules:
        if not isinstance(rule, dict) or rule.get("kind") != "prerequisite_substitute":
            continue
        params = rule.get("params") if isinstance(rule.get("params"), dict) else {}
        from_category = params.get("from_category")
        to_category = params.get("to_category")
        if (isinstance(from_category, str) and isinstance(to_category, str)
                and from_category and to_category and from_category != to_category
                and params.get("one_way") is True
                and params.get("reverse_allowed") is False):
            substitutions.append({
                "rule_id": str(rule.get("rule_id", "")),
                "from_category": from_category,
                "to_category": to_category,
            })
    return substitutions


def get_program_categories_for_frontend(
    program_requirements: dict[str, Any],
) -> dict[str, Any]:
    """
    Return a serialisable dict embedded in board metadata for the frontend.

    Includes total_required_hours, program name, core_courses_total_min (if
    present), other_category_label (for uncategorised courses), and each
    category with its resolved course_ids list.
    """
    reqs = program_requirements.get("requirements", {}) if isinstance(program_requirements.get("requirements"), dict) else {}
    cats = _get_unified_categories(program_requirements)
    # Inputs validate_program_plan reads from the program file but the frontend block used to omit; the
    # TypeScript port (shared/planner/requirements.ts) needs them to recompute requirements for any plan.
    core_cat_ids = {c.get("category_id") for c in reqs.get("core_categories", [])}
    mandatory = reqs.get("mandatory_courses", {})

    result: dict[str, Any] = {
        "total_required_hours":  program_requirements.get("total_required_hours"),
        "program_name_he":       program_requirements.get("program_name_he"),
        "core_courses_total_min": reqs.get("core_courses_total_min"),
        "mandatory_course_ids":  [normalize_course_id(c) for c in mandatory.get("course_ids", [])],
        "other_category_label":  program_requirements.get("ui", {}).get(
            "other_category_label", "לא משויך לתוכנית הנבחרת"
        ),
        "categories": [
            {
                **({"group": cat["group"]} if cat.get("group") is not None else {}),
                "category_id":  cat.get("category_id", ""),
                "name_he":      cat.get("name_he", ""),
                "min_courses":  cat.get("min_courses", 0),
                # Only when the program states a credit minimum (CS): ME/EE blocks stay byte-identical.
                **({"min_credits": cat["min_credits"]}
                   if isinstance(cat.get("min_credits"), (int, float)) and cat["min_credits"] > 0 else {}),
                # Caps likewise only when stated (0 is a stated cap: none allowed).
                **({"max_courses": cat["max_courses"]}
                   if isinstance(cat.get("max_courses"), int) and not isinstance(cat["max_courses"], bool)
                   and cat["max_courses"] >= 0 else {}),
                **({"max_credits": cat["max_credits"]}
                   if isinstance(cat.get("max_credits"), (int, float)) and not isinstance(cat["max_credits"], bool)
                   and cat["max_credits"] >= 0 else {}),
                "needs_review": bool(cat.get("needs_review", False)),
                "is_core":      cat.get("category_id") in core_cat_ids,
                "course_ids":   resolve_category_course_ids(cat),
            }
            for cat in cats
        ],
    }
    if reqs.get("group_minimums"):
        result["group_minimums"] = dict(reqs["group_minimums"])
    # Only when the program records a one-way category substitution (CS):
    # ME/EE blocks stay byte-identical.
    substitutions = category_substitution_rules(program_requirements)
    if substitutions:
        result["category_substitutions"] = substitutions
    return result


def validate_program_plan(
    board: dict[str, Any],
    program_requirements: dict[str, Any],
    completed_course_ids: list[str],
) -> dict[str, Any]:
    """
    Validate a board against program requirements.

    Parameters
    ----------
    board                : semester board dict (from build_semester_board)
    program_requirements : full program dict loaded from program JSON
    completed_course_ids : courses already completed before the planning period

    Returns
    -------
    dict with keys:
        valid                       : bool
        total_required_hours        : int | None
        planned_hours               : float
        unknown_hours_courses       : int
        remaining_hours             : float | None
        core_courses_total_min      : int | None
        core_courses_selected       : int | None
        core_courses_satisfied      : bool | None
        category_results            : list — one dict per elective category
        missing_mandatory_courses   : list[str]
        missing_required_categories : list[str]
        warnings                    : list[str]
        explanation                 : str (Hebrew)

    Each category_result contains:
        category_id, name_he, min_courses, needs_review,
        selected_courses, selected_count, satisfied, missing_count
    """
    reqs        = program_requirements.get("requirements", {}) if isinstance(program_requirements.get("requirements"), dict) else {}
    total_hours = program_requirements.get("total_required_hours")

    # ── Collect planned courses from board ──────────────────────────────────
    planned_ids: set[str] = set()
    planned_hours         = 0.0
    unknown_hours_ct      = 0
    placements_by_id: dict[str, list[str]] = {}
    annual_spans_by_id: dict[str, list[str] | None] = {}

    for sem in board.get("semesters", []):
        for course in sem.get("courses", []):
            cid = course.get("course_id")
            if not cid:
                continue
            norm = normalize_course_id(cid)
            placements_by_id.setdefault(norm, []).append(sem.get("semester_id", ""))
            # Annual (year-long) courses legitimately occupy both halves of
            # one year: degree hours count once, with no duplicate warning.
            if course.get("is_annual") is True or course.get("placement_policy") == "annual":
                spans = course.get("spans_semesters")
                spans = [x for x in spans if isinstance(x, str)] if isinstance(spans, list) else None
                if norm not in annual_spans_by_id or spans:
                    annual_spans_by_id[norm] = spans
            # The same course placed twice counts once toward the hours quota.
            if norm in planned_ids:
                continue
            planned_ids.add(norm)
            hrs = course.get("weekly_hours")
            if hrs is not None:
                planned_hours += hrs
            else:
                unknown_hours_ct += 1

    duplicate_warnings: list[str] = []
    for norm, placements in placements_by_id.items():
        if len(placements) < 2:
            continue
        semester_ids = list(dict.fromkeys(placements))
        spans = annual_spans_by_id.get(norm)
        if norm in annual_spans_by_id and spans:
            is_annual_pair = (
                all(sid in spans for sid in semester_ids)
                and len(placements) == len(semester_ids)
            )
        elif norm in annual_spans_by_id:
            first_half = next((sid for sid in semester_ids if sid.endswith("_semester_a")), "")
            is_annual_pair = (
                len(semester_ids) == 2 and len(placements) == 2
                and first_half.startswith("year_")
                and first_half.removesuffix("_semester_a").removeprefix("year_").isdigit()
                and first_half.replace("_semester_a", "_semester_b") in semester_ids
            )
        else:
            is_annual_pair = False
        if is_annual_pair:
            continue
        duplicate_warnings.append(
            f"שיבוץ כפול: הקורס {norm} מופיע {len(placements)} פעמים על הלוח "
            f"({', '.join(semester_ids)}); הוא נספר פעם אחת בלבד במכסת השעות"
        )

    completed_set  = {normalize_course_id(c) for c in completed_course_ids}
    all_course_ids = completed_set | planned_ids

    # Credit weight per course for category min_credits: placed courses first,
    # then the board's repository universe (completed courses live there, not on the board).
    hours_by_id: dict[str, float] = {}
    for course in board.get("metadata", {}).get("program_repository_courses", []):
        if course.get("course_id") and isinstance(course.get("weekly_hours"), (int, float)):
            hours_by_id[normalize_course_id(course["course_id"])] = float(course["weekly_hours"])
    for sem in board.get("semesters", []):
        for course in sem.get("courses", []):
            if course.get("course_id") and isinstance(course.get("weekly_hours"), (int, float)):
                hours_by_id[normalize_course_id(course["course_id"])] = float(course["weekly_hours"])

    # ── Mandatory courses ───────────────────────────────────────────────────
    mandatory     = reqs.get("mandatory_courses", {})
    mandatory_ids = [normalize_course_id(c) for c in mandatory.get("course_ids", [])]
    missing_mandatory = [cid for cid in mandatory_ids if cid not in all_course_ids]

    # ── Elective categories ─────────────────────────────────────────────────
    all_cats = _get_unified_categories(program_requirements)
    category_results: list[dict[str, Any]] = []
    missing_required_categories: list[str] = []

    # IDs belonging to core categories (fluids/solids/systems) for total count
    core_cat_ids = {
        cat.get("category_id")
        for cat in reqs.get("core_categories", [])
    }

    core_selected = 0
    core_total_min = reqs.get("core_courses_total_min")
    raw_by_category: dict[str, dict[str, Any]] = {}

    for cat in all_cats:
        cat_id    = cat.get("category_id", "")
        min_c     = cat.get("min_courses", 0)
        # A stated credit minimum (min_credits > 0, e.g. CS core 12 ש"ס) is enforced
        # alongside the course count; absent/null/0 means no credit minimum, so
        # programs that never stated one (ME/EE live) validate exactly as before.
        raw_min_credits = cat.get("min_credits")
        min_credits = float(raw_min_credits) if isinstance(raw_min_credits, (int, float)) and raw_min_credits > 0 else None
        # A stated cap (max_courses/max_credits >= 0, 0 = none allowed) is enforced
        # alongside the minimums; absent/null means no cap, so programs that never
        # stated one (all shipped specs today) validate exactly as before.
        raw_max_courses = cat.get("max_courses")
        max_courses = (raw_max_courses if isinstance(raw_max_courses, int)
                       and not isinstance(raw_max_courses, bool) and raw_max_courses >= 0 else None)
        raw_max_credits = cat.get("max_credits")
        max_credits = (float(raw_max_credits) if isinstance(raw_max_credits, (int, float))
                       and not isinstance(raw_max_credits, bool) and raw_max_credits >= 0 else None)
        needs_rev = bool(cat.get("needs_review", False))
        pool      = set(resolve_category_course_ids(cat))

        selected = [cid for cid in all_course_ids if cid in pool]
        count    = len(selected)
        selected_credits = round(sum(hours_by_id.get(cid, 0.0) for cid in selected), 1)
        satisfied = (count >= min_c
                     and (min_credits is None or selected_credits >= min_credits)
                     and (max_courses is None or count <= max_courses)
                     and (max_credits is None or selected_credits <= max_credits))

        if cat_id in core_cat_ids:
            core_selected += count

        if ((min_c > 0 or min_credits is not None
                or max_courses is not None or max_credits is not None)
                and not needs_rev and not satisfied):
            missing_required_categories.append(cat_id)

        category_results.append({
            "category_id":     cat_id,
            "name_he":         cat.get("name_he", cat_id),
            "min_courses":     min_c,
            **({"min_credits": min_credits,
                "selected_credits": selected_credits,
                "missing_credits": round(max(0.0, min_credits - selected_credits), 1)}
               if min_credits is not None else {}),
            **({"max_courses": max_courses,
                "excess_count": max(0, count - max_courses)}
               if max_courses is not None else {}),
            **({"max_credits": max_credits,
                "selected_credits": selected_credits,
                "excess_credits": round(max(0.0, selected_credits - max_credits), 1)}
               if max_credits is not None else {}),
            "needs_review":    needs_rev,
            "is_core":         cat_id in core_cat_ids,
            "selected_courses": selected,
            "selected_count":  count,
            "satisfied":       satisfied,
            "missing_count":   max(0, min_c - count),
        })
        raw_by_category[cat_id] = {
            "selected": selected, "count": count, "credits": selected_credits,
            "min_courses": min_c, "min_credits": min_credits,
            "max_courses": max_courses, "max_credits": max_credits,
            "needs_review": needs_rev, "satisfied": satisfied,
        }

    # One-way category substitution (spec data, e.g. CS: a core course may
    # always be taken instead of a CS elective, never the reverse). Surplus
    # from-category courses beyond that category's own minimums count toward
    # the to-category minimums; the allocation that best satisfies the
    # to-category wins, so a 3 ש"ס core course is never retained where a
    # 4 ש"ס one is needed to reach the core credit minimum. Applied only
    # when the to-category is not already satisfied on its own courses.
    for substitution in category_substitution_rules(program_requirements):
        source = raw_by_category.get(substitution["from_category"])
        target = raw_by_category.get(substitution["to_category"])
        if not source or not target or target["satisfied"] or not source["satisfied"]:
            continue
        result = next((r for r in category_results
                       if r["category_id"] == substitution["to_category"]), None)
        if result is None:
            continue
        named = sorted(source["selected"])
        best: tuple[tuple, list[str]] | None = None
        # Exact subset search over the selected from-courses (CS core pool
        # is 13); beyond that, retain the heaviest courses greedily.
        if len(named) <= 22:
            retained_options = (
                [named[i] for i in range(len(named)) if mask & (1 << i)]
                for mask in range(1 << len(named))
            )
        else:
            greedy: list[str] = []
            for cid in sorted(named, key=lambda c: -hours_by_id.get(c, 0.0)):
                greedy.append(cid)
                if (len(greedy) >= source["min_courses"]
                        and (source["min_credits"] is None
                             or sum(hours_by_id.get(c, 0.0) for c in greedy)
                             >= source["min_credits"])):
                    break
            retained_options = iter([greedy])
        for retained in retained_options:
            retained_credits = sum(hours_by_id.get(c, 0.0) for c in retained)
            if len(retained) < source["min_courses"]:
                continue
            if (source["min_credits"] is not None
                    and retained_credits < source["min_credits"]):
                continue
            surplus = [c for c in named if c not in retained]
            if not surplus:
                continue
            effective_count = target["count"] + len(surplus)
            effective_credits = round(
                target["credits"] + sum(hours_by_id.get(c, 0.0) for c in surplus), 1)
            satisfied = (
                effective_count >= target["min_courses"]
                and (target["min_credits"] is None
                     or effective_credits >= target["min_credits"])
                and (target["max_courses"] is None
                     or effective_count <= target["max_courses"])
                and (target["max_credits"] is None
                     or effective_credits <= target["max_credits"]))
            progress = min(
                effective_count / max(target["min_courses"], 1),
                effective_credits / target["min_credits"]
                if target["min_credits"] else 1.0,
                1.0,
            )
            score = (satisfied, progress, effective_credits, effective_count)
            if best is None or score > best[0]:
                best = (score, surplus)
        if best is None:
            continue
        surplus = best[1]
        effective_count = target["count"] + len(surplus)
        effective_credits = round(
            target["credits"] + sum(hours_by_id.get(c, 0.0) for c in surplus), 1)
        satisfied = (
            effective_count >= target["min_courses"]
            and (target["min_credits"] is None
                 or effective_credits >= target["min_credits"])
            and (target["max_courses"] is None
                 or effective_count <= target["max_courses"])
            and (target["max_credits"] is None
                 or effective_credits <= target["max_credits"]))
        result["selected_count"] = effective_count
        result["missing_count"] = max(0, target["min_courses"] - effective_count)
        if target["min_credits"] is not None or target["max_credits"] is not None:
            result["selected_credits"] = effective_credits
        if target["min_credits"] is not None:
            result["missing_credits"] = round(
                max(0.0, target["min_credits"] - effective_credits), 1)
        if target["max_courses"] is not None:
            result["excess_count"] = max(0, effective_count - target["max_courses"])
        if target["max_credits"] is not None:
            result["excess_credits"] = round(
                max(0.0, effective_credits - target["max_credits"]), 1)
        result["substituted_courses"] = surplus
        result["substituted_count"] = len(surplus)
        result["satisfied"] = satisfied
        if satisfied and substitution["to_category"] in missing_required_categories:
            missing_required_categories.remove(substitution["to_category"])

    # Core-total validation (≥ core_courses_total_min across fluids+solids+systems)
    core_satisfied: bool | None = None
    if core_total_min is not None:
        core_satisfied = core_selected >= core_total_min
        if not core_satisfied:
            missing_required_categories.append("core_total")

    # Generic groups count the union of named course identities, never category sums.
    group_results = []
    for group, minimum in reqs.get("group_minimums", {}).items():
        pool = {cid for cat in all_cats if cat.get("group") == group
                for cid in resolve_category_course_ids(cat)}
        selected = sorted(all_course_ids & pool)
        satisfied = len(selected) >= minimum
        group_results.append({"group": group, "min_courses": minimum,
                              "selected_courses": selected, "selected_count": len(selected),
                              "satisfied": satisfied, "missing_count": max(0, minimum - len(selected))})
        if not satisfied:
            missing_required_categories.append(f"group:{group}")

    # ── Warnings ────────────────────────────────────────────────────────────
    warnings: list[str] = list(duplicate_warnings)
    if unknown_hours_ct > 0:
        warnings.append(
            f"חלק מהשעות אינן ידועות ולכן חישוב המכסה חלקי "
            f"({unknown_hours_ct} קורסים ללא שעות)"
        )
    if missing_mandatory:
        warnings.append(f"קורסי חובה חסרים: {', '.join(missing_mandatory)}")
    for cat_id in missing_required_categories:
        if cat_id == "core_total":
            warnings.append(
                f"נדרשים לפחות {core_total_min} קורסי ליבה; נבחרו {core_selected}"
            )
        elif cat_id.startswith("group:"):
            group = next(g for g in group_results if f"group:{g['group']}" == cat_id)
            warnings.append(f"קבוצת {group['group']}: {group['selected_count']}/{group['min_courses']}")
        else:
            cat  = next((c for c in all_cats if c.get("category_id") == cat_id), None)
            name = cat.get("name_he", cat_id) if cat else cat_id
            result = next((r for r in category_results if r["category_id"] == cat_id), None)
            if result and result.get("excess_count"):
                warnings.append(
                    f"קטגוריה חרגה מהמקסימום: {name} "
                    f"({result['selected_count']}/{result['max_courses']} קורסים)"
                )
            elif result and result.get("excess_credits"):
                warnings.append(
                    f"קטגוריה חרגה מהמקסימום: {name} "
                    f"({result['selected_credits']:g}/{result['max_credits']:g} ש\"ס)"
                )
            elif result and result.get("missing_credits"):
                warnings.append(
                    f"קטגוריה לא הושלמה: {name} "
                    f"({result['selected_credits']:g}/{result['min_credits']:g} ש\"ס)"
                )
            else:
                warnings.append(f"קטגוריה לא הושלמה: {name}")

    remaining = (
        round(max(0.0, total_hours - planned_hours), 1) if total_hours is not None else None
    )
    valid = not missing_mandatory and not missing_required_categories

    if valid:
        explanation = "כל דרישות הקטגוריות מסופקות."
    else:
        parts = []
        if missing_mandatory:
            parts.append(f"{len(missing_mandatory)} קורסי חובה חסרים")
        real_missing = [c for c in missing_required_categories if c != "core_total"]
        if real_missing:
            parts.append(f"{len(real_missing)} קטגוריות לא הושלמו")
        if core_satisfied is False:
            parts.append(f"קורסי ליבה: {core_selected}/{core_total_min}")
        explanation = "דרישות לא מסופקות: " + "; ".join(parts)

    return {
        **({"group_results": group_results} if group_results else {}),
        "valid":                       valid,
        "total_required_hours":        total_hours,
        "planned_hours":               round(planned_hours, 1),
        "unknown_hours_courses":       unknown_hours_ct,
        "remaining_hours":             remaining,
        "core_courses_total_min":      core_total_min,
        "core_courses_selected":       core_selected if core_total_min is not None else None,
        "core_courses_satisfied":      core_satisfied,
        "category_results":            category_results,
        "missing_mandatory_courses":   missing_mandatory,
        "missing_required_categories": missing_required_categories,
        "warnings":                    warnings,
        "explanation":                 explanation,
    }
