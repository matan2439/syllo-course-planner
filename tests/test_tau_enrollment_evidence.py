"""Offline source identity unit tests; no runtime or catalog writes."""
import copy
import unittest
import json
from collections import defaultdict
from pathlib import Path

from app.parsing.tau_enrollment_evidence import source_offering


def group(group_id, term, fmt=None, meeting=None):
    return {"kvutzaid": group_id, "semkurs": term, "semkvutza": term,
            "kvteurofenhoraa": fmt, "semesters": meeting or []}


def half(term, day=None, start=None, end=None):
    return {"semzamak": term, "zamak": [{"yom": day or "", "meshaa": start or "",
                                       "adshaa": end or "", "taarich": "", "adtaarich": ""}]}


# Reduced official Dec29 group observation, TCID8031 2026, not raw full payload.
# Official handbook records 5 semester hours and 5 weighted, format workshop 2 /
# lab 3. Group 01 A and one of 02/03 B, not two labs. This parser must not infer
# loads, alternatives or eligibility from times.
ANNUAL = {"kursshow": "0368-3569", "kvutza": [
    group("01", "20260", "סדנה", [half("20261", "ה", "15:00", "17:00"), half("20262")]),
    group("02", "20260", "מעבדה", [half("20261"), half("20262", "ד", "17:00", "20:00")]),
    group("03", "20260", "מעבדה", [half("20261"), half("20262", "א", "08:00", "11:00")]),
]}

# Real counterexample: evidence.json in detached PR#357, TCID8031 course
# 0368-2161, 3 groups, independent A+B (annual audit Dec29 confirms no mixed
# annual/half IDs). Exact IDs and meetings weren't archived in that review;
# group IDs below are synthetic to exercise distinct-term duplicate prevention.
INDEPENDENT = {"kursshow": "0368-2161", "kvutza": [
    group("01", "20261"), group("01", "20262"), group("02", "20262")
]}


def normalize(*rows, tcid="8031", cid=None):
    return source_offering(rows, tcid=tcid, year=2026, course_id=cid or rows[0]["kursshow"])


class SourceIdentityTests(unittest.TestCase):
    def test_annual_group_period_and_blank_placeholder(self):
        x = normalize(ANNUAL)
        self.assertEqual(x["kind"], "annual_enrollment")
        self.assertEqual(x["enrollment_periods"], ["20260"])
        self.assertEqual(len(x["groups"]), 3)
        observations = [g["observations"][0] for g in x["groups"]]
        self.assertEqual([v["group_id"] for v in observations], ["01", "02", "03"])
        self.assertEqual([[m["status"] for m in v["meetings"]] for v in observations],
                         [["scheduled", "observed_no_time"],
                          ["observed_no_time", "scheduled"],
                          ["observed_no_time", "scheduled"]])
        self.assertEqual(observations[2]["meetings"][1]["rows"][0]["meshaa"], "08:00")
        self.assertNotIn("weekly_hours", x)
        self.assertNotIn("allowed_semesters", x)

    def test_independent_same_group_number_different_terms_not_annual(self):
        x = normalize(INDEPENDENT)
        self.assertEqual(x["kind"], "independent_half_offerings")
        self.assertEqual(x["enrollment_periods"], ["20261", "20262"])
        self.assertEqual(len(x["groups"]), 3)
        self.assertEqual(len({tuple(g["identity"]) for g in x["groups"]}), 3)
        self.assertEqual(x["groups"][0]["observations"][0]["meetings"], [])

    def test_scope_and_duplicate_determinism(self):
        self.assertEqual(normalize(ANNUAL), normalize(ANNUAL, ANNUAL))
        y = copy.deepcopy(ANNUAL)
        y["kvutza"].reverse()
        self.assertEqual(normalize(ANNUAL), normalize(y))
        self.assertNotEqual(normalize(ANNUAL)["groups"][0]["identity"],
                            normalize(ANNUAL, tcid="7583")["groups"][0]["identity"])
        with self.assertRaises(ValueError):
            normalize(ANNUAL, INDEPENDENT)

    def test_conflicting_duplicate_preserves_both_and_holds(self):
        y = copy.deepcopy(ANNUAL)
        y["kvutza"][0]["semesters"][0]["zamak"][0]["meshaa"] = "16:00"
        x = normalize(ANNUAL, y)
        self.assertEqual(x["kind"], "needs_review")
        self.assertIn("conflicting_group_observations", x["issues"])
        self.assertEqual(len(x["groups"][0]["observations"]), 2)

    def test_mixed_wrong_year_mismatch_unknown_status(self):
        for extra, issue in [
            (group("04", "20261"), "mixed_enrollment_periods"),
            (group("04", "20250"), "unverified_group_identity"),
            ({**group("04", "20260"), "semkvutza": "20261"}, "unverified_group_identity"),
            (group("04", "20260", meeting=[half("20252")]), "unverified_meeting_period"),
            (group("04", "20260", meeting=[half("20262", "א", "08:00")]), "unverified_meeting_time"),
        ]:
            with self.subTest(issue=issue):
                x = normalize(ANNUAL, {"kursshow": "0368-3569", "kvutza": [extra]})
                self.assertEqual(x["kind"], "needs_review")
                self.assertIn(issue, x["issues"])
        self.assertEqual(normalize({"kursshow": "0368-3569"})["issues"], ["no_group_evidence"])

    def test_exact_existing_real_timetable_fixture(self):
        rows = defaultdict(list)
        def walk(node):
            for course in node.get("kurs") or []:
                rows[course["kursshow"]].append(course)
            for child in node.get("rama") or []:
                walk(child)
        path = Path("tests/fixtures/tau_schedule_fixture.json")
        for node in json.loads(path.read_text(encoding="utf-8"))["data"]["results"]["body"]:
            walk(node)
        results = [normalize(*courses, cid=cid, tcid="8715") for cid, courses in rows.items()]
        self.assertEqual(len(results), 17)
        self.assertEqual(sum(len(r["groups"]) for r in results), 30)
        self.assertTrue(all(r["kind"] == "independent_half_offerings" and not r["issues"] for r in results))

    def test_missing_half_not_observed_no_time(self):
        y = copy.deepcopy(ANNUAL)
        y["kvutza"][0]["semesters"].pop()
        self.assertEqual([m["period"] for m in normalize(y)["groups"][0]["observations"][0]["meetings"]],
                         ["20261"])


