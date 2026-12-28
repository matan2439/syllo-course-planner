# Portable institution / program / board identity contract (offline)

The registry ID stays logical: existing TAU `mechanical_engineering_2027`;
namespaced `alpha:engineering_2027`. For early windows the same prefix is
retained, e.g. `alpha:engineering_years_1_2_2027`. Database program key
retains the prefix with the year separate (not a migration).

The shared TS/Python contract maps existing TAU paths byte-for-byte unchanged,
and a namespaced board to `data/boards/by-institution/i-alpha/engineering_2027.json`.
No colon in names, no path traversal, separate namespace directories even
when base program and numbered courses collide. The early board follows the
same contract; the legacy semester-board artifact has a matching scoped
directory. Test vectors in tests/fixtures/program_identity_contract.json
pin both languages to the same layout.

A namespaced snapshot carries
`metadata.catalog_scope = {institution_id, program_id, board_id}`. The internal
offline reader verifies all three against the requested identity, and never
falls back to another institution or main/early board. A two-institution
synthetic test feeds exact snapshots into the real generic constraint model:
same course number, different names, hours, semester offering, prerequisites,
syllabus and degree quota/caps. Swapping files or using an absent scope fails.

**Release boundary:** the catalog/session database is not yet institution
scoped. Existing runtime APIs and TAU builder intentionally refuse namespaced
IDs rather than silently query TAU facts or serve another catalog. This PR
does not expose any new program; the internal artifact reader is not a
public authorization gate. The generic offline snapshot proof is not the full
official-source ingestion, enrollment, repository, AI or workspace workflow.

Next: institution-scoped facts/offerings/prerequisites, separate source
adapters and exact cross-institution FK/migration rehearsal; then complete
request/session/schema and repository scope end to end before publication.


### Picker and academic source boundaries

The institution picker may list a configured, active institution's published
registry entry as **unavailable**; registry visibility is distinct from a
servable board or an enabled academic source. This preserves the configured
picker without exposing foreign board artifacts.

The existing timetable and official exam adapters are TAU-only. New scoped
timetable requests carry their program ID; the previous unscoped public
TAU timetable request shape remains backwards compatible. Explicit foreign,
unknown or malformed IDs fail before querying an upstream provider. The
UI refuses unsupported programs, displays an unavailable-source status and
unmounts previous timetable data on program change. The exam panel and client
likewise reject unsupported scope before querying or accepting TAU dates.
Synthetic alpha/beta regression cases use the same numbered courses, cover
both provider modes and switch schools with a pending TAU response. This
does not implement term mapping or actual providers for another institution.
