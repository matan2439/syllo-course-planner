#!/usr/bin/env python3
"""
Refresh per-course facts (offered semesters, weekly hours, credits, syllabus
links) from TAU's official sources for the current academic year, audit the
committed boards against them, and optionally apply the corrections.

Sources (TAU year code: 2026 == תשפ"ז / 2026-2027):
  * tochniot GraphQL ydmaarechet (the program's "מערכת שעות" tab)
      -> which semesters each program course has groups in. AUTHORITATIVE for
         offerings; syllabus pages lag a year behind.
  * IMS course search  ims.tau.ac.il/tal/kr/search_l.aspx?course_num=..&year=..
      -> syllabus link, and offerings for courses the program timetable doesn't
         list (שער רוח / general courses)
  * tochniot GraphQL ydtochnit (the program's tcid, shana=year)
      -> weekly hours (shaotuni), credits (mishkal), teaching format

Usage:
    python scripts/refresh_course_data.py                 # fetch + audit (read-only for boards)
    python scripts/refresh_course_data.py --apply         # = degree.py refresh --apply (facts, then build)
    python scripts/refresh_course_data.py --offline       # use cached HTML/JSON only

Outputs:
    data/official/tau_course_facts_{year}.json            # official facts (layout: app/degrees/facts.py)
    data/import_reports/course_data_review_{year}.{json,md}

Boards are written only by ``degree.py build`` (the curation overlay + byte-stable writer);
``--apply`` refreshes the facts and then runs that build.

A failed fetch never degrades the snapshot: an empty ydtochnit/ydmaarechet response raises, and
an IMS result of status "unknown" (not cached, fetch failed, unparseable) or a missing program
row/timetable never replaces a fact the snapshot already holds.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.parsing.course_search_parser import parse_course_search_result  # noqa: E402
from app.scraping.tau_client import build_course_search_url, fetch_url  # noqa: E402
from app.scraping.tau_program_scraper import fetch_program_data, fetch_schedule_data  # noqa: E402

from app.degrees.facts import PROGRAM_SCOPED, facts_path, load_stored, program_view  # noqa: E402
from app.degrees.registry import ProgramEntry, get_program  # noqa: E402
from app.parsing.tau_enrollment_evidence import source_offering  # noqa: E402

# Nothing here resolves a program at import: every reader takes the program's ProgramEntry
# (or its tcid). The CLI default program lives only in main().
CLI_DEFAULT_PROGRAM = "mechanical_engineering_2027"
SCHEDULE_URL = "https://www.tau.ac.il/study-program?safa=1&shana={year}&tab=schedule&tcid={tcid}"


def program_boards(entry: ProgramEntry, data_dir: Path | None = None) -> list[Path]:
    """The committed boards a program's facts are audited against / patched by --apply."""
    data = data_dir or ROOT / "data"
    return [data / "parsed_json" / entry.board_json_file, data / "boards" / f"{entry.id}.json"]


def spec_course_ids(entry: ProgramEntry) -> list[str]:
    """Every course the program's spec references: mandatory (all years), categories, general pool."""
    from app.degrees.spec import load_spec, spec_path

    path = spec_path(entry)
    if not path.exists():
        return []
    spec = load_spec(path)
    ids = [m.course_id for m in spec.mandatory_courses]
    for cat in spec.categories:
        ids.extend(cat.course_ids)
    ids.extend((spec.general_requirement or {}).get("course_ids", []))
    return list(dict.fromkeys(ids))


SHAAR_RUACH_SOURCE = ROOT / "data" / "general_courses_shaar_ruach.json"
IMS_CACHE = ROOT / "data" / "raw_html" / "course_details"
REPORT_DIR = ROOT / "data" / "import_reports"

NOT_OFFERED_MARKER = "אין נתונים מתאימים"
_SEM_LETTER = {"א": "A", "ב": "B"}
_SEMKVUTZA = {"0": {"A", "B"}, "1": {"A"}, "2": {"B"}}  # last digit of ydmaarechet semkvutza
_SUFFIX = {"A": "_semester_a", "B": "_semester_b"}


def digits(course_id: str) -> str:
    return re.sub(r"\D", "", course_id)


def dashed(raw: str) -> str:
    d = digits(raw)
    return f"{d[:4]}-{d[4:]}" if len(d) == 8 else raw


