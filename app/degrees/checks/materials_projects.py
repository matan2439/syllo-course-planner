"""Source-specific current Materials graduation-project identity/availability gate.

Global IMS offering does not establish eligibility in a particular program.
The current TAU 7843 program explicitly cancelled its older projects even
though current-year IMS still lists them. Never substitute a cancelled ID.
"""
from app.degrees.checks import CheckResult
from app.degrees.evidence import EvidenceItem
from app.degrees.registry import ProgramEntry
from app.degrees.spec import DegreeSpec

MATERIALS_PROGRAM = "materials_engineering_2027"
# Official current program listing pairs, semester, mandatory year and hours.
PROJECTS = (
    ("0581-4122", "0581-4117", "13", "A"),
    ("0581-4123", "0581-4118", "14", "B"),
)


def check_materials_current_projects(
    entry: ProgramEntry, spec: DegreeSpec, items: list[EvidenceItem],
    facts: dict, boards: dict[str, dict],
) -> CheckResult:
    problems: list[str] = []
    if (entry.id != MATERIALS_PROGRAM or entry.institution != "tau"
            or entry.source_year != 2026 or entry.source_ids.get("tcid") != "7843"
            or spec.program_id != entry.id or spec.source_year != 2026 or spec.institution != "tau"):
        return CheckResult(name="materials_current_projects", passed=False,
                           problems=["Materials project check requires exact TAU TCID 7843 / 2026 program scope"])
    indexed = {}
    for item in items:
        indexed.setdefault(item.id, []).append(item)

    def listing(cid: str, section: str, cancelled: bool):
        key = f"tau:7843:2026:rama:{section}:kurs:{cid}"
        rows = indexed.get(key, [])
        if len(rows) != 1 or rows[0].kind != "course_listing" or rows[0].course_id != cid or (
            rows[0].cancelled != cancelled or rows[0].source_url != "https://tochniot.tau.ac.il/graphql"
        ):
            problems.append(f"{cid}: missing/conflicting exact current {'cancelled' if cancelled else 'active'} program listing {key}")
            return None
        return rows[0]

    referenced = {row.course_id for row in spec.mandatory_courses}
    referenced |= {cid for cat in spec.categories for cid in cat.course_ids}
    for current, old, section, term in PROJECTS:
        current_listing = listing(current, section, False)
        old_listing = listing(old, section, True)
        actual = [m for m in spec.mandatory_courses if m.course_id == current]
        if len(actual) != 1 or actual[0].year != 4 or actual[0].semester != term:
            problems.append(f"{current}: active year 4 semester {term} mandatory project must remain in the spec; never replace with {old}")
        if current_listing and (current_listing.data.get("shaotuni") != "5" or current_listing.data.get("mishkal") != "5"):
            problems.append(f"{current}: official five-hour project listing changed; reverify source and mandatory placement")
        if old in referenced:
            problems.append(f"{old}: cancelled in current TCID 7843; global IMS offering does not authorize it as mandatory or elective replacement for {current}")
        row = facts.get(current) or {}
        offering = row.get("offering") or {}
        ims = indexed.get(f"tau:ims:2026:{current}", [])
        expected_ims_url = f"https://ims.tau.ac.il/tal/kr/search_l.aspx?course_num={current.replace('-', '')}&year=2026"
        ims_ok = (len(ims) == 1 and ims[0].kind == "course_fact" and ims[0].course_id == current
                  and ims[0].source_url == expected_ims_url
                  and ims[0].data.get("status") == "offered" and term in (ims[0].data.get("offered_semesters") or []))
        timetable = row.get("timetable")
        timetable_ok = isinstance(timetable, list) and term in timetable
        if (offering.get("status") != "offered" or term not in (offering.get("offered_semesters") or [])
                or not ims_ok or not timetable_ok):
            problems.append(
                f"{current}: year 4 semester {term} mandatory project has no consistent current program timetable + IMS offering "
                f"(program timetable={timetable!r}, scoped offering={offering.get('status', 'unknown')}, "
                f"IMS={ims[0].data.get('status', 'unknown') if len(ims) == 1 else 'unknown'}). "
                f"Obtain a current TCID 7843 assignment/offering from the faculty; {old} is not a verified substitute."
            )
        program_fact = row.get("program") or {}
        if program_fact.get("weekly_hours") != 5 or program_fact.get("credits") != 5:
            problems.append(f"{current}: scoped five weekly hours / five weighted credits not verified; do not inherit older six-hour project")
        for board_name, board in boards.items():
            places = [(s.get("semester_id"), c) for s in board.get("semesters", []) for c in s.get("courses", [])]
            repository = (board.get("metadata") or {}).get("program_repository_courses", [])
            if any(c.get("course_id") == old for _, c in places) or any(c.get("course_id") == old for c in repository):
                problems.append(f"{board_name}: cancelled {old} appears as a course; remove it without granting replacement credit for {current}")
            if board_name == "board":
                expected_term = f"year_4_semester_{term.lower()}"
                if [sem for sem, c in places if c.get("course_id") == current] != [expected_term]:
                    problems.append(f"{board_name}: {current} must be visible as required in {expected_term}; do not hide missing graduation work")
    if "board" not in boards:
        problems.append("Materials project gate requires actual built current main-window board")
    return CheckResult(name="materials_current_projects", passed=not problems, problems=sorted(problems))
