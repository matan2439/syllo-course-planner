#!/usr/bin/env python3
"""Embed name_en next to name_he in shipped board/catalog data.

Source of truth: data/official/course_names_en.json (official TAU IMS
English names where published, otherwise a translation by the accepted
English academic equivalent). Re-run after any board regeneration so the
English names survive the pipeline.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NAMES = json.loads((ROOT / "data/official/course_names_en.json").read_text(encoding="utf-8"))


def name_en(course_id):
    entry = NAMES.get(course_id)
    return entry["name_en"] if entry else None


def apply_course(course):
    if isinstance(course, dict) and course.get("course_id"):
        en = name_en(course["course_id"])
        if en:
            course["name_en"] = en
    return course


def apply_board(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    for semester in data.get("semesters", []):
        for course in semester.get("courses", []):
            apply_course(course)
    for course in data.get("metadata", {}).get("program_repository_courses", []):
        apply_course(course)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    boards = [p for p in (ROOT / "data/boards").glob("*_2027.json") if "test_program" not in p.name]
    boards += list((ROOT / "data/parsed_json").glob("*_2027.json"))
    for path in sorted(boards):
        apply_board(path)
        print("updated", path.relative_to(ROOT))
    for name in ("early_year_courses.json", "preview_early_year_courses.json"):
        path = ROOT / "data/config" / name
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))

        def walk(node):
            if isinstance(node, dict):
                cid = node.get("courseId") or node.get("course_id")
                if cid and name_en(cid):
                    node["nameEn"] = name_en(cid)
                for value in node.values():
                    walk(value)
            elif isinstance(node, list):
                for value in node:
                    walk(value)

        walk(data)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("updated", path.relative_to(ROOT))


if __name__ == "__main__":
    main()

# English names: official IMS first, meaning-based translation otherwise.
