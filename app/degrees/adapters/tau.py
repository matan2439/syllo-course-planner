"""TAU evidence adapters: tochniot program tree, official timetable, IMS course pages."""
import ast
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from app.degrees.evidence import EvidenceFetchError, EvidenceItem, strip_html, text_id
from app.degrees.registry import ProgramEntry
from app.scraping.tau_program_scraper import fetch_program_data, fetch_schedule_data

ROOT = Path(__file__).resolve().parents[3]
RAW_DIR = ROOT / "data" / "raw_html"
GRAPHQL_URL = "https://tochniot.tau.ac.il/graphql"
SCHEDULE_URL = "https://www.tau.ac.il/study-program?safa=1&shana={shana}&tab=schedule&tcid={tcid}"

BODY_TEXT_FIELDS = ("teurtochnit", "teurtoar", "teurshaot", "disclaimerletoar")
KURS_DATA_FIELDS = (
    "mishkal", "shaotuni", "drishotkedem", "drishotmakbilot", "shiyuch", "misgeret", "hidekurs",
    "ofenhoraa1", "ofenhoraa2", "ofenhoraa3", "shaot1", "shaot2", "shaot3",
)
# free-text course fields (notes and dated updates); matched by key prefix
KURS_NOTE_PREFIXES = ("hearakurs", "idkunkurs")
NOT_FETCHED_REASONS = ("not cached", "fetch failed")
EPOCH = datetime.min.replace(tzinfo=timezone.utc)


def _refresh():
    scripts = str(ROOT / "scripts")
    if scripts not in sys.path:
        sys.path.insert(0, scripts)
    import refresh_course_data

    return refresh_course_data


def _read_ims(course_id: str, year: int, offline: bool, live: bool) -> dict:
    return _refresh().read_ims(course_id, year, offline, live)


def _ims_cache_path(course_id: str, year: int) -> Path:
    r = _refresh()
    return r.IMS_CACHE / f"course_{r.digits(course_id)}_{year}.html"


def _mtime(path: Path) -> datetime | None:
    try:
        return datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
    except OSError:
        return None


def _provenance(cache: Path, live: bool) -> tuple[bool, datetime]:
    """(from_cache, fetched_at), decided before any fetch runs."""
    mtime = None if live else _mtime(cache)
    return (True, mtime) if mtime else (False, datetime.now(timezone.utc))


def _parse(value):
    """json first, then python-repr (ast.literal_eval); non-strings pass through."""
    if not isinstance(value, str):
        return value
    try:
        return json.loads(value)
    except ValueError:
        pass
    try:
        return ast.literal_eval(value)
    except (ValueError, SyntaxError):
        return None


def _bodies(raw) -> list[dict]:
    """Program bodies from a fetcher result (a body list, or a whole wrapped payload)."""
    raw = _parse(raw)
    if isinstance(raw, dict):
        raw = _parse(raw.get("data", raw))
        raw = raw.get("results", raw) if isinstance(raw, dict) else raw
        raw = _parse(raw.get("body", raw)) if isinstance(raw, dict) else raw
    return [b for b in (raw or []) if isinstance(b, dict)]


def _children(node: dict, key: str) -> list[dict]:
    return [c for c in (_parse(node.get(key)) or []) if isinstance(c, dict)]


NOTE_TEXT_KEYS = {"hearakurs": "teurhearakurs", "idkunkurs": "teuridkun"}
_FLAG_RE = re.compile(r"^[\d\s./:,-]*$")  # purely numeric / date-like values are flags, not text


def _note_entries(field: str, value) -> list[tuple[str, dict]]:
    """(text, entry data) pairs for a course field carrying free text.

    Real payload: lists of dicts (teurhearakurs / teuridkun ...), possibly string-encoded.
    A plain string is accepted for the known note fields.
    """
    if isinstance(value, str) and value.lstrip().startswith("["):
        value = _parse(value)
    elif isinstance(value, str):
        return [(value, {})] if field.startswith(KURS_NOTE_PREFIXES) and strip_html(value) else []
    if not (isinstance(value, list) and value and all(isinstance(e, dict) for e in value)):
        return []
    out = []
    for entry in value:
        key = NOTE_TEXT_KEYS.get(field)
        if key and strip_html(str(entry.get(key) or "")):
            text = entry[key]
        else:  # unknown list field: any non-flag string value counts as text
            parts = [v for v in entry.values() if isinstance(v, str) and strip_html(v) and not _FLAG_RE.match(strip_html(v))]
            text = " ".join(parts)
        if strip_html(text):
            out.append((text, dict(entry)))
    return out