# ---------------------------------------------------------------------------
# Official source readers
# ---------------------------------------------------------------------------

def semesters_from_groups(group_semesters: list[str | None]) -> list[str]:
    """Map IMS group semester labels ("א'", "ב'", "שנתי") to sorted A/B letters."""
    out: set[str] = set()
    for label in group_semesters:
        label = (label or "").strip()
        if "שנתי" in label:
            out.update({"A", "B"})
            continue
        letter = _SEM_LETTER.get(label[:1])
        if letter:
            out.add(letter)
    return sorted(out)


def read_ims(course_id: str, year: int, offline: bool, live: bool = False) -> dict:
    """Offering facts for one course from the IMS course-search page."""
    d = digits(course_id)
    url = build_course_search_url(d, year)
    cache = IMS_CACHE / f"course_{d}_{year}.html"
    if offline and not cache.exists():
        return {"status": "unknown", "url": url, "reason": "not cached"}
    try:
        was_cached = cache.exists() and not live
        html = fetch_url(url, cache, force_refresh=live)
        if not was_cached:
            time.sleep(0.5)  # be polite to IMS
    except RuntimeError as exc:
        return {"status": "unknown", "url": url, "reason": f"fetch failed: {exc}"}

    if NOT_OFFERED_MARKER in html:
        return {"status": "not_offered", "url": url, "offered_semesters": []}
    parsed = parse_course_search_result(html, year)
    if parsed is None:
        return {"status": "unknown", "url": url, "reason": "unparseable page"}
    semesters = semesters_from_groups([g.semester for g in parsed.groups])
    syllabus = next((g.syllabus_url for g in parsed.groups if g.syllabus_url), None)
    return {
        "status": "offered" if semesters else "unknown",
        "url": url,
        "offered_semesters": semesters,
        "syllabus_url": syllabus,
        "name_he": parsed.name_hebrew,
    }


def read_program(year: int, offline: bool, live: bool, tcid: str) -> dict[str, dict]:
    """course_id -> {weekly_hours, credits, teaching_format} from ydtochnit."""
    cache = ROOT / "data" / "raw_html" / f"tau_program_{tcid}_{year}.json"
    if offline and not cache.exists():
        return {}
    body = fetch_program_data(tcid, str(year), cache_path=cache, force_refresh=live)
    if isinstance(body, str):
        body = json.loads(body)

    out: dict[str, dict] = {}

    def walk(node: dict) -> None:
        for k in node.get("kurs") or []:
            if (k.get("mevutal") or "0") == "1":
                continue
            fmt = [
                {"type": k[f"ofenhoraa{i}"].strip(), "hours": _num(k.get(f"shaot{i}"))}
                for i in (1, 2, 3)
                if (k.get(f"ofenhoraa{i}") or "").strip()
            ]
            out.setdefault(dashed(k.get("kursshow") or k.get("kursid") or ""), {
                "weekly_hours": _num(k.get("shaotuni")),
                "credits": _num(k.get("mishkal")),
                "teaching_format": fmt,
            })
        for child in node.get("rama") or []:
            walk(child)

    for prog in body or []:
        walk(prog)
    if not out:
        raise RuntimeError(f"ydtochnit returned no courses for tcid={tcid} shana={year} "
                           f"(fetch failed or empty): refusing to write degraded facts")
    return out


def timetable_semesters(kurs: dict) -> list[str]:
    """A/B letters a ydmaarechet course has groups in (semkvutza <year>0=annual, 1=A, 2=B)."""
    out: set[str] = set()
    for g in kurs.get("kvutza") or []:
        out |= _SEMKVUTZA.get((g.get("semkvutza") or "")[-1:], set())
    return sorted(out)


class TimetableProjection(dict):
    """Legacy course -> A/B mapping with additive evidence from the same response."""

    def __init__(self, offered, evidence):
        super().__init__(offered)
        self.enrollment_evidence = evidence


