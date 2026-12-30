"""Exact-set pin for repository courses without syllabus assessment text.

Launch-gate item 1 (data accuracy). Every repository course on the three live
boards that lacked ``syllabus_assessment_he`` was checked 2026-12-29 against
the official TAU IMS sources for year 2026 (תשפ"ז): the course-search page
(``tal/kr/search_l.aspx``) for the groups that actually run, then each group's
syllabus page (``Tal/Syllabus/Syllabus_L.aspx``) through the existing syllabus
parser, exactly like the IE 33/38 slice. Two CS courses closed that way --
0366-2123 (group 04) and 0366-2132 (group 03); their group-01 syllabi are
unpublished, a later group is published. The rest stay explicitly unknown,
never inferred and never substituted with a previous year:

- ``not_offered_2026``: the IMS search page answers "אין נתונים מתאימים" --
  the course does not run in תשפ"ז, so no current official syllabus exists.
  The 33 שער רוח courses shared by ME/EE are in this set.
- ``syllabus_unpublished``: the course runs, but every group's syllabus page
  reads "טרם פורסם הסילבוס".

A gap closing (a syllabus gets published and is ingested) or a new gap
appearing fails here until the pin is shrunk / the regression is fixed.
"""
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

GATEWAY_NOT_OFFERED = {
    "0608-1153", "0609-1018", "0609-1201", "0609-1209", "0609-1225",
    "0609-1226", "0612-6041", "0612-6044", "0621-1194", "0621-1220",
    "0622-1004", "0631-2503", "0662-1180", "0662-1757", "0662-2253",
    "0662-2615", "0662-2642", "0662-2649", "0662-2653", "0662-2656",
    "0669-6198", "0669-6203", "0671-1130", "0671-2215", "0671-2331",
    "0671-2383", "0671-2668", "0671-2669", "0671-2670", "0671-4389",
    "0672-1557", "0677-1283", "1673-4026",
}

KNOWN_WITHOUT_ASSESSMENT = {
    "mechanical_engineering_2027": {
        # 33 shared שער רוח + 0542-4093 + 0542-4275 (facts still list the
        # latter as offered; IMS search 2026-12-29 says not offered).
        "not_offered_2026": GATEWAY_NOT_OFFERED | {"0542-4093", "0542-4275"},
        "syllabus_unpublished": {
            "0512-1203", "0512-4362", "0542-4179", "0555-4550",
        },
    },
    "electrical_engineering_2027": {
        "not_offered_2026": GATEWAY_NOT_OFFERED,
        "syllabus_unpublished": {
            "0509-4010", "0510-5210", "0510-6202", "0510-6701", "0512-1820",
            "0512-3000", "0512-3571", "0512-3572", "0512-4013", "0512-4164",
            "0512-4200", "0512-4300", "0512-4362", "0512-4494", "0512-4503",
            "0512-4504", "0512-4505", "0512-4506", "0512-4590", "0512-4601",
            "0512-4602", "0512-4670", "0512-4705", "0555-4550",
        },
    },
    "computer_science_2027": {
        "not_offered_2026": {"0368-3090", "0368-3429", "0368-3568"},
        "syllabus_unpublished": {
            "0368-3173", "0368-3407", "0368-3410", "0368-3417", "0368-3569",
            "0368-4097", "0368-4210", "0671-2126",
        },
    },
}


def _repository(program: str) -> list[dict]:
    board = json.loads((DATA / "boards" / f"{program}.json").read_text(encoding="utf-8"))
    return board["metadata"]["program_repository_courses"]


@pytest.mark.parametrize("program", sorted(KNOWN_WITHOUT_ASSESSMENT))
def test_repository_assessment_gaps_are_exactly_the_pinned_set(program):
    missing = {
        c["course_id"] for c in _repository(program)
        if not (c.get("syllabus_assessment_he") or "").strip()
    }
    pinned = set().union(*KNOWN_WITHOUT_ASSESSMENT[program].values())
    assert missing == pinned, (
        f"{program}: repository courses without assessment {sorted(missing)} "
        f"!= pinned {sorted(pinned)} -- a published syllabus was ingested "
        f"(shrink the pin) or a new gap appeared (fix the regression)"
    )


def test_cs_assessment_closed_from_published_group_syllabus():
    """0366-2123/0366-2132 carry the verbatim assessment text of their
    published group syllabus (04 / 03), identical in facts and on the board;
    the recorded syllabus_url is that published group's page."""
    facts = json.loads(
        (DATA / "official" / "tau_course_facts_2026.json").read_text(encoding="utf-8"))
    repository = {c["course_id"]: c for c in _repository("computer_science_2027")}
    for cid, group in (("0366-2123", "04"), ("0366-2132", "03")):
        ims = facts[cid]["ims"]
        assert ims["syllabus_assessment_he"] == (
            "Final Exam Students may be required to submit additional "
            "assignments Full requirements as stated in full syllabus")
        assert ims["syllabus_url"].endswith(f"course={cid.replace('-', '')}{group}&year=2026")
        assert repository[cid]["syllabus_assessment_he"] == ims["syllabus_assessment_he"]
        assert repository[cid]["syllabus_url"] == ims["syllabus_url"]