class RefreshIntegrationTests(unittest.TestCase):
    def setUp(self):
        from scripts import refresh_course_data as rcd
        self.rcd = rcd

    def test_refresh_exact_fixture_one_fetch_and_unchanged_legacy(self):
        from unittest.mock import patch
        body = json.loads(Path("tests/fixtures/tau_schedule_fixture.json").read_text(encoding="utf-8"))["data"]["results"]["body"]
        # Compute the pre-existing legacy union independently of additive evidence.
        legacy = defaultdict(set)
        def walk(node):
            for row in node.get("kurs") or []:
                for g in row.get("kvutza") or []:
                    sems = {"0": {"A", "B"}, "1": {"A"}, "2": {"B"}}.get((g.get("semkvutza") or "")[-1:], set())
                    if sems:
                        legacy[row["kursshow"]].update(sems)
            for child in node.get("rama") or []:
                walk(child)
        for node in body:
            walk(node)
        expected = {cid: sorted(sems) for cid, sems in legacy.items()}
        with patch.object(self.rcd, "fetch_schedule_data", return_value=body) as fetch, \
             patch.object(self.rcd, "read_program", return_value={cid: {"credits": 3} for cid in expected}), \
             patch.object(self.rcd, "read_ims", return_value={"status": "unknown", "url": "ims"}):
            facts = self.rcd.official_facts(list(expected), 2026, False, False, "8715")
        self.assertEqual(fetch.call_count, 1)
        self.assertEqual(fetch.call_args.args, ("8715", "2026"))
        self.assertEqual({cid: f["timetable"] for cid, f in facts.items()}, expected)
        self.assertEqual({cid: f["offering"]["offered_semesters"] for cid, f in facts.items()}, expected)
        self.assertEqual(len({f["enrollment_evidence"]["response_sha256"] for f in facts.values()}), 1)
        self.assertTrue(all(f["enrollment_evidence"]["tcid"] == "8715" for f in facts.values()))

    def test_annual_legacy_and_evidence_scope_and_merge(self):
        from unittest.mock import patch
        body = [{"kurs": [ANNUAL, INDEPENDENT]}]
        rcd = self.rcd
        with patch.object(rcd, "fetch_schedule_data", return_value=body), \
             patch.object(rcd, "read_program", return_value={"0368-3569": {"credits": 5}}), \
             patch.object(rcd, "read_ims", return_value={"status": "offered", "url": "ims", "offered_semesters": ["A"]}):
            first = rcd.official_facts(["0368-3569", "0368-2161"], 2026, False, False, "8031")
            second = rcd.official_facts(["0368-3569"], 2026, False, False, "7583")
        cid = "0368-3569"
        a = first[cid]
        b = second[cid]
        self.assertEqual(a["timetable"], ["A", "B"])
        self.assertEqual(first["0368-2161"]["timetable"], ["A", "B"])
        self.assertEqual(a["enrollment_evidence"]["kind"], "annual_enrollment")
        self.assertEqual(first["0368-2161"]["enrollment_evidence"]["kind"], "independent_half_offerings")
        self.assertNotEqual(a["enrollment_evidence"]["groups"][0]["identity"], b["enrollment_evidence"]["groups"][0]["identity"])
        degraded = {**a, "ims": {"status": "unknown", "url": "missing"}, "program": None, "timetable": None,
                    "enrollment_evidence": None, rcd.SOURCES_READ: False}
        kept = rcd.merge_fact(a, degraded, 2026, "8031")
        self.assertEqual(kept["enrollment_evidence"], a["enrollment_evidence"])
        self.assertEqual(kept["timetable"], a["timetable"])
        self.assertEqual(kept["offering"]["offered_semesters"], ["A", "B"])
        old_caller = {k:v for k,v in a.items() if k != "enrollment_evidence"}
        self.assertEqual(rcd.merge_fact(a, old_caller, 2026, "8031")["enrollment_evidence"], a["enrollment_evidence"])
        gone = {**degraded, rcd.SOURCES_READ: True}
        self.assertIsNone(rcd.merge_fact(a, gone, 2026, "8031")["enrollment_evidence"])
        self.assertIsNone(rcd.merge_fact(a, gone, 2026, "8031")["timetable"])

        # Actual writer into detached tmp_path is tested by pytest in another
        # case below; never modify committed snapshot.
        self.assertNotIn("weekly_hours", a["enrollment_evidence"])
        conflict = copy.deepcopy(ANNUAL)
        conflict["kvutza"][0]["semesters"][0]["zamak"][0]["meshaa"] = "16:00"
        with patch.object(rcd, "fetch_schedule_data", return_value=[{"kurs": [ANNUAL, conflict]}]):
            observed = rcd.read_timetable(2026, False, False, "8031")
        self.assertEqual(observed[cid], ["A", "B"])
        self.assertEqual(observed.enrollment_evidence[cid]["kind"], "needs_review")
        self.assertEqual(len(observed.enrollment_evidence[cid]["groups"][0]["observations"]), 2)


