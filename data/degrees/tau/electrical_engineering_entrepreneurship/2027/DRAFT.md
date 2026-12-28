# TCID 8128 — EE entrepreneurship minor, hidden review draft

Official 2026–27 [handbook](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=8128), [summary](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8128) and [timetable](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=schedule&tcid=8128) returned the same canonical key 051211011884. All three source body hashes match #320's inventory on a second independent fetch. The award is the existing B.Sc. Electrical Engineering; the minor is not printed on the certificate. The registered draft shares the parent family, is nondefault, publicPlanner=false, and has no shipped boards or agent capabilities.

34 mandatory courses include 29 unchanged parent placements and 5 additional minor requirements. The official degree target is 185 semester hours, with 133 mandatory semester hours (129 weighted). The 34-hour minor overlaps existing degree courses including Python, project B, and project-linked electives: never count those again. The 11 elective-track courses are distinct from 2 advanced labs from different tracks. Four distinct core tracks and 3 courses/12 hours adapted to capstone are recorded as an explicit unresolved gate; language, prerequisites, equivalences and all individual approvals require verification. Exactly one 2-hour humanities course, current eligible pool unresolved (no inherited stale pool). The weighted whole-degree quota remains unknown.

Raw source has 184 rows and 136 unique visible non-cancelled courses; literal hidekurs='1' is excluded, '0' is visible. 130 IDs have positive current timetable terms, remaining 6 are unknown. Source amounts are program-scoped. Shared IMS facts are reused only for exact course identity and source year; no parent program/timetable flags are inherited. Draft facts are isolated, not imported to shared storage. Remaining evidence coverage, current syllabus/assessment/exam groups and all individual rules are launch blockers; no waiver. Initial isolated offline build succeeded before cloud reset; the reconstructed tree requires fresh independent validation and should fail readiness closed.

Reproduce (disposable directory only):
```
mkdir -p /tmp/ee-8128-check/official
cp data/degrees/tau/electrical_engineering_entrepreneurship/2027/draft_facts.json /tmp/ee-8128-check/official/tau_course_facts_2026.json
python scripts/degree.py build --program electrical_engineering_entrepreneurship_2027 --offline --out-dir /tmp/ee-8128-check
python scripts/degree.py check --program electrical_engineering_entrepreneurship_2027 --offline --out-dir /tmp/ee-8128-check
```

## Non-counting membership review

The isolated generated board now marks all 25 track/lab category views as `membership_view_only`, never allocated/satisfied. Its 102 elective and lab catalog identities include 27 courses in multiple source views; grouped minima count the unique union (87 track and 15 lab IDs, mutually disjoint and disjoint from mandatory). Named course identities may appear under multiple headings without new attendance or credit; anonymous counts for these views must never produce credit. The exact two-lab distinct-category matcher remains active independently; 0512-4291 legitimately occurs in both lab_32 and lab_46, but a repeated identity cannot fill two slots. Four core courses in four different tracks remains needs_review: source notes map candidate memberships, but core allocation, 0555-4551 nonvisible hold and individual capstone adaptation (3 courses/12 hours) are not verified. The 34-hour minor overlaps the degree; never add it to 185. No weighted degree quota or inferred selection. Hidden gate remains closed and parent EE is unchanged.