def read_timetable(year: int, offline: bool, live: bool, tcid: str) -> dict[str, list[str]]:
    """course_id -> offered semesters from the program's official timetable."""
    cache = ROOT / "data" / "raw_html" / f"tau_schedule_{tcid}_{year}.json"
    if offline and not cache.exists():
        return {}
    body = fetch_schedule_data(tcid, str(year), cache_path=cache, force_refresh=live)
    if isinstance(body, str):
        body = json.loads(body)

    out: dict[str, list[str]] = {}
    rows: dict[str, list[dict]] = {}

    def walk(node: dict) -> None:
        for k in node.get("kurs") or []:
            raw_id = k.get("kursshow") or k.get("kursid") or ""
            if isinstance(raw_id, str) and re.fullmatch(r"\d{4}-?\d{4}", raw_id):
                rows.setdefault(dashed(raw_id), []).append(k)
            sems = timetable_semesters(k)
            if sems:
                cid = dashed(k.get("kursshow") or k.get("kursid") or "")
                out[cid] = sorted(set(out.get(cid, [])) | set(sems))
        for child in node.get("rama") or []:
            walk(child)

    for prog in body or []:
        walk(prog)
    if not out:
        raise RuntimeError(f"ydmaarechet returned no timetable for tcid={tcid} shana={year} "
                           f"(fetch failed or empty): refusing to write degraded facts")
    # A hash of the decoded response, not a fresh-fetch timestamp (it may be cached).
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False,
                                       separators=(",", ":")).encode("utf-8")).hexdigest()
    evidence = {cid: {**source_offering(observations, tcid=str(tcid), year=year, course_id=cid),
                      "response_sha256": digest}
                for cid, observations in rows.items()}
    return TimetableProjection(out, evidence)


def resolve_offering(ims: dict, timetable: list[str] | None, year: int, tcid: str) -> dict:
    """The program timetable wins; IMS only covers courses the timetable doesn't list."""
    if timetable:
        return {"status": "offered", "offered_semesters": timetable,
                "url": SCHEDULE_URL.format(year=year, tcid=tcid), "source": "program_timetable"}
    off = {"status": ims["status"], "offered_semesters": ims.get("offered_semesters", []),
           "url": ims["url"], "source": "ims"}
    if "reason" in ims:
        off["reason"] = ims["reason"]
    return off


def _num(v) -> float | int | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return int(f) if f.is_integer() else f


# ---------------------------------------------------------------------------
# Board traversal + comparison
# ---------------------------------------------------------------------------

def board_courses(board: dict):
    """Yield (location, course) for every course record in a board."""
    for sem in board.get("semesters", []):
        for c in sem.get("courses", []):
            yield sem["semester_id"], c
    for c in board.get("metadata", {}).get("program_repository_courses", []):
        yield "pool", c


def official_facts(course_ids: list[str], year: int, offline: bool, live: bool, tcid: str) -> dict[str, dict]:
    program = read_program(year, offline, live, tcid)
    timetable = read_timetable(year, offline, live, tcid)
    print(f"[timetable] {len(timetable)} program courses with groups in {year}")
    # Both sources really read this run: a course missing from them has left the program/timetable.
    sources_read = bool(program) and bool(timetable)
    facts: dict[str, dict] = {}
    for i, cid in enumerate(sorted(course_ids), 1):
        print(f"[{i}/{len(course_ids)}] {cid}", flush=True)
        ims = read_ims(cid, year, offline, live)
        facts[cid] = {"ims": ims, "program": program.get(cid), "timetable": timetable.get(cid),
                      "offering": resolve_offering(ims, timetable.get(cid), year, tcid),
                      SOURCES_READ: sources_read}
        evidence = getattr(timetable, "enrollment_evidence", None)
        if evidence is not None and (cid in evidence or cid not in timetable):
            # A successful source read establishes explicit absence; no-cache or
            # legacy/mock readers provide no evidence and must not erase old facts.
            facts[cid]["enrollment_evidence"] = evidence.get(cid)
    return facts