def test_writer_scope_and_no_degrade(tmp_path):
    from scripts import refresh_course_data as rcd
    from app.degrees.facts import load_program_facts
    cid = "0368-3569"
    path = tmp_path / "facts.json"
    def fact(tcid):
        return {"ims": {"status": "offered", "url": "u"}, "program": None,
                "timetable": ["A", "B"], "offering": {"source": "program_timetable", "status": "offered"},
                "enrollment_evidence": normalize(ANNUAL, tcid=tcid)}
    rcd.write_facts({cid: fact("8031")}, 2026, "8031", path)
    rcd.write_facts({cid: fact("7583")}, 2026, "7583", path)
    before = load_program_facts(2026, "8031", path)[cid]
    old_reader = {k:v for k,v in fact("7583").items() if k != "enrollment_evidence"}
    rcd.write_facts({cid: old_reader}, 2026, "7583", path)
    assert load_program_facts(2026, "8031", path)[cid] == before
    assert load_program_facts(2026, "7583", path)[cid]["enrollment_evidence"]["tcid"] == "7583"
    gone = {**old_reader, "timetable": None, "enrollment_evidence": None,
            rcd.SOURCES_READ: True}
    rcd.write_facts({cid: gone}, 2026, "7583", path)
    assert load_program_facts(2026, "7583", path)[cid]["enrollment_evidence"] is None
    assert load_program_facts(2026, "7583", path)[cid]["timetable"] is None
    assert load_program_facts(2026, "8031", path)[cid] == before
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert rcd.SOURCES_READ not in stored[cid]["programs"]["7583"]


if __name__ == "__main__":
    unittest.main()
