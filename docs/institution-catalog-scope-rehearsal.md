# Offline institution catalog schema rehearsal

**Draft architecture evidence only. This is not an executable hosted migration and is not a publication/rollout prerequisite that has already been satisfied.** Run from repository root after `npm ci`:

```sh
node scripts/rehearsals/institution_catalog_scope.cjs
```

The harness instantiates fresh in-memory PGlite only. It accepts no database URL, credentials or persisted path. It extracts and executes the original committed Alembic `a1b2c3d4e5f6_initial_schema.py` upgrade and `b2c3d4e5f6a7_add_board_json.py` upgrade, then creates synthetic records. It never touches a hosted database, actual student data, Alembic migration history or the canonical board files. No new dependency or production route.

## Proposed boundary, tested against the committed schema

- A course's natural key becomes **(institution_id, course_id)**; the UUID, displayed course ID, historical syllabus URL, grade records and board JSON remain unchanged. The existing globally unique course ID constraint cannot simply be dropped: the real offering FK rejects that with SQLSTATE 2BP01. The rehearsal replaces that FK explicitly, without CASCADE, and preserves the offering UUIDs.
- Offerings, groups and prerequisite edges receive scoped uniqueness. Both ends of every new prerequisite edge reference the same institution. Syllabus/grade/group records and program-course membership also reference scoped courses. Program membership must agree with its program version's institution. Global program IDs remain unique so legacy TAU identifiers continue to work; non-TAU program IDs require their own logical namespace.
- The initial schema allowed unresolved textual course references in several dependent tables. Existing fixture rows are backfilled to TAU, not parsed, renamed, deleted, or assigned fabricated catalog parents. New scoped FKs on those legacy textual relations use `NOT VALID`: new writes are checked, existing unresolved references survive. All such constraints must be reconciled and validated before any actual release; the test demonstrates a lingering orphan blocks validation. No institution defaults remain: any updated writer must supply scope explicitly.
- Example read predicate and subqueries in the harness match the institution on every join. There is no fallback to a TAU course with the same number. Composite indexes are proposed for scoped reverse prerequisites, source, grade and program membership lookups.

## Evidence

Three integration tests against PostgreSQL-compatible PGlite 0.5.8 (full initial catalog schema + board revision, not miniature stand-in tables):

1. Reproduces the global-course FK blocker. Migration runs in a transaction twice, rolls back, and restores exact original row snapshots and constraint definitions.
2. Seeds two institutions with the same number, overlapping offering term and group number, but different facts, prerequisites, sources, grade and category identity. Scoped reads remain independent; repeated upserts retain UUIDs and do not modify TAU. Explicit rejection tests cover missing/unknown institution, duplicate scoped ID, cross-scope dependent rows, wrong program version, delete/transfer of referenced course, and a flat-unique downgrade after colliding IDs. A rejected migration re-run restores the entire migrated snapshot.
3. Preserves a synthetic legacy unresolved edge; scoped joins report it and constraint validation fails closed. A new unresolved edge is rejected.

## Remaining release gates

The test does **not** warrant creating or applying a production migration. The only source schema was the committed Alembic revision, not an inspected current hosted database. Any old rows must be proven TAU (or explicitly assigned before backfill); inventory actual FK/index/trigger and permissions drift, count and resolve all historical orphans with source evidence, and verify all foreign keys. Define policy/RLS/access review if tables are exposed via Supabase. No new institution has been enrolled or published.

Existing seed and application code still uses globally scoped conflict targets and reads (e.g. `_upsert_courses`, `_upsert_course_offerings`, `_upsert_prerequisites` in `app/pipeline/seed_postgres.py`). Update **every** writer, query/join, cache key, source/grade snapshot and SQLite importer; do not change default scope or allow foreign requests prematurely. `user_completed_courses`, `plan_courses`, `course_overrides`, planner/session/workspace state and course-note identifiers remain unscoped in this rehearsal and require their own reviewed migration and consent/data-retention safeguards. Integrate with the registry/board identity drafts and build full two-institution import → repository/board → assistant/planner → saved workspace tests before publication. Real adapter sources must be verified, not invented. Assess actual FK/index cost and backup/rollback on staging with authorization. After cross-institution duplicates exist, restoring the single global unique key is not a valid rollback; a rollback plan must account for isolation and data retention rather than dropping those records.