def expected_fields(course: dict, fact: dict, year: int) -> dict:
    """The official values a board record should hold. Only keys we can vouch for."""
    ims, prog, off = fact["ims"], fact["program"], fact["offering"]
    exp: dict = {}
    if off["status"] == "not_offered":
        exp["offered_in_year"] = False
    elif off["status"] == "offered":
        exp["offered_in_year"] = True
        # Annual courses list groups only in the semester they open; the span is program data.
        if not is_annual(course):
            exp["offered_semesters"] = off["offered_semesters"]
    if ims["status"] == "offered" and ims.get("syllabus_url"):
        exp["syllabus_url"] = ims["syllabus_url"]
    if ims.get("syllabus_assessment_he"):
        # Read from the official IMS syllabus page (never inferred); the
        # syllabus_url above is its source.
        exp["syllabus_assessment_he"] = ims["syllabus_assessment_he"]
    if not course.get("name_he") and ims.get("name_he"):
        exp["name_he"] = ims["name_he"]
    # ponytail: שער רוח weekly_hours is a program rule (2h each), not a timetable fact — never overwritten here.
    if prog and course.get("source") != "shaar_ruach_general_requirement":
        if prog["weekly_hours"] is not None:
            exp["weekly_hours"] = prog["weekly_hours"]
        if prog["credits"] is not None:
            exp["credits"] = prog["credits"]
    return exp


def is_annual(course: dict) -> bool:
    return bool(course.get("is_annual")) or course.get("placement_policy") == "annual"


def effective_semesters(course: dict, offered: list[str], board_semesters: list[str]) -> list[str]:
    """program_allowed ∩ offered, expressed as board semester ids (no program rule = any board semester)."""
    allowed = (course.get("program_allowed_semesters") or course.get("allowed_semesters")
               or board_semesters)
    suffixes = tuple(_SUFFIX[s] for s in offered)
    return [s for s in allowed if s.endswith(suffixes)] if suffixes else []


def compare(board: dict, facts: dict, year: int) -> list[dict]:
    rows: list[dict] = []
    for loc, c in board_courses(board):
        cid = c["course_id"]
        fact = facts.get(cid)
        if not fact:
            continue
        ims, off = fact["ims"], fact["offering"]
        if off["status"] == "unknown":
            rows.append(_row(cid, c, loc, "offering", c.get("offered_semesters"), None,
                             off["url"], f"manual review: {off.get('reason', 'no groups listed')}"))
        if (off["source"] == "program_timetable" and ims["status"] != "unknown"
                and ims.get("offered_semesters", []) != off["offered_semesters"]):
            rows.append(_row(cid, c, loc, "timetable_vs_ims", ims.get("offered_semesters"),
                             off["offered_semesters"], off["url"],
                             "info only: IMS search disagrees with the program timetable (timetable wins)"))
        for field, official in expected_fields(c, fact, year).items():
            current = c.get(field)
            if field == "offered_semesters" and current is not None:
                current = sorted(current)
            if current != official:
                rows.append(_row(cid, c, loc, field, current, official, off["url"]))
        # A course already placed in a semester it isn't offered in this year.
        offered = off["offered_semesters"]
        if loc != "pool" and off["status"] == "offered" and not is_annual(c) and loc[-1].upper() not in offered:
            rows.append(_row(cid, c, loc, "placement", loc, offered, off["url"],
                             "placed in a semester with no groups this year"))
        if loc != "pool" and off["status"] == "not_offered":
            rows.append(_row(cid, c, loc, "placement", loc, None, off["url"], "placed but not offered this year"))
    return rows


def _row(cid, c, loc, field, current, official, url, note=None) -> dict:
    return {"course_id": cid, "name_he": c.get("name_he"), "location": loc, "field": field,
            "current": current, "official": official, "source_url": url, "note": note}


