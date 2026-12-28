#!/usr/bin/env python3
"""
Build the Years 1–2 ("early") semester board for a program from TAU's official
program structure, next to the published Years 3–4 board.

Everything comes from data — no course ids, names or hours live in this file:
  * mandatory courses per semester  <- tochniot ydtochnit (the program page):
        a section titled for ONE year ("שנה א") is that year's mandatory list,
        its "סמסטר א/ב" sub-sections give the semester; courses listed under
        both halves of a year may be placed in either.
  * which requirement categories belong in the window, and their course pool
    (with offerings, syllabi, grades)  <- the published board's metadata: a
    category is kept unless the official program places one of its courses
    ONLY in years outside the window (e.g. core courses, "שנים ג'+ד'").

Output: data/boards/<base>_years_<a>_<b>_<year>.json — the id convention
web/lib/planner/semester-window.ts#windowBoardId resolves — and the Years 1–2
course index data/config/early_year_courses.json (see write_early_year_index).

Usage:
    python scripts/build_early_years_board.py                       # mechanical_engineering_2027, years 1–2
    python scripts/build_early_years_board.py --program X_2027 --start-year 1 --shana 2026 --tcid 8715
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.analysis.board_audit import compute_board_hash  # noqa: E402
from app.analysis.program_requirements import validate_program_plan  # noqa: E402
from app.analysis.semester_board import build_semester_board  # noqa: E402
from app.scraping.tau_program_scraper import fetch_program_data  # noqa: E402
from app.degrees.registry import get_program  # noqa: E402
from app.degrees.offering_windows import apply_offering_windows  # noqa: E402

BOARDS_DIR = ROOT / "data" / "boards"
EARLY_YEAR_INDEX = ROOT / "data" / "config" / "early_year_courses.json"
PREVIEW_EARLY_YEAR_INDEX = ROOT / "data" / "config" / "preview_early_year_courses.json"
HEBREW_NUMERALS = "אבגדהוזחט"  # א=1, ב=2, …
_YEARS_TITLE = re.compile(r"שנ(?:ה|ים)\s+([א-ט'׳\s+\-]+)")
_SEMESTER_TITLE = re.compile(r"סמסטר\s+([אב])")


def title_years(title: str) -> list[int]:
    """'שנה א' → [1]; "שנים ג'+ד' …" → [3, 4]; anything else → []."""
    m = _YEARS_TITLE.search(title or "")
    if not m:
        return []
    return [HEBREW_NUMERALS.index(ch) + 1 for ch in m.group(1) if ch in HEBREW_NUMERALS]


def title_half(title: str) -> str | None:
    m = _SEMESTER_TITLE.search(title or "")
    return {"א": "a", "ב": "b"}[m.group(1)] if m else None


def is_listed(kurs: dict) -> bool:
    return (kurs.get("mevutal") or "0") != "1" and (kurs.get("hidekurs") or "0") != "1"


def as_number(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def program_page_cache(tcid: str, shana: int) -> Path:
    return ROOT / "data" / "raw_html" / f"tau_program_{tcid}_{shana}.json"


def read_official(tcid: str, shana: int, offline: bool = False) -> list[dict]:
    """The official program page (ydtochnit). ``offline``: the cache only, never the network."""
    cache = program_page_cache(tcid, shana)
    if offline and not cache.exists():
        raise FileNotFoundError(f"offline build: no cached program page {cache} (run once without --offline)")
    body = fetch_program_data(tcid, str(shana), cache_path=cache)
    return body[0].get("rama") or [] if body else []


def official_years_by_course(sections: list[dict]) -> dict[str, set[int]]:
    """course id → every program year the official page lists it under."""
    years: dict[str, set[int]] = {}
    for section in sections:
        section_years = title_years(section.get("teurrama", ""))
        for sub in [section, *(section.get("rama") or [])]:
            for kurs in sub.get("kurs") or []:
                if is_listed(kurs) and section_years:
                    years.setdefault(kurs["kursshow"], set()).update(section_years)
    return years


def mandatory_specs(sections: list[dict], window_years: list[int]) -> list[dict]:
    """Mandatory courses of the window's single-year sections, with their allowed semesters."""
    by_id: dict[str, dict] = {}
    for section in sections:
        years = title_years(section.get("teurrama", ""))
        if len(years) != 1 or years[0] not in window_years:
            continue
        year = years[0]
        for sub in section.get("rama") or []:
            half = title_half(sub.get("teurrama", ""))
            halves = [half] if half else ["a", "b"]
            for kurs in sub.get("kurs") or []:
                if not is_listed(kurs):
                    continue
                spec = by_id.setdefault(kurs["kursshow"], {
                    "course_id": kurs["kursshow"],
                    "name_he": " ".join((kurs.get("teurkurs") or "").split()),
                    "weekly_hours": as_number(kurs.get("shaotuni")),
                    "credits": as_number(kurs.get("mishkal")),
                    "allowed_semesters": [],
                    "source_note": "tau_program_official",
                })
                for h in halves:
                    sem = f"year_{year}_semester_{h}"
                    if sem not in spec["allowed_semesters"]:
                        spec["allowed_semesters"].append(sem)
    for spec in by_id.values():
        spec["recommended_semester"] = spec["allowed_semesters"][0]
    return list(by_id.values())


