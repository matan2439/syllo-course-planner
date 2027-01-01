"""TAU timetable identity evidence, not a placement or credit rule.

Keep enrollment period (semkurs), group period (semkvutza), and meeting
period (semzamak) distinct. A/B availability alone does not establish duration.
"""
from __future__ import annotations

import json
import re

SCHEDULE_URL = "https://www.tau.ac.il/study-program?safa=1&shana={year}&tab=schedule&tcid={tcid}"


def _canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _period(value, year, suffixes):
    # Source ids are strings. Do not coerce missing, invalid or foreign-year ids.
    return isinstance(value, str) and value in {f"{year}{s}" for s in suffixes}


def _meeting_status(rows):
    if not rows:
        return "observed_no_time"
    def complete(row):
        start, end = row.get("meshaa"), row.get("adshaa")
        return (isinstance(start, str) and isinstance(end, str)
                and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start)
                and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", end)
                and start < end and bool(row.get("yom") or row.get("taarich")))
    if all(complete(r) for r in rows):
        return "scheduled"
    if all(not any(r.get(k) for k in ("yom", "meshaa", "adshaa", "taarich", "adtaarich"))
           for r in rows):
        return "observed_no_time"
    return "needs_review"


def source_offering(course_rows, *, tcid: str, year: int, course_id: str):
    """Normalize one course's raw ydmaarechet rows in one exact source scope.

    A returned annual enrollment fact is not proof of permissible academic
    placement, lab alternatives or academic hours; those require handbook evidence.
    It supplements the refresh snapshot only, not the board builder.
    """
    if (not isinstance(tcid, str) or not tcid.isdigit() or not isinstance(year, int)
            or not 1000 <= year <= 9999 or not re.fullmatch(r"\d{4}-\d{4}", course_id)):
        raise ValueError("invalid source scope")
    issues = set()
    by_key = {}
    for course in course_rows:
        raw_id = course.get("kursshow") or course.get("kursid")
        if raw_id not in (course_id, course_id.replace("-", "")):
            raise ValueError("course row outside exact source scope")
        for g in course.get("kvutza") or []:
            enrollment, group_period, group_id = (g.get(k) for k in ("semkurs", "semkvutza", "kvutzaid"))
            valid = (_period(enrollment, year, "012") and _period(group_period, year, "012")
                     and isinstance(group_id, str) and bool(re.fullmatch(r"\d+", group_id)))
            if not valid or enrollment != group_period:
                issues.add("unverified_group_identity")
            meeting_rows = {}
            for s in g.get("semesters") or []:
                p = s.get("semzamak")
                rows = s.get("zamak") or []
                if not _period(p, year, "12") or (valid and enrollment[-1] != "0" and p != enrollment):
                    issues.add("unverified_meeting_period")
                # Keep source rows, including blank placeholders and dates. No event is synthesized.
                key = _canonical(p)
                meeting_rows.setdefault(key, {})
                for row in rows:
                    fields = {k: row.get(k) for k in
                              ("yom", "meshaa", "adshaa", "taarich", "adtaarich", "teurzman")}
                    meeting_rows[key][_canonical(fields)] = fields
            meetings = []
            for p in sorted(meeting_rows):
                rows = [meeting_rows[p][k] for k in sorted(meeting_rows[p])]
                status = _meeting_status(rows)
                if status == "needs_review":
                    issues.add("unverified_meeting_time")
                meetings.append({"period": json.loads(p), "status": status, "rows": rows})
            variant = {"enrollment_period": enrollment, "group_period": group_period,
                       "group_id": group_id, "format": g.get("kvteurofenhoraa"),
                       "format_id": g.get("kvutzaofenhoraaid"), "meetings": meetings}
            key = _canonical([enrollment, group_period, group_id])
            by_key.setdefault(key, {})[_canonical(variant)] = variant
    groups = []
    for key in sorted(by_key):
        variants = [by_key[key][k] for k in sorted(by_key[key])]
        if len(variants) > 1:
            issues.add("conflicting_group_observations")
        groups.append({"identity": ["tau", tcid, year, course_id, *json.loads(key)], "observations": variants})
    periods = {v["enrollment_period"] for g in groups for v in g["observations"]
               if _period(v["enrollment_period"], year, "012")}
    if not groups:
        issues.add("no_group_evidence")
    if f"{year}0" in periods and len(periods) > 1:
        issues.add("mixed_enrollment_periods")
    kind = ("needs_review" if issues else
            "annual_enrollment" if periods == {f"{year}0"} else "independent_half_offerings")
    return {"institution": "tau", "tcid": tcid, "source_year": year, "course_id": course_id,
            "source_url": SCHEDULE_URL.format(tcid=tcid, year=year),
            "kind": kind, "issues": sorted(issues), "groups": groups,
            "enrollment_periods": sorted(periods)}