def apply(board: dict, facts: dict, year: int) -> int:
    changed = 0
    board_semesters = [s["semester_id"] for s in board.get("semesters", [])]
    for _, c in board_courses(board):
        fact = facts.get(c["course_id"])
        if not fact:
            continue
        ims, off = fact["ims"], fact["offering"]
        exp = expected_fields(c, fact, year)
        before = json.dumps(c, sort_keys=True, ensure_ascii=False)

        for field, value in exp.items():
            c[field] = value
        if "name_he" in exp:
            c["name_source"] = f"tau_ims_{year}"
        if "weekly_hours" in exp:
            c["weekly_hours_source"] = f"tau_program_{year}"
        if "syllabus_url" in exp:
            if c.get("syllabus_source_url") and c["syllabus_source_url"] != exp["syllabus_url"]:
                c["syllabus_summary_stale"] = True  # summary was built from an older syllabus
            c["syllabus_links"] = [exp["syllabus_url"]]
            if c.get("syllabus_ai_analysis_status") not in ("pending", "done", "failed"):
                c["syllabus_ai_analysis_status"] = "pending"

        if c.get("course_details_url"):
            c["course_details_url"] = ims["url"]
        if off["status"] == "offered":
            first = "1" if "A" in off["offered_semesters"] else "2"
            for key in ("exam_url", "prerequisites_url"):
                if c.get(key):
                    # Preserve the verified annual enrollment-period link for
                    # this exact 2026 TAU CS offering, not its A/B projection.
                    if (year == 2026 and c.get("course_id") == "0368-3569"
                            and off.get("url") == SCHEDULE_URL.format(year=2026, tcid="7583")
                            and key == "prerequisites_url"
                            and c[key] in (
                                "https://ims.tau.ac.il/tal/kr/Drishot_L.aspx?kurs=03683569&kv=03&sem=20261",
                                "https://ims.tau.ac.il/tal/kr/Drishot_L.aspx?kurs=03683569&kv=03&sem=20260",
                            )):
                        c[key] = c[key].replace("sem=20261", "sem=20260")
                    else:
                        c[key] = re.sub(r"sem=\d{5}", f"sem={year}{first}", c[key])
            eff = effective_semesters(c, off["offered_semesters"], board_semesters)
            if c.get("placement_policy") not in ("fixed", "annual") and not is_annual(c):
                c["effective_allowed_semesters"] = eff or None
            c["offering_source_url"] = off["url"]
            c["offering_source_confidence"] = "high"
        elif off["status"] == "not_offered":
            c["offered_semesters"] = []
            if c.get("placement_policy") not in ("fixed", "annual"):
                c["effective_allowed_semesters"] = None
            c["offering_source_url"] = off["url"]
            c["offering_source_confidence"] = "high"
        else:
            c["offering_source_confidence"] = "unverified"
        c["official_data_year"] = year

        if json.dumps(c, sort_keys=True, ensure_ascii=False) != before:
            changed += 1
    return changed


def apply_syllabus_assessment(board: dict, facts: dict) -> int:
    """Carry official-syllabus assessment text from facts onto board records.

    The early-years builder does not run the full facts ``apply`` (its records
    already carry offering/hours from the spec), so assessment — a course fact,
    not a program fact — is patched on its own. A course with no assessment in
    facts is left untouched (missing stays missing, never inferred).
    """
    changed = 0
    for _, c in board_courses(board):
        ims = (facts.get(c["course_id"]) or {}).get("ims") or {}
        assessment = ims.get("syllabus_assessment_he")
        if assessment and c.get("syllabus_assessment_he") != assessment:
            c["syllabus_assessment_he"] = assessment
            if ims.get("syllabus_url"):
                c["syllabus_url"] = ims["syllabus_url"]
                c["syllabus_links"] = [ims["syllabus_url"]]
                c["syllabus_source_url"] = ims["syllabus_url"]
            changed += 1
    return changed


def apply_shaar_ruach_source(facts: dict) -> None:
    """Keep the upstream שער רוח catalog in step so a board rebuild can't reintroduce stale offerings."""
    data = json.loads(SHAAR_RUACH_SOURCE.read_text(encoding="utf-8"))
    for c in data["courses"]:
        off = facts.get(c["course_id"], {}).get("offering", {})
        if off.get("status") == "offered":
            c["offered_semesters"] = off["offered_semesters"]
            c["offered_in_year"] = True
            if "semester" in c:
                c["semester"] = ",".join(off["offered_semesters"])
        elif off.get("status") == "not_offered":
            c["offered_semesters"] = []
            c["offered_in_year"] = False
    SHAAR_RUACH_SOURCE.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[apply] {SHAAR_RUACH_SOURCE.relative_to(ROOT)} updated")


def refresh_syllabi(board: dict, offline: bool = False) -> int:
    """Rebuild summaries whose syllabus URL moved to this year. A course keeps its old
    summary (still flagged stale) when this year's syllabus page has no usable text yet.
    ``offline`` only uses cached syllabus pages (uncached courses are left as they are)."""
    from app.pipeline.fetch_syllabus_summaries import _cache_path, enrich_course

    done = 0
    for _, c in board_courses(board):
        if not (c.get("syllabus_summary_stale") or c.get("syllabus_ai_analysis_status") == "pending"):
            continue
        if offline and not (c.get("syllabus_url") and _cache_path(c["course_id"], c["syllabus_url"]).exists()):
            continue
        trial = dict(c)
        enrich_course(trial)
        if trial.get("syllabus_text_available"):
            c.update(trial)
            c.pop("syllabus_summary_stale", None)
            done += 1
    return done