def window_categories(late_block: dict, official_years: dict[str, set[int]], window_years: list[int]) -> list[dict]:
    """
    Keep a category unless the official program confines one of its courses to other years.
    Kept categories are OPTIONAL here (min 0): their degree minimum is tracked by the program's
    own board, and TAU's Years 1–2 semesters are already near the load cap, so the window lets
    the student (or the co-pilot) choose where they fit instead of forcing the whole minimum.
    """
    kept = []
    for cat in late_block.get("categories", []):
        outside = any(
            official_years.get(cid) and not official_years[cid] & set(window_years)
            for cid in cat.get("course_ids", [])
        )
        if not outside:
            kept.append({**cat, "min_courses": 0})
    return kept


def window_rules(late_rules: list[dict], window_years: list[int],
                 placeable_course_ids: set[str]) -> list[dict]:
    """
    The spec rules a window board carries, verbatim from the main board.

    Placement-local kinds (mutually_exclusive, year_restriction,
    offering_window) always ride: they judge placements inside this window
    and pass when their courses are unselected. A cohort_restriction rides
    only when its course is placeable in this window and its explicit
    semester/year window (if any) intersects the window — EE's 0512-4013
    eligibility (year 1B/2A) belongs here, while a semester-5 cohort rule
    stays on the main board where semester 5 exists. Degree-wide kinds
    (distinct_categories minima, language_requirement, load_limit,
    study_duration, prerequisite_policy) never ride: they would imply
    degree completion by year 2 or duplicate an unresolved needs_review
    in both windows; the main board carries them.
    """
    window_ordinals = {2 * year - 1 for year in window_years} | {2 * year for year in window_years}
    kept = []
    for rule in late_rules:
        kind = rule.get("kind")
        if kind in ("mutually_exclusive", "year_restriction", "offering_window"):
            kept.append(rule)
        elif kind == "same_semester":
            group = set(rule.get("course_ids") or [])
            permitted = set((rule.get("params") or {}).get("semesters") or [])
            if len(group) >= 2 and group <= placeable_course_ids and permitted & window_ordinals:
                kept.append(rule)
        elif kind == "cohort_restriction":
            params = rule.get("params") or {}
            explicit = set(params.get("semesters") or [])
            explicit |= {2 * year - 1 for year in params.get("years") or []}
            explicit |= {2 * year for year in params.get("years") or []}
            if (set(rule.get("course_ids") or []) & placeable_course_ids
                    and (not explicit or explicit & window_ordinals)):
                kept.append(rule)
    return kept


def remap_repository_course(course: dict, semester_ids: list[str]) -> dict:
    """The same catalog record, allowed in the window's semesters matching its offering (A/B)."""
    offered = {s.lower() for s in course.get("offered_semesters") or []}
    allowed = [s for s in semester_ids if s[-1] in offered] or list(semester_ids)
    return {**course, "effective_allowed_semesters": allowed}


def early_board_path(program_id: str, start_year: int = 1, boards_dir: Path = BOARDS_DIR) -> Path:
    base, year = re.fullmatch(r"(.+)_(\d{4})", program_id).groups()
    return boards_dir / f"{base}_years_{start_year}_{start_year + 1}_{year}.json"


