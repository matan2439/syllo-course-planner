"""Offline source-only IE interest catalog audit. Does not configure live scoring.

Program cluster membership is a separate signal from title evidence. Neither is
a syllabus-content assertion; offers are reported as source facts, not eligibility.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IE = ROOT / "data/degrees/tau/industrial_engineering/2027"
PROGRAM = "industrial_engineering_2027"
TCID = "8913"
YEAR = 2026
# Only exact 2026/27 official section headings, not an inferred track.
CLUSTERS = {
    "operations_systems": ("14", "מקבץ תפעול מערכות"),
    "management": ("15", "מקבץ ניהול"),
    "information_systems": ("16", "מקבץ מערכות מידע"),
}
# Narrow, literal title hints (not syllabus claims). Never infer a broad
# capability from a heterogeneous cluster or a generic degree-name suffix.
TITLE_HINTS = {
    "operations_logistics": {
        "0571-3123": "מערכות מלאי", "0571-3124": "מערכות ייצור",
        "0571-3802": "חקר ביצועים", "0571-3803": "חקר ביצועים",
        "0571-3133": "אופטימיזציה", "0571-4126": "מערכות ייצור",
        "0571-4152": "ייצור משולב מחשב", "0571-4117": "תכן מפעלים",
        "0571-4153": "מערכות לוגיסטיות", "0571-4159": "מערכות שירות",
        "0571-4193": "לוגיסטיקה הומניטרית",
    },
    "organizational_management": {
        "0571-2122": "התנהגות ארגונית", "0571-3135": "ניהול פרוייקטים",
        "0571-2124": "ניהול מוצרים", "0571-4175": "ניהול משאבי אנוש",
    },
    "information_systems": {
        "0571-2120": "מערכות בסיסי נתונים", "0571-2123": "מערכות מידע",
        "0571-4160": "איחזור מידע ומערכות המלצה",
    },
    "human_factors": {
        "0571-3136": "הנדסת גורמי אנוש", "0571-4164": "ביצועי אנוש",
        "0571-4166": "ממשק אדם-מחשב",
    },
    "economics_finance_marketing": {
        "0571-1804": "כלכלה", "0571-1819": "חשבונאות",
        "0571-2119": "מימון וכלכלה", "0571-4191": "מכרזים ושווקים",
        "0571-4804": "מימון חברות", "0571-4805": "שיווק",
        "0571-4812": "מחקר שוק כמותי",
    },
    "data_statistics": {
        "0571-2803": "הסתברות", "0571-2804": "סטטיסטיקה",
        "0571-3137": "ניתוח נתונים סטטיסטי", "0571-3134": "ניטור סטטיסטי",
        "0571-4185": "סדרות עתיות", "0571-4172": "נתוני עתק",
        "0571-4187": "נתונים מרחביים", "0571-4190": "סטטיסטיקה",
    },
    "machine_learning_ai": {
        "0571-4163": "למידת מכונה", "0571-4182": "למידה עמוקה",
        "0571-4184": "למידה עמוקה", "0571-4813": "בינה מלאכותית",
    },
}


def build_catalog(spec: dict, evidence: list[dict], facts: dict) -> dict:
    if spec["program_id"] != PROGRAM or spec["source_year"] != YEAR or spec["institution"] != "tau":
        raise ValueError("unexpected program identity")
    prefix = f"tau:{TCID}:{YEAR}:rama:"
    official = [r for r in evidence if r["id"].startswith(prefix) and not r["cancelled"]]
    by_listing = defaultdict(list)
    for row in official:
        if row["kind"] == "course_listing":
            by_listing[row["course_id"]].append(row)
    categories = {c["category_id"]: c for c in spec["categories"]}
    memberships = defaultdict(list)
    sections = []
    for category, (section, heading) in CLUSTERS.items():
        scoped = [r for r in official if r["id"].startswith(f"{prefix}{section}:")]
        heading_row = [r for r in official if r["id"] == f"{prefix}{section}" and r["kind"] == "section"]
        if len(heading_row) != 1 or not heading_row[0]["raw_text"].startswith(heading):
            raise ValueError(f"missing exact official section: {category}")
        listed = [r for r in scoped if r["kind"] == "course_listing"]
        ids = [r["course_id"] for r in listed]
        if len(ids) != len(set(ids)) or set(ids) != set(categories[category]["course_ids"]) or heading_row[0]["source_url"] != "https://tochniot.tau.ac.il/graphql":
            raise ValueError(f"official listing/spec mismatch: {category}")
        sections.append({"category_id": category, "label_he": heading, "evidence_id": heading_row[0]["id"], "course_count": len(ids)})
        for row in listed:
            if row["path"][-1] != heading or row["source_url"] != "https://tochniot.tau.ac.il/graphql":
                raise ValueError(f"unexpected source or cluster: {row['id']}")
            memberships[row["course_id"]].append({"category_id": category, "evidence_id": row["id"]})
    mandatory = {c["course_id"] for c in spec["mandatory_courses"]}
    electives = set(categories["elective_clusters"]["course_ids"])
    if electives != set(memberships) or mandatory & electives:
        raise ValueError("elective cluster union / mandatory mismatch")
    universe = mandatory | electives
    official_mandatory = {r["course_id"] for r in official if r["kind"] == "course_listing" and r["id"].split(":")[4] in {str(n) for n in range(6, 14)}}
    if official_mandatory != mandatory:
        raise ValueError("mandatory listing/spec mismatch")
    if any(cid not in universe for hints in TITLE_HINTS.values() for cid in hints):
        raise ValueError("title hint outside official degree universe")
    courses = []
    for cid in sorted(universe):
        rows = by_listing[cid]
        titles = {r["raw_text"] for r in rows}
        if len(titles) != 1:
            raise ValueError(f"missing or conflicting official title: {cid}")
        title = titles.pop()
        for row in rows:
            if row["id"].split(":")[-1] != cid or row["source_url"] != "https://tochniot.tau.ac.il/graphql":
                raise ValueError(f"untrusted official listing: {row['id']}")
        hints = []
        for area, known in TITLE_HINTS.items():
            phrase = known.get(cid)
            if phrase is None:
                continue
            if phrase not in title:
                raise ValueError(f"stale title hint: {cid}/{area}")
            hints.append({"area": area, "raw_title_phrase": phrase, "evidence_ids": sorted(r["id"] for r in rows), "scope": "title_only"})
        # Per-program snapshots only: no foreign program or IMS global fallback.
        offering = facts.get(cid, {}).get("programs", {}).get(TCID, {}).get("offering", {})
        status = offering.get("status", "unknown")
        courses.append({"course_id": cid, "name_he": title, "requirement": "mandatory" if cid in mandatory else "elective",
                        "cluster_memberships": memberships[cid], "title_topic_hints": hints,
                        "title_evidence_ids": sorted(r["id"] for r in rows), "offering_status": status,
                        "offered_semesters": offering.get("offered_semesters", []),
                        "syllabus_topic_status": "not_verified"})
    return {"program_id": PROGRAM, "source_year": YEAR, "tcid": TCID,
            "scope": "review_only_official_listings_not_syllabus_content",
            "sections": sections, "courses": courses}


def load_catalog() -> dict:
    return build_catalog(json.loads((IE / "spec.json").read_text()),
                         json.loads((IE / "evidence.json").read_text()),
                         json.loads((ROOT / "data/official/tau_course_facts_2026.json").read_text()))


if __name__ == "__main__":
    print(json.dumps(load_catalog(), ensure_ascii=False, indent=2))