_CORE_OF_TRACK_RE = re.compile(r"קורס ליבה (?:ב)?מסלול\s+(.+)")
_LINE_BREAK_RE = re.compile(r"<br\s*/?>|[\r\n]+", re.IGNORECASE)


def core_of_track(text: str) -> list[str]:
    """Every track a course note calls this course the core of ("קורס ליבה במסלול <X>"), in order.

    Track names are verbatim (typos kept); later matching to spec tracks must be alias/fuzzy.
    A track name runs to the end of its line, so following lines (language, prerequisites) are
    not part of it.
    """
    tracks: list[str] = []
    for line in _LINE_BREAK_RE.split(text or ""):
        m = _CORE_OF_TRACK_RE.search(strip_html(line))
        track = m.group(1).strip(" .,;:") if m else ""
        if track and track not in tracks:
            tracks.append(track)
    return tracks


def tochniot_evidence(program: ProgramEntry, live: bool, offline: bool) -> list[EvidenceItem]:
    tcid, shana = program.source_ids["tcid"], str(program.source_year)
    cache = RAW_DIR / f"tau_program_{tcid}_{shana}.json"
    if offline and not live and not cache.exists():
        raise EvidenceFetchError("tau_tochniot", GRAPHQL_URL, "offline and not cached")
    from_cache, fetched_at = _provenance(cache, live)
    bodies = _bodies(fetch_program_data(tcid, shana, cache_path=cache, force_refresh=live))
    if not bodies:
        raise EvidenceFetchError("tau_tochniot", GRAPHQL_URL, "empty program body")
    dashed = _refresh().dashed
    T = f"tau:{tcid}:{shana}"
    items: list[EvidenceItem] = []

    def add(id_, kind, path, raw_text, **kw):
        item = EvidenceItem(id=id_, source_url=GRAPHQL_URL, fetched_at=fetched_at, from_cache=from_cache,
                            kind=kind, path=list(path), raw_text=raw_text, **kw)
        items.append(item)
        return item

    # TAU reuses one section (same ramaid) under several parents, e.g. each EE track list under
    # year 3, year 4 and a summary section. An identical repeat is one fact: emit it once and
    # record the other locations; a repeat whose content differs gets a content-qualified id.
    sections: dict[str, tuple[str, EvidenceItem]] = {}
    # Same for a course listed twice in one section (CS rama 12 lists 0368-3236
    # cancelled at 3 ש"ס and active at 4): identical repeat is one fact, a differing
    # repeat gets a content-qualified id instead of colliding with the first.
    listings: dict[str, str] = {}

    def walk(node: dict, path: list[str]) -> None:
        for r in _children(node, "rama"):
            rid = str(r.get("ramaid"))
            title = (r.get("teurrama") or "").strip()
            rpath = path + [title]
            fingerprint = json.dumps(r, sort_keys=True, ensure_ascii=False)
            if rid in sections:
                first_fp, first = sections[rid]
                if fingerprint == first_fp:
                    first.data.setdefault("also_at", []).append(" > ".join(rpath))
                    continue
                rid = f"{rid}~{text_id(fingerprint)}"
            shaot = (r.get("shaot") or "").strip()
            mishkal = (r.get("mishkal") or "").strip()
            section = add(f"{T}:rama:{rid}", "section", rpath, " ".join(p for p in (title, shaot, mishkal) if p),
                          data={k: r.get(k) for k in ("shaot", "mishkal") if r.get(k)})
            sections.setdefault(rid, (fingerprint, section))
            hesber = r.get("hesber") or ""
            if strip_html(hesber):
                add(f"{T}:rama:{rid}:hesber:{text_id(hesber)}", "rule_text", rpath, hesber)
            for k in _children(r, "kurs"):
                show = k.get("kursshow") or k.get("kursid") or ""
                lid = f"{T}:rama:{rid}:kurs:{show}"
                kfp = json.dumps(k, sort_keys=True, ensure_ascii=False)
                if lid in listings:
                    if listings[lid] == kfp:
                        continue
                    lid = f"{lid}~{text_id(kfp)}"
                    if lid in listings:  # third listing identical to the second
                        continue
                listings[lid] = kfp
                add(lid, "course_listing", rpath, (k.get("teurkurs") or "").strip(),
                    course_id=dashed(show), cancelled=(k.get("mevutal") or "0") == "1",
                    data={f: k.get(f) for f in KURS_DATA_FIELDS})
                seen_notes: set[str] = set()
                for field, value in k.items():
                    for text, entry in _note_entries(field, value):
                        nid = f"{lid}:{field}:{text_id(text)}"
                        if nid in seen_notes:
                            continue
                        seen_notes.add(nid)
                        tracks = core_of_track(text)
                        if tracks:
                            entry = dict(entry, core_of_track=tracks)
                        add(nid, "rule_text", rpath, text, course_id=dashed(show), data=entry)
            walk(r, rpath)

    for b in bodies:
        for field in BODY_TEXT_FIELDS:
            if strip_html(b.get(field) or ""):
                add(f"{T}:body:{field}", "program_text", [], b[field])
        nosaf = b.get("hesbernosaf") or ""
        if strip_html(nosaf):
            add(f"{T}:body:hesbernosaf:{text_id(nosaf)}", "rule_text", [], nosaf)
        for key in ("terms", "prev_newsletters"):
            for entry in _parse(b.get(key)) or []:
                if isinstance(entry, dict):
                    title = entry.get("Title") or entry.get("shana") or ""
                    # "list": current documents (terms) vs previous-year archives (prev_newsletters)
                    add(f"{T}:body:terms:{text_id(title)}", "policy_text", [], title, data=dict(entry, list=key))
        walk(b, [])
    return items