def official_years_from_evidence(items: list[dict]) -> dict[str, set[int]]:
    """course id -> program years, from committed evidence course_listings.

    Each listing's section path names its year ("שנה ג' - קורסי חובה" /
    "קורסי מסלול (שנים ג' - ד')"); this is the same official placement
    official_years_by_course reads from the program page, for spec-native
    degrees whose mandatory rows come from the spec and never fetch the page.
    """
    years: dict[str, set[int]] = {}
    for item in items:
        if item.get("kind") != "course_listing" or item.get("cancelled"):
            continue
        found: set[int] = set()
        for title in item.get("path") or []:
            found.update(title_years(title))
        if found and item.get("course_id"):
            years.setdefault(item["course_id"], set()).update(found)
    return years


def review_mixed_year_elective_discovery(
    program_id: str, tcid: str, shana: int, late_block: dict,
    repository: list[dict], evidence: list[dict], window_years: list[int],
) -> list[dict]:
    """Detached draft discovery only. No category or runtime placement is added.

    Split *discovery* at course level where the existing all-or-nothing window
    category filter cannot carry a mixed-year category. A course must be
    source-listed in this and another window, present exactly once in the
    canonical degree pool, and absent from the ordinary window categories.
    Timetable and IMS group facts define catalog possibilities, not student
    eligibility. An atomic degree-wide claim does not exist in the current
    per-window repository; every returned row therefore remains unplaceable.
    """
    prefix = f"tau:{tcid}:{shana}:"
    scoped = [
        item for item in evidence if str(item.get("id", "")).startswith(prefix)
        and not item.get("cancelled")
        and str((item.get("data") or {}).get("hidekurs")) != "1"
    ]
    years = official_years_from_evidence(scoped)
    window = set(window_years)
    categories = late_block.get("categories", [])
    kept = window_categories(late_block, years, window_years)
    kept_ids = {cat["category_id"] for cat in kept}
    kept_courses = {cid for cat in kept for cid in cat.get("course_ids", [])}
    eligible_memberships: dict[str, set[str]] = {}
    for cat in categories:
        if cat["category_id"] in kept_ids:
            continue
        for cid in cat.get("course_ids", []):
            course_years = years.get(cid, set())
            if cid not in kept_courses and course_years & window and course_years - window:
                eligible_memberships.setdefault(cid, set()).add(cat["category_id"])

    rows = []
    for cid, memberships in sorted(eligible_memberships.items()):
        canonical = [c for c in repository if c.get("course_id") == cid]
        if len(canonical) != 1 or canonical[0].get("category_id") not in memberships:
            continue
        listing_ids = sorted(item["id"] for item in scoped
                             if item.get("course_id") == cid and item.get("kind") == "course_listing")
        timetable = next((item for item in scoped
                          if item.get("id") == f"{prefix}timetable:{cid}"), None)
        timetable_semesters = set((timetable or {}).get("data", {}).get("semesters") or [])
        group_prefix = f"tau:ims:{shana}:{cid}:group:"
        groups = []
        for group in evidence:
            data = group.get("data") or {}
            term, number = data.get("semester"), data.get("group")
            if (group.get("id") != f"{group_prefix}{number}:{term}"
                    or group.get("course_id") != cid or data.get("source_year") != shana
                    or data.get("offering_status") != "listed" or term not in timetable_semesters
                    or term not in {"A", "B"}):
                continue
            syll_id = f"tau:ims:{shana}:{cid}:syllabus:{number}:{term}"
            syllabus = next((i for i in evidence if i.get("id") == syll_id
                             and i.get("course_id") == cid
                             and i.get("source_url") == data.get("syllabus_url")
                             and (i.get("data") or {}).get("source_year") == shana
                             and i["data"].get("group") == number
                             and i["data"].get("semester") == term), None)
            syllabus_data = (syllabus or {}).get("data") or {}
            # A missing/unpublished prerequisite list is unknown, never empty.
            prerequisites = (syllabus_data.get("prerequisite_course_ids")
                             if syllabus_data.get("published") is True else None)
            groups.append({
                "semester": term, "group": number, "listing_evidence_id": group["id"],
                "syllabus_evidence_id": syllabus["id"] if syllabus else None,
                "prerequisite_course_ids": prerequisites,
            })
        groups.sort(key=lambda g: (g["semester"], str(g["group"])))
        verified_terms = {g["semester"] for g in groups}
        catalog_slots = [f"year_{year}_semester_{term.lower()}"
                         for year in sorted(years[cid] & window) for term in ("A", "B")
                         if term in verified_terms]
        rows.append({
            "canonical_degree_course": {"program_id": program_id, "course_id": cid},
            "name_he": canonical[0].get("name_he"),
            "source_year": shana, "source_years_of_study": sorted(years[cid]),
            "category_memberships_reference_only": sorted(memberships),
            "listing_evidence_ids": listing_ids,
            "timetable_evidence_id": timetable["id"] if timetable else None,
            "group_prerequisite_evidence": groups,
            "verified_catalog_semester_ids": catalog_slots,
            "placeable_semester_ids": [],
            "counts_in_window": False,
            "placement_status": "needs_review",
            "placement_blockers": ["degree_wide_atomic_claim_missing",
                                   "student_prerequisite_eligibility_unverified",
                                   "degree_level_quota_and_track_assignment_unverified"],
        })
    return rows