def write_report(rows: list[dict], year: int, facts: dict) -> None:
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    (REPORT_DIR / f"course_data_review_{year}.json").write_text(
        json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    status = {}
    for f in facts.values():
        key = f"{f['offering']['source']}:{f['offering']['status']}"
        status[key] = status.get(key, 0) + 1
    by_field: dict[str, int] = {}
    for r in rows:
        by_field[r["field"]] = by_field.get(r["field"], 0) + 1
    lines = [
        f"# Course data review — TAU year {year} (תשפ\"ז)",
        "",
        f"Courses checked: {len(facts)} — " + ", ".join(f"{k}: {v}" for k, v in sorted(status.items())),
        "",
        "Mismatches by field: " + (", ".join(f"{k}: {v}" for k, v in sorted(by_field.items())) or "none"),
        "",
        "| course | name | where | field | current | official | note |",
        "|---|---|---|---|---|---|---|",
    ]
    seen = set()
    for r in rows:
        key = (r["course_id"], r["field"], json.dumps(r["current"], ensure_ascii=False))
        if key in seen:  # same course appears in both boards / pool + placement
            continue
        seen.add(key)
        lines.append(f"| [{r['course_id']}]({r['source_url']}) | {r['name_he'] or ''} | {r['location']} | "
                     f"{r['field']} | {_fmt(r['current'])} | {_fmt(r['official'])} | {r['note'] or ''} |")
    (REPORT_DIR / f"course_data_review_{year}.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def _fmt(v) -> str:
    if v is None:
        return "—"
    if isinstance(v, str) and len(v) > 60:
        return "…" + v[-40:]
    return json.dumps(v, ensure_ascii=False) if not isinstance(v, str) else v


SOURCES_READ = "_sources_read"  # transient marker set by official_facts, never stored


def merge_fact(old: dict | None, new: dict, year: int, tcid: str) -> dict:
    """``new`` (a flat fact from this run) over ``old`` (this program's previous flat fact).

    Fail-closed: an "unknown" IMS result (not cached / fetch failed / unparseable) never
    replaces what the snapshot already holds, and neither does a missing program row or
    timetable — unless this run really read both sources (``SOURCES_READ``), in which case
    "missing" means the course left them and the old value is dropped. The offering is then
    re-resolved from the values actually kept.
    """
    authoritative = bool(new.get(SOURCES_READ))
    new = {k: v for k, v in new.items() if k != SOURCES_READ}
    if not old:
        return new
    ims = new["ims"]
    if ims.get("status") == "unknown" and old.get("ims"):
        ims = old["ims"]
    elif (old.get("ims") or {}).get("syllabus_assessment_he") \
            and not ims.get("syllabus_assessment_he") \
            and ims.get("syllabus_url") == old["ims"].get("syllabus_url"):
        # Assessment was read from that same official syllabus page; a fresh
        # IMS search read does not re-read it, so it must not drop it.
        ims = {**ims, "syllabus_assessment_he": old["ims"]["syllabus_assessment_he"]}
    keep = lambda k: new[k] if new[k] is not None or authoritative else old.get(k)  # noqa: E731
    program, timetable = keep("program"), keep("timetable")
    # An older caller or missing cache must not erase evidence. Present but
    # conflicting observations are kept as needs_review rather than claiming
    # the previous snapshot is current. Explicit absence needs a full read.
    if "enrollment_evidence" not in new or (new["enrollment_evidence"] is None and not authoritative):
        if "enrollment_evidence" in old:
            new["enrollment_evidence"] = old["enrollment_evidence"]
        else:
            new.pop("enrollment_evidence", None)
    if ims is new["ims"] and program is new["program"] and timetable is new["timetable"]:
        return new
    offering = resolve_offering(ims, timetable, year, tcid)
    if offering["status"] == "unknown" and old.get("offering"):
        offering = old["offering"]
    return {**new, "ims": ims, "program": program, "timetable": timetable, "offering": offering}


def write_facts(facts: dict, year: int, tcid: str, path: Path | None = None,
                seed: Path | None = None) -> Path:
    """Merge this run's flat facts (one program, ``tcid``) into the per-year snapshot every
    program shares (layout: app/degrees/facts.py). IMS is course-wide; program/timetable/offering
    are stored under ``programs[tcid]``, so another program's view of a shared course is never
    touched, and no course is ever dropped. ``seed``: the snapshot to start from when ``path``
    does not exist yet (a build into another --out-dir starts from the committed one)."""
    path = path or facts_path(year)
    tcid = str(tcid)
    stored = load_stored(path if path.exists() or seed is None else seed)
    view = program_view(stored, tcid)
    for cid, new in facts.items():
        old = view.get(cid)
        if old is None and (stored.get(cid) or {}).get("ims"):
            old = {"ims": stored[cid]["ims"]}  # course known through another program: keep its IMS fact
        fact = merge_fact(old, new, year, tcid)
        entry = stored.setdefault(cid, {"ims": None, "programs": {}})
        entry["ims"] = fact["ims"]
        entry.setdefault("programs", {})[tcid] = {k: fact[k] for k in PROGRAM_SCOPED if k in fact}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(stored, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
    return path


def refresh(entry: ProgramEntry, year: int | None = None, offline: bool = False, live: bool = False,
            boards: list[Path] | None = None, facts_file: Path | None = None,
            update_catalog: bool = False) -> dict:
    """Facts for every course the program's spec or boards reference (merged into
    ``facts_file``, default the committed snapshot) and a review report. Boards are never
    written here: ``degree.py build`` is the only board writer. ``update_catalog`` also keeps
    the upstream שער רוח catalog in step (a build input). Returns a small summary."""
    if live and offline:
        raise ValueError("--live and --offline are mutually exclusive")
    year = year or entry.source_year
    tcid = entry.source_ids["tcid"]
    paths = boards if boards is not None else program_boards(entry)
    loaded = {p: json.loads(p.read_text(encoding="utf-8")) for p in paths if p.exists()}
    board_ids = {c["course_id"] for b in loaded.values() for _, c in board_courses(b)}
    spec_ids = set(spec_course_ids(entry))
    facts = official_facts(sorted(board_ids | spec_ids), year, offline, live, tcid)

    target = write_facts(facts, year, tcid, path=facts_file,
                         seed=facts_path(year) if facts_file is not None else None)
    merged = program_view(load_stored(target), tcid)
    facts = {cid: merged[cid] for cid in facts}

    rows = [r for b in loaded.values() for r in compare(b, facts, year)]
    write_report(rows, year, facts)
    print(f"[review] {len(rows)} mismatch rows -> data/import_reports/course_data_review_{year}.md")
    if update_catalog:
        apply_shaar_ruach_source(facts)
    return {"facts": len(facts), "spec_courses": len(spec_ids), "board_courses": len(board_ids),
            "spec_courses_missing_facts": sorted(spec_ids - set(facts)), "mismatch_rows": len(rows)}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--program", default=CLI_DEFAULT_PROGRAM, help="registry program id")
    ap.add_argument("--year", type=int, default=None, help="TAU year code (default: the program's sourceYear)")
    ap.add_argument("--apply", action="store_true",
                    help="refresh the facts, then rebuild the boards (= degree.py refresh --apply)")
    ap.add_argument("--syllabi", action="store_true",
                    help="accepted for compatibility: the build always rebuilds stale syllabus summaries")
    ap.add_argument("--offline", action="store_true", help="use cached sources only")
    ap.add_argument("--live", action="store_true", help="re-download every source, ignoring the cache")
    args = ap.parse_args()
    if args.live and args.offline:
        ap.error("--live and --offline are mutually exclusive")
    entry = get_program(args.program)
    if args.apply:
        if args.year is not None and args.year != entry.source_year:
            ap.error(f"--apply builds the boards from the program's sourceYear ({entry.source_year}); "
                     f"edit data/config/programs.json to change it")
        import degree  # the single board write path (scripts/degree.py)

        mode = ["--live"] if args.live else ["--offline"] if args.offline else []
        return degree.main(["refresh", "--program", args.program, "--apply", *mode])
    refresh(entry, args.year, args.offline, args.live)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