def timetable_evidence(program: ProgramEntry, live: bool, offline: bool) -> list[EvidenceItem]:
    tcid, shana = program.source_ids["tcid"], str(program.source_year)
    cache = RAW_DIR / f"tau_schedule_{tcid}_{shana}.json"
    url = SCHEDULE_URL.format(shana=shana, tcid=tcid)
    if offline and not live and not cache.exists():
        raise EvidenceFetchError("tau_timetable", url, "offline and not cached")
    from_cache, fetched_at = _provenance(cache, live)
    bodies = _bodies(fetch_schedule_data(tcid, shana, cache_path=cache, force_refresh=live))
    if not bodies:
        raise EvidenceFetchError("tau_timetable", url, "empty schedule body")
    r = _refresh()
    T = f"tau:{tcid}:{shana}"
    found: dict[str, dict] = {}

    def walk(node: dict, path: list[str]) -> None:
        for child in _children(node, "rama"):
            cpath = path + [(child.get("teurrama") or "").strip()]
            for k in _children(child, "kurs"):
                cid = r.dashed(k.get("kursshow") or k.get("kursid") or "")
                rec = found.setdefault(cid, {"name": (k.get("teurkurs") or "").strip(), "path": cpath, "sems": set()})
                rec["sems"] |= set(r.timetable_semesters({"kvutza": _children(k, "kvutza")}))
            walk(child, cpath)

    for b in bodies:
        walk(b, [])
    return [
        EvidenceItem(id=f"{T}:timetable:{cid}", source_url=url, fetched_at=fetched_at, from_cache=from_cache,
                     kind="course_fact", path=rec["path"], raw_text=rec["name"], course_id=cid,
                     data={"semesters": sorted(rec["sems"])})
        for cid, rec in found.items()
    ]


def ims_evidence(program: ProgramEntry, live: bool, offline: bool) -> list[EvidenceItem]:
    shana = program.source_year
    # live: the course list must come from a fresh program download, never a stale cache
    course_ids = sorted({i.course_id for i in tochniot_evidence(program, live, offline) if i.course_id})
    items = []
    for cid in course_ids:
        cache = _ims_cache_path(cid, shana)
        cached_at = _mtime(cache)
        ims = _read_ims(cid, shana, offline, live)
        failed = ims.get("status") == "unknown" and str(ims.get("reason", "")).startswith(NOT_FETCHED_REASONS)
        data = dict(ims)
        if not live and cached_at:
            from_cache, fetched_at = True, cached_at
        elif failed:  # nothing was downloaded this run: must not look fresh
            from_cache, fetched_at = True, cached_at or EPOCH
            if not cached_at:
                data["not_fetched"] = True
        else:
            from_cache, fetched_at = False, datetime.now(timezone.utc)
        items.append(EvidenceItem(
            id=f"tau:ims:{shana}:{cid}", source_url=ims.get("url", ""), fetched_at=fetched_at,
            from_cache=from_cache, kind="course_fact", path=[], raw_text=ims.get("name_he") or "",
            course_id=cid, data=data))
    return items