def build(program_id: str, start_year: int, tcid: str, shana: int,
          boards_dir: Path = BOARDS_DIR, out_dir: Path | None = None, offline: bool = False,
          offerings: dict | None = None, mandatory: list[dict] | None = None,
          fallback_mandatory: list[dict] | None = None,
          official_years: dict[str, set[int]] | None = None,
          review_evidence: list[dict] | None = None) -> Path:
    """Read ``<boards_dir>/<program_id>.json``; write the window board into ``out_dir``
    (default: ``boards_dir``). ``offline`` never touches the network; ``offerings`` is the
    program's official offerings (``semester_board.official_offerings``; None = none known).
    ``mandatory``: the window's mandatory courses (``mandatory_specs`` rows) supplied by the
    caller (e.g. from a degree spec); the official program page is then not read.
    ``fallback_mandatory``: used instead when the page yields no window mandatory courses (no
    single-year "שנה א" sections) or, offline, was never cached."""
    if review_evidence is not None:
        entry = get_program(program_id)
        if (entry.status != "draft" or entry.source_year != shana or entry.source_ids.get("tcid") != tcid
                or out_dir is None or out_dir.resolve().is_relative_to((ROOT / "data").resolve())):
            raise ValueError("mixed-year elective discovery is draft-only and requires isolated output")
    base, year = re.fullmatch(r"(.+)_(\d{4})", program_id).groups()
    late = json.loads((boards_dir / f"{program_id}.json").read_text(encoding="utf-8"))
    late_meta = late["metadata"]
    late_block = late_meta["program_requirements_categories"]

    window_years = [start_year, start_year + 1]
    if mandatory is None:
        try:
            sections = read_official(tcid, shana, offline)
        except FileNotFoundError:
            if fallback_mandatory is None:
                raise
            sections = []
        specs = mandatory_specs(sections, window_years)
        official_years = official_years_by_course(sections)
        if not specs and fallback_mandatory is not None:
            specs = [dict(s) for s in fallback_mandatory]
    else:
        # Mandatory rows supplied by the caller: category confinement still
        # needs the official years (from evidence), or every late-years
        # category leaks into the early window.
        specs = [dict(s) for s in mandatory]
        official_years = official_years or {}
    if not specs:
        raise SystemExit(f"No official mandatory courses for years {window_years} (tcid={tcid}, shana={shana}).")
    categories = window_categories(late_block, official_years, window_years)
    kept_ids = {c["category_id"] for c in categories}
    repository = [c for c in late_meta.get("program_repository_courses", []) if c.get("category_id") in kept_ids]

    # The window's required hours are its own mandatory load (its categories are optional).
    mandatory_hours = sum(s["weekly_hours"] or 0 for s in specs)

    program = {
        "program_id": base,
        "program_name_he": late_block.get("program_name_he"),
        "total_required_hours": round(mandatory_hours, 1),
        "ui": {"other_category_label": late_block.get("other_category_label")},
        "requirements": {
            "mandatory_courses": {"courses": specs, "course_ids": [s["course_id"] for s in specs]},
            "elective_categories": categories,
            # Core-course minimum applies only when the window keeps core categories.
            "core_categories": [c for c in categories if c.get("is_core")],
            "core_courses_total_min": late_block.get("core_courses_total_min") if any(c.get("is_core") for c in categories) else 0,
        },
    }
    board = build_semester_board(plan={"selected_courses": []}, program=program, start_year=start_year,
                                 offerings=offerings, shana=int(shana))

    # Official program facts win over the local DB for names, hours and credits.
    by_id = {s["course_id"]: s for s in specs}
    for semester in board["semesters"]:
        for course in semester["courses"]:
            spec = by_id.get(course["course_id"])
            if spec:
                course.update({k: spec[k] for k in ("name_he", "weekly_hours", "credits")})
                course["weekly_hours_source"] = f"tau_program_{shana}"
                course["official_data_year"] = shana
        semester["total_weekly_hours"] = round(sum(c.get("weekly_hours") or 0 for c in semester["courses"]), 1)

    board["metadata"]["program_requirements_validation"] = validate_program_plan(board, program, [])

    semester_ids = [s["semester_id"] for s in board["semesters"]]
    board["metadata"]["program_repository_courses"] = [remap_repository_course(c, semester_ids) for c in repository]
    board["metadata"]["window_of_program_id"] = program_id
    if review_evidence is not None:
        board["metadata"]["review_mixed_year_elective_discovery"] = review_mixed_year_elective_discovery(
            program_id, tcid, shana, late_block,
            late_meta.get("program_repository_courses", []), review_evidence, window_years)
    if late_meta.get("degree_rules"):
        placeable = {c["course_id"] for c in repository} | {s["course_id"] for s in specs}
        board["metadata"]["degree_rules"] = window_rules(
            late_meta["degree_rules"], window_years, placeable)
    apply_offering_windows(board)
    board["metadata"]["board_data_version"] = compute_board_hash(board)

    out = early_board_path(program_id, start_year, out_dir or boards_dir)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(board, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


def write_early_year_index(boards_dir: Path = BOARDS_DIR, path: Path = EARLY_YEAR_INDEX,
                           include_drafts: bool = False) -> Path:
    """
    The official Years 1–2 mandatory courses of every program that has an early window
    board, keyed by program id — shared/planner/early_year_courses.ts reads it (client and
    server), so "which courses are Years 1–2" never lives in code.

    Drafts are excluded by default; ``include_drafts`` is only for the separate preview
    index, whose entries the frontend gates with isEditableDegreePreview.
    """
    from app.degrees.registry import load_registry

    drafts = {e.id for e in load_registry() if e.status == "draft"}
    index: dict[str, list[dict]] = {}
    for board_file in sorted(boards_dir.glob("*_years_*_*.json")):
        board = json.loads(board_file.read_text(encoding="utf-8"))
        meta = board.get("metadata") or {}
        if meta.get("start_year") != 1 or not meta.get("window_of_program_id"):
            continue
        if not include_drafts and meta["window_of_program_id"] in drafts:
            continue
        index[meta["window_of_program_id"]] = [
            {
                "courseId": course["course_id"],
                "nameHe": course["name_he"],
                "semesterId": semester["semester_id"],
                "weeklyHours": course.get("weekly_hours") or 0,
            }
            for semester in board["semesters"]
            for course in semester["courses"]
            if course.get("is_mandatory")
        ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


def main() -> int:
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--program", default="mechanical_engineering_2027")
    cli.add_argument("--start-year", type=int, default=1)
    cli.add_argument("--tcid", default=None, help="default: the program's registry sourceIds.tcid")
    cli.add_argument("--shana", type=int, default=None, help="default: the program's registry sourceYear")
    args = cli.parse_args()
    entry = get_program(args.program)
    tcid = args.tcid or entry.source_ids["tcid"]
    shana = args.shana or entry.source_year
    from app.analysis.semester_board import official_offerings
    from app.degrees.facts import load_program_facts

    offerings = official_offerings(load_program_facts(shana, tcid))
    out = build(args.program, args.start_year, tcid, shana, offerings=offerings)
    board = json.loads(out.read_text(encoding="utf-8"))
    print(f"[early-board] wrote {out.relative_to(ROOT)}")
    print(f"[early-board] wrote {write_early_year_index().relative_to(ROOT)}")
    print(f"[early-board] wrote {write_early_year_index(path=PREVIEW_EARLY_YEAR_INDEX, include_drafts=True).relative_to(ROOT)}")
    for sem in board["semesters"]:
        print(f"  {sem['semester_id']:20s} {len(sem['courses'])} courses  {sem['total_weekly_hours']} h")
    meta = board["metadata"]
    print(f"  categories: {[c['category_id'] for c in meta['program_requirements_categories']['categories']]}")
    print(f"  repository: {len(meta['program_repository_courses'])} courses; "
          f"required hours {meta['program_requirements_categories']['total_required_hours']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
