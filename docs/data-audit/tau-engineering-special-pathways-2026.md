# TAU Engineering undergraduate special pathways — 2026/27

Current [official TAU program index](https://www.tau.ac.il/study-program?safa=1&shana=2026) (faculty 0500, undergraduate) returned 16 active listings: five single-major parent programs, five grouped pathways and six direct variants/other programs. The companion [machine-readable manifest](tau-engineering-special-pathways-2026.json) records exact query filters, TCIDs, returned identities, source URLs and hashes, course membership, current timetable group evidence, and missing evidence. It is **research only**, not a registry, draft-release approval or eligibility list. The 11 remaining listings have 16 distinct member/variant TCIDs; this is not 16 independently launchable degrees.

All five grouped programs return the same exact combined handbook and timetable body for both member TCIDs. A canonical handbook TCID is the group general-explanation primary TCID. Member-specific hour quotas are not additional credits to add to the displayed combined total. The group summary is authoritative for the total. For groups and variants use exact 2026/27 year and school/subject identity; never substitute an older handbook.

| Priority | Pathway / kind | Group; canonical TCID and other member | Published total (semester hours) | Visible / currently grouped course IDs | Existing-spec overlap | IDs lost by nonempty-hidekurs filter |
|---:|---|---|---:|---:|---:|---:|
| 1 | [EE entrepreneurship minor (same B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8128) | **8128** | 185 | 136/130 | 127/136 | 17 |
| 2 | [Computer engineering (combined single B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&egedid=78) | 78; **8031**, 8002 | 180 | 205/191 | 194/205 | 37 |
| 3 | [ME biomechanics minor (same B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8701) | **8701** | 184 | 73/70 | 50/73 | 5 |
| 4 | [ME Music-Tech cluster (same B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8805) | **8805** | 184 | 67/57 | 50/67 | 35 |
| 5 | [IE Music-Tech cluster (same B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8808) | **8808** | 182 | 77/64 | 60/77 | 56 |
| 6 | [BME Music-Tech cluster (same B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8806) | **8806** | 190 | 99/81 | 82/99 | 62 |
| 7 | [EE + physics (combined single B.Sc.)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&egedid=51) | 51; **7225**, 8347 | 224 | 144/137 | 104/144 | 22 |
| 8 | [Materials + chemistry (double degree)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&egedid=77) | 77; **7844**, 7817 | 253 | 105/95 | 57/105 | 34 |
| 9 | [BME + biology/neuroscience (double degree)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&egedid=98) | 98; **7848**, 7988 | 246 | 236/196 | 74/236 | 176 |
| 10 | [Digital sciences high-tech (dual-major component)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=7787) | **7787** | 66 (component only) | 25/22 | 0/25 | 8 |
| 11 | [ME + Earth/environment (double degree)](https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&egedid=80) | 80; **7974**, 8737 | 244.5 | 106/0 | 42/106 | 34 |

## Interpretation and specific blockers

- **Computer Engineering and EE entrepreneurship** have the best existing catalog overlap (194/205 and 127/136 respectively). They have published current course-group evidence but need independent combined or minor-specific graduation/eligibility rules.
- **ME biomechanics and three Music-Tech variants** are same-award distinct plans; model variant-specific rules rather than duplicate degrees or inherit every home-program requirement. IE/BME variants depend on their parent-degree readiness. No other Music-Tech undergraduate TCID was listed in this faculty/year index; do not invent one.
- **Group 77, chemistry member 7817** returned official current direct summary status 003 (unpublished); group summary and both member requests for canonical combined handbook/timetable are current and identical. Do not treat chemistry member 7817 as a separate launchable program.
- **Group 80** current combined handbook is present, but both exact member timetable queries return publication flag 0 and no course-group tree. This is not proof of course non-offering. Hold schedule planning until official current group evidence is resolved.
- **Digital Sciences high-tech 7787** is a 66-hour dual-major component and the degree title explicitly includes another subject. It is not an engineering standalone degree; partner program, credit/recognition and graduation rules are required.
- Visible handbook membership, group timetable presence and overlap are not eligibility, prerequisites, credit recognition or student-specific registration permission. The visible-without-current-timetable lists are unresolved, not verified not-offered. Verify semester/section/group and examination data, assessment/syllabus, prerequisites and joint/variant rules with the normal release gates.

## Ingestion issue: literal visibility flag

The [public official frontend bundle](https://front.tochniot.tau.ac.il/react_components.bundle.js) renders a course if hidekurs != "1"; the current program parser filters **any non-empty string** (including "0"). The early-window builder already applies the literal "1" condition. Across these 11 pathways the flag-only comparison drops 486 course-ID/pathway memberships (not 486 unique university courses). Highest losses are BME+biology/neuroscience 176, BME Music-Tech 62 and IE Music-Tech 56. A targeted parser regression is necessary before generating these boards; do not blindly regenerate published boards. The counts exclude canceled rows, are across the raw tree, and are not full parsed graduation/semester sections.

Overlap uses exact 2027 mandatory/category IDs from ME, EE, IE and CS specs on main 4167109697231abc72c9108cd00e72dc197095d1. BME and materials reference review-only specs at 3c27a5df96804874672ed261d0309fe9b2dcf6aa (not present on main at this inventory checkpoint). This is a prioritization metric, not current live feature coverage. General-requirement pools are excluded to avoid inflating overlap.

## Scope of public reads

One complete current faculty index, one keyword index; five group general-explanation queries; one exact current handbook+schedule+summary request per 16 member/variant TCIDs. The public index and group responses resolve membership; both member body hashes match within each group, and the manifest stores the observed returned canonical identities. No course-level bulk scraping, old-year substitution, protected student data, paid inference, production database or release changes.
