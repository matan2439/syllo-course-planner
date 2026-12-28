"""Review-only consistency checks for independently retrieved TAU 2026/27 sources.

Does not modify or replace data/general_courses_shaar_ruach.json; no network.
The fixture distinguishes handbook membership, schedule, and portal visibility.
"""
import json
import re
from pathlib import Path

FIXTURE = Path(__file__).parent / "fixtures" / "tau_shaar_ruach_2026_reconciliation.json"
def normalize(code):
    match = re.fullmatch(r"(\d{4})[-.]?(\d{4})(?:[-.]\d{2})?", code)
    if not match:
        raise ValueError("Invalid course ID")
    return "-".join(match.groups())

def reconcile(doc):
    by_id = {row["course_id"]: row for row in doc["courses"]}
    if len(by_id) != len(doc["courses"]):
        raise ValueError("Duplicate normalized course ID")
    portal_terms = {}
    for page in doc["portal_pages"]:
        if page["semester"] not in ("A", "B") or page["tab"] not in range(5):
            raise ValueError("Invalid portal source scope")
        if page["tab"] == 4 and (page["ids"] or not page["engineering_language_excluded"]):
            raise ValueError("Language-course policy requires review")
        for code in page["ids"]:
            cid = normalize(code)
            if cid not in by_id:
                raise ValueError("Portal-only course needs reconciliation")
            portal_terms.setdefault(cid,set()).add(page["semester"])
    for cid, row in by_id.items():
        if not row["handbook_codes"] or {normalize(raw) for raw in row["handbook_codes"]} != {cid}:
            raise ValueError("Handbook row identity mismatch")
        groups = row["schedule_groups"]
        if not groups or any(not re.fullmatch(r"\d{2,3}", group["group"]) or group["term"] not in ("20261","20262") for group in groups):
            raise ValueError("Missing or wrong-year schedule group")
        terms = {"A" if g["term"] == "20261" else "B" for g in groups}
        if terms != set(row["schedule_semesters"]):
            raise ValueError("Schedule term mismatch")
        portal = portal_terms.get(cid,set())
        if portal != set(row["portal_semesters"]):
            raise ValueError("Portal term mismatch")
        flags = set(row["review_flags"])
        if not portal and "handbook_only_needs_listing_reconciliation" not in flags:
            raise ValueError("Handbook-only status cannot disappear")
        if portal and portal != terms and "portal_timetable_term_mismatch" not in flags:
            raise ValueError("Disagreement cannot disappear")
        if (row["handbook_hours"],row["handbook_credits"]) != (2,2) and "credit_hours_recognition_review" not in flags:
            raise ValueError("Credit-hours recognition discrepancy cannot disappear")
    old = set(doc["old_catalog"]["normalized_ids"])
    return {"handbook_ids":set(by_id),"portal_ids":set(portal_terms),"old_ids":old,
            "review_ids":{cid for cid,row in by_id.items() if row["review_flags"]}}

def doc():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))

def test_review_fixture_reconciles_current_sources():
    data = doc()
    result = reconcile(data)
    assert data["source_year"] == 2026
    assert data["handbook"]["tcid"] == "7739"
    assert data["handbook"]["raw_handbook_count"] == data["handbook"]["raw_schedule_count"] == 88
    assert sum(len(row["handbook_codes"]) for row in data["courses"]) == 88
    assert len(result["handbook_ids"]) == 86
    assert len(result["portal_ids"]) == 83
    assert result["handbook_ids"]-result["portal_ids"] == {"0631-2015","0662-2648","0697-1002"}
    assert len(result["old_ids"]) == 88
    assert len(result["old_ids"] & result["handbook_ids"]) == 41
    assert len(result["old_ids"] - result["handbook_ids"]) == 47
    assert len(result["handbook_ids"] - result["old_ids"]) == 45
    assert len(result["review_ids"]) == 12

def test_group_credit_scope_and_registration_conditions_preserved():
    rows = {r["course_id"]: r for r in doc()["courses"]}
    for cid in ("0609-1007","0609-1017"):
        assert rows[cid]["handbook_codes"] == [cid+"-01",cid+"-02"]
        assert rows[cid]["schedule_groups"] == [{"group":"01","term":"20261"},{"group":"02","term":"20262"}]
    for cid in ("0608-2105","0669-6175"):
        assert rows[cid]["handbook_credits"] == rows[cid]["handbook_hours"] == 4
        assert "credit_hours_recognition_review" in rows[cid]["review_flags"]
    assert rows["0609-1006"]["schedule_semesters"] == ["A"]
    assert rows["0609-1006"]["portal_semesters"] == ["A","B"]
    for cid in ("0631-2015","0631-4188"):
        assert "arabic_speaker_condition" in rows[cid]["review_flags"]
    assert "mandatory_in_person_session" in rows["0609-1013"]["review_flags"]
    assert "corequisite_details_required" in rows["0618-1030"]["review_flags"]
    for cid in ("0671-2063","0671-2126","0671-2537"):
        assert "prerequisite_details_required" in rows[cid]["review_flags"]

def test_fail_closed_on_wrong_year_disappearing_flags_or_unknown_portal_id():
    cases = []
    data = doc(); data["courses"][0]["schedule_groups"][0]["term"] = "20251"; cases.append(data)
    data = doc(); next(r for r in data["courses"] if r["course_id"]=="0608-2105")["review_flags"] = []; cases.append(data)
    data = doc(); next(r for r in data["courses"] if r["course_id"]=="0609-1006")["review_flags"] = []; cases.append(data)
    data = doc(); data["portal_pages"][0]["ids"].append("9999-9999"); cases.append(data)
    data = doc(); data["portal_pages"][4]["ids"] = ["0609-1005"]; cases.append(data)
    for bad in cases:
        try:
            reconcile(bad)
        except ValueError:
            continue
        raise AssertionError("Unresolved source ambiguity was accepted")
