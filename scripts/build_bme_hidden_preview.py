"""Offline, detached BME review build. No publication, registry or DB writes.

Project only facts explicitly pinned by the exact 7623/2026 evidence. A
missing timetable means unknown, never not-offered; a group syllabus is
not a course-level assessment. Do not copy into data/boards.
"""
from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.degrees.registry import get_program
from app.degrees.spec import load_spec, spec_path
from scripts.degree import build, build_facts_path

PROGRAM = "biomedical_engineering_2027"
TCID = "7623"
YEAR = 2026


def derive_facts(spec, evidence):
    ids = {m.course_id for m in spec.mandatory_courses} | {c for cat in spec.categories for c in cat.course_ids}
    rows, terms = defaultdict(set), defaultdict(set)
    source = {}
    for e in evidence:
        cid = e.get("course_id")
        if cid not in ids or e.get("cancelled"):
            continue
        data = e["data"]
        if e["kind"] == "course_listing" and e["id"].startswith("tau:7623:2026:rama:") and data.get("hidekurs") != "1":
            rows[cid].add((float(data["shaotuni"]), float(data["mishkal"]) if data["mishkal"] else None, e["raw_text"]))
        elif e["id"] == f"tau:7623:2026:timetable:{cid}":
            offered = set(data["semesters"])
            if not offered or not offered <= {"A", "B"}:
                raise ValueError(f"Unrecognized timetable for {cid}")
            if cid in source:
                raise ValueError(f"Ambiguous timetable for {cid}")
            terms[cid] = offered
            source[cid] = e["source_url"]
    if set(rows) != ids:
        raise ValueError("Missing pinned program listing")
    facts = {}
    for cid in sorted(ids):
        if len(rows[cid]) != 1:
            raise ValueError(f"Conflicting hours/credits/name for {cid}: {rows[cid]}")
        hours, credits, _name = next(iter(rows[cid]))
        if hours <= 0 or (credits is not None and credits < 0):
            raise ValueError(f"Unreviewed hours/credits for {cid}")
        offered = sorted(terms[cid])
        url = source.get(cid, "https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=schedule&tcid=7623")
        # Standard IMS course lookup link, not a claim that an IMS group or syllabus was checked.
        ims_url = f"https://ims.tau.ac.il/tal/kr/search_l.aspx?course_num={cid.replace('-', '')}&year=2026"
        facts[cid] = {"ims": {"status": "unknown", "url": ims_url}, "programs": {TCID: {
            "program": {"weekly_hours": hours, "credits": credits},
            "timetable": offered or None,
            "offering": {"status": "offered" if offered else "unknown",
                         "offered_semesters": offered, "source": "program_timetable", "url": url},
        }}}
    return facts


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out-dir", required=True, type=Path)
    out = ap.parse_args().out_dir.resolve()
    if out == ROOT or ROOT in out.parents or (out.exists() and any(out.iterdir())):
        raise ValueError("Use an empty detached directory outside the repository")
    entry = get_program(PROGRAM)
    if entry.status != "draft" or entry.capabilities or entry.source_ids["tcid"] != TCID or entry.source_year != YEAR:
        raise ValueError("Not exact hidden BME source scope")
    path = spec_path(entry)
    spec = load_spec(path)
    evidence = json.loads(path.with_name("evidence.json").read_text())
    facts = derive_facts(spec, evidence)
    dest = build_facts_path(entry, out)
    dest.parent.mkdir(parents=True)
    dest.write_text(json.dumps(facts, ensure_ascii=False, sort_keys=True), encoding="utf-8")
    build(entry, out, offline=True)
    print(f"Detached source facts: {len(facts)} courses, {sum(bool(v['programs'][TCID]['timetable']) for v in facts.values())} timetable rows")


if __name__ == "__main__":
    main()
