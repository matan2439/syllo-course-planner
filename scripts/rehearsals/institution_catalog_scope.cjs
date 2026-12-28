#!/usr/bin/env node
'use strict';
// A local-only rehearsal. Never accepts a connection URL, database file or credentials.
// Run from the repository root: node scripts/rehearsals/institution_catalog_scope.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const ROOT_MIGRATION = 'alembic/versions/a1b2c3d4e5f6_initial_schema.py';
const BOARD_MIGRATION = 'alembic/versions/b2c3d4e5f6a7_add_board_json.py';
const migration = "-- OFFLINE REHEARSAL ONLY. This is NOT an Alembic or hosted migration.\n-- Run only inside the PGlite harness below, built from the committed legacy DDL.\nCREATE TABLE catalog_institutions (\n  institution_id TEXT PRIMARY KEY CHECK(institution_id ~ '^[a-z][a-z0-9_]*$')\n);\nINSERT INTO catalog_institutions VALUES ('tau');\n\n-- Existing rows are historically TAU. No default may remain after backfill.\nALTER TABLE programs ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE programs ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE program_versions ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE program_versions ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE courses ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE courses ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE course_offerings ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE course_offerings ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE course_groups ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE course_groups ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE prerequisites ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE prerequisites ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE program_courses ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE program_courses ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE grade_stats ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE grade_stats ALTER COLUMN institution_id DROP DEFAULT;\nALTER TABLE syllabus_sources ADD COLUMN institution_id TEXT NOT NULL DEFAULT 'tau' REFERENCES catalog_institutions(institution_id);\nALTER TABLE syllabus_sources ALTER COLUMN institution_id DROP DEFAULT;\n-- Keep global program IDs for current board compatibility. Non-TAU uses the\n-- logical namespace already proposed by the registry/board identity contract.\nALTER TABLE programs ADD CONSTRAINT programs_foreign_namespace_check\n  CHECK (institution_id = 'tau' OR left(program_id, length(institution_id)+1)=institution_id||':');\nALTER TABLE programs ADD CONSTRAINT programs_institution_program_key UNIQUE(institution_id,program_id);\nALTER TABLE program_versions ADD CONSTRAINT versions_institution_program_fkey\n  FOREIGN KEY(institution_id,program_id) REFERENCES programs(institution_id,program_id);\nALTER TABLE program_versions ADD CONSTRAINT versions_institution_id_key UNIQUE(institution_id,id);\n\n-- The initial schema has one FK directly referencing courses(course_id).\n-- Replace it before dropping the global unique constraint; don't use CASCADE.\nALTER TABLE course_offerings DROP CONSTRAINT course_offerings_course_id_fkey;\nALTER TABLE courses ADD CONSTRAINT courses_institution_course_key UNIQUE(institution_id,course_id);\nALTER TABLE courses DROP CONSTRAINT courses_course_id_key;\n\nALTER TABLE course_offerings DROP CONSTRAINT course_offerings_course_id_year_semester_key;\nALTER TABLE course_offerings ADD CONSTRAINT offerings_institution_course_term_key UNIQUE(institution_id,course_id,year,semester);\nALTER TABLE course_offerings ADD CONSTRAINT offerings_institution_course_fkey\n  FOREIGN KEY(institution_id,course_id) REFERENCES courses(institution_id,course_id);\n\nALTER TABLE course_groups DROP CONSTRAINT course_groups_course_id_year_semester_group_number_key;\nALTER TABLE course_groups ADD CONSTRAINT groups_institution_course_term_key UNIQUE(institution_id,course_id,year,semester,group_number);\n-- Original textual dependencies did not have FKs; don't delete old unresolved\n-- records or fabricate course rows. NOT VALID enforces all future writes; every\n-- such constraint MUST pass explicit legacy reconciliation/VALIDATE before release.\nALTER TABLE course_groups ADD CONSTRAINT groups_institution_course_fkey\n  FOREIGN KEY(institution_id,course_id) REFERENCES courses(institution_id,course_id) NOT VALID;\n\nALTER TABLE prerequisites DROP CONSTRAINT prerequisites_course_id_prerequisite_course_id_key;\nALTER TABLE prerequisites ADD CONSTRAINT prerequisites_institution_edge_key UNIQUE(institution_id,course_id,prerequisite_course_id);\nALTER TABLE prerequisites ADD CONSTRAINT prerequisites_institution_course_fkey\n  FOREIGN KEY(institution_id,course_id) REFERENCES courses(institution_id,course_id) NOT VALID;\nALTER TABLE prerequisites ADD CONSTRAINT prerequisites_institution_target_fkey\n  FOREIGN KEY(institution_id,prerequisite_course_id) REFERENCES courses(institution_id,course_id) NOT VALID;\n\nALTER TABLE syllabus_sources ADD CONSTRAINT syllabus_institution_course_fkey\n  FOREIGN KEY(institution_id,course_id) REFERENCES courses(institution_id,course_id) NOT VALID;\nALTER TABLE grade_stats ADD CONSTRAINT grade_institution_course_fkey\n  FOREIGN KEY(institution_id,course_id) REFERENCES courses(institution_id,course_id) NOT VALID;\n\nALTER TABLE program_courses ADD CONSTRAINT program_courses_institution_course_fkey\n  FOREIGN KEY(institution_id,course_id) REFERENCES courses(institution_id,course_id) NOT VALID;\nALTER TABLE program_courses ADD CONSTRAINT program_courses_institution_version_fkey\n  FOREIGN KEY(institution_id,program_version_id) REFERENCES program_versions(institution_id,id);\n\n-- New scoped join paths; existing unscoped indexes stay until read paths migrate.\nCREATE INDEX prereq_institution_target_idx ON prerequisites(institution_id,prerequisite_course_id);\nCREATE INDEX syllabus_institution_course_idx ON syllabus_sources(institution_id,course_id,is_active);\nCREATE INDEX grades_institution_course_year_idx ON grade_stats(institution_id,course_id,year DESC);\nCREATE INDEX program_courses_institution_course_idx ON program_courses(institution_id,course_id);\n";
const tables = ['programs', 'program_versions', 'courses', 'course_offerings',
                'course_groups', 'prerequisites', 'program_courses', 'grade_stats', 'syllabus_sources'];
const validations = [
  ['course_groups','groups_institution_course_fkey'],
  ['prerequisites','prerequisites_institution_course_fkey'],
  ['prerequisites','prerequisites_institution_target_fkey'],
  ['syllabus_sources','syllabus_institution_course_fkey'],
  ['grade_stats','grade_institution_course_fkey'],
  ['program_courses','program_courses_institution_course_fkey'],
];
const identifier = '0542-4220';
const tauSyllabus = 'https://ims.tau.ac.il/tal/kr/search_l.aspx?course_num=05424220&year=2026';
const board = { catalog: 'synthetic TAU board', courses: [identifier] };
const initialSql = readFileSync(ROOT_MIGRATION, 'utf8').split('def downgrade()')[0].match(/op\.execute\("""([\s\S]*?)"""\)/)?.[1];
const boardSql = readFileSync(BOARD_MIGRATION, 'utf8').split('def downgrade()')[0].match(/op\.execute\("([^"]+)"\)/)?.[1];
assert.ok(initialSql && boardSql && boardSql.includes('ADD COLUMN board_json'), 'Committed Alembic DDL changed; review the rehearsal instead of using a toy schema');

async function fixture(withOrphan) {
  const db = new PGlite(); // In-memory WASM PostgreSQL. No hosted service.
  await db.exec(initialSql);
  await db.exec(boardSql);
  await db.query("INSERT INTO programs(program_id,name_he) VALUES ('mechanical_engineering','Synthetic TAU')");
  await db.query("INSERT INTO program_versions(program_id,academic_year,board_json) VALUES ('mechanical_engineering',2027,$1::jsonb)", [JSON.stringify(board)]);
  await db.query("INSERT INTO courses(course_id,name_he,weekly_hours,syllabus_links) VALUES ($1,'Synthetic TAU course',4,$2::jsonb),('0599-1001','TAU prereq',3,'[]')", [identifier, JSON.stringify([tauSyllabus])]);
  await db.query("INSERT INTO course_offerings(course_id,year,semester) VALUES ($1,2026,'A')",[identifier]);
  await db.query("INSERT INTO course_groups(course_id,year,semester,group_number,syllabus_url) VALUES ($1,2026,'A','01',$2)",[identifier,tauSyllabus]);
  await db.query("INSERT INTO prerequisites(course_id,prerequisite_course_id,source) VALUES ($1,'0599-1001','synthetic')",[identifier]);
  await db.query("INSERT INTO syllabus_sources(course_id,year,semester,group_number,url) VALUES ($1,2026,'A','01',$2)",[identifier,tauSyllabus]);
  await db.query("INSERT INTO grade_stats(course_id,year,average_grade,source_name,source_url) VALUES ($1,2026,80,'synthetic',$2)",[identifier,tauSyllabus]);
  await db.query("INSERT INTO program_courses(program_version_id,course_id,category_id) SELECT id,$1,'required' FROM program_versions WHERE program_id='mechanical_engineering'",[identifier]);
  if (withOrphan) await db.query("INSERT INTO prerequisites(course_id,prerequisite_course_id,source) VALUES ($1,'0000-9999','legacy unresolved')",[identifier]);
  return db;
}

async function snapshot(db) {
  const rows = {};
  for (const t of tables) rows[t] = (await db.query('SELECT to_jsonb(x)-\'institution_id\' AS row FROM '+t+' x ORDER BY id')).rows;
  return rows;
}
async function schemaSnapshot(db) {
  return (await db.query("SELECT conname,convalidated,pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY conname")).rows;
}
async function scopedLookup(db, institution, course) {
  const sql = `SELECT c.id, c.course_id, c.name_he, c.weekly_hours,
    (SELECT jsonb_agg(o.semester ORDER BY o.semester) FROM course_offerings o WHERE o.institution_id=c.institution_id AND o.course_id=c.course_id) AS semesters,
    (SELECT jsonb_agg(p.prerequisite_course_id ORDER BY p.prerequisite_course_id) FROM prerequisites p WHERE p.institution_id=c.institution_id AND p.course_id=c.course_id) AS prerequisites,
    (SELECT jsonb_agg(s.url ORDER BY s.url) FROM syllabus_sources s WHERE s.institution_id=c.institution_id AND s.course_id=c.course_id) AS urls,
    (SELECT jsonb_agg(g.average_grade ORDER BY g.average_grade) FROM grade_stats g WHERE g.institution_id=c.institution_id AND g.course_id=c.course_id) AS grades
    FROM courses c WHERE c.institution_id=$1 AND c.course_id=$2`;
  return (await db.query(sql,[institution,course])).rows;
}
function mustFail(db, query, params, code) {
  return assert.rejects(db.query(query,params), e=>e.code===code, query+' must be rejected by PostgreSQL ('+code+')');
}

test('actual legacy offering FK blocks removing global course uniqueness; rehearsal transaction rolls back and repeats', async () => {
  const db=await fixture(true);
  try {
    const original = await snapshot(db), schema=await schemaSnapshot(db);
    await mustFail(db,'ALTER TABLE courses DROP CONSTRAINT courses_course_id_key', [], '2BP01');
    // Includes exact row identity, original URLs, board document, dependent constraints.
    for(let i=0;i<2;i++){
      await db.exec('BEGIN');
      try {
        await db.exec(migration);
        assert.deepEqual(await snapshot(db),original);
        const scoped = await scopedLookup(db,'tau',identifier);
        assert.equal(scoped[0].id, original.courses.find(x=>x.row.course_id===identifier).row.id);
        assert.deepEqual(scoped[0].urls,[tauSyllabus]);
      } finally { await db.exec('ROLLBACK'); }
      assert.deepEqual(await snapshot(db),original);
      assert.deepEqual(await schemaSnapshot(db),schema);
    }
  } finally { await db.close(); }
});

test('scope-preserving copy, explicit institution, repeated writes, distinct lookups, dependent FKs reject cross-institution links', async () => {
  const db=await fixture(false);
  try {
    const original=await snapshot(db);
    await db.exec(migration);
    assert.deepEqual(await snapshot(db),original);
    for(const [table, constraint] of validations) await db.exec('ALTER TABLE '+table+' VALIDATE CONSTRAINT '+constraint);
    await db.query("INSERT INTO catalog_institutions VALUES ('other')");
    await db.query("INSERT INTO courses(institution_id,course_id,name_he,weekly_hours) VALUES ('other',$1,'Synthetic other course',8),('other','0599-2001','Other prereq',5)",[identifier]);
    await db.query("INSERT INTO course_offerings(institution_id,course_id,year,semester) VALUES ('other',$1,2026,'A'),('other',$1,2026,'B')",[identifier]);
    await db.query("INSERT INTO course_groups(institution_id,course_id,year,semester,group_number,syllabus_url) VALUES ('other',$1,2026,'A','01','https://other.invalid/section')",[identifier]);
    await db.query("INSERT INTO prerequisites(institution_id,course_id,prerequisite_course_id) VALUES ('other',$1,'0599-2001')",[identifier]);
    await db.query("INSERT INTO syllabus_sources(institution_id,course_id,url) VALUES ('other',$1,'https://other.invalid/course')",[identifier]);
    await db.query("INSERT INTO grade_stats(institution_id,course_id,average_grade,source_name) VALUES ('other',$1,90,'synthetic')",[identifier]);
    await db.query("INSERT INTO programs(institution_id,program_id) VALUES ('other','other:mechanical_engineering')");
    await db.query("INSERT INTO program_versions(institution_id,program_id,academic_year) VALUES ('other','other:mechanical_engineering',2027)");
    await db.query("INSERT INTO program_courses(institution_id,program_version_id,course_id,category_id) SELECT 'other',id,$1,'elective' FROM program_versions WHERE program_id='other:mechanical_engineering'",[identifier]);

    const tauRows=await scopedLookup(db,'tau',identifier), otherRows=await scopedLookup(db,'other',identifier);
    assert.notEqual(tauRows[0].id,otherRows[0].id);
    assert.equal(tauRows[0].name_he,'Synthetic TAU course');
    assert.equal(otherRows[0].name_he,'Synthetic other course');
    assert.equal(tauRows[0].weekly_hours,4); assert.equal(otherRows[0].weekly_hours,8);
    assert.deepEqual(tauRows[0].semesters,['A']); assert.deepEqual(otherRows[0].semesters,['A','B']);
    assert.deepEqual(tauRows[0].prerequisites,['0599-1001']); assert.deepEqual(otherRows[0].prerequisites,['0599-2001']);
    assert.deepEqual(tauRows[0].urls,[tauSyllabus]); assert.deepEqual(otherRows[0].urls,['https://other.invalid/course']);
    assert.deepEqual(tauRows[0].grades,[80]); assert.deepEqual(otherRows[0].grades,[90]);
    assert.deepEqual(await scopedLookup(db,'other','0599-1001'),[]);
    assert.deepEqual(await scopedLookup(db,'tau','0599-2001'),[]);
    assert.deepEqual(await scopedLookup(db,'missing',identifier),[]);

    // Same scoped id overwrites only its existing row, retaining UUID.
    const otherId=otherRows[0].id;
    for(let i=0;i<2;i++) {
      await db.query("INSERT INTO courses(institution_id,course_id,name_he,weekly_hours) VALUES ('other',$1,'Other refreshed',8) ON CONFLICT (institution_id,course_id) DO UPDATE SET name_he=EXCLUDED.name_he",[identifier]);
      await db.query("INSERT INTO course_offerings(institution_id,course_id,year,semester) VALUES ('other',$1,2026,'B') ON CONFLICT (institution_id,course_id,year,semester) DO NOTHING",[identifier]);
      await db.query("INSERT INTO prerequisites(institution_id,course_id,prerequisite_course_id) VALUES ('other',$1,'0599-2001') ON CONFLICT (institution_id,course_id,prerequisite_course_id) DO NOTHING",[identifier]);
    }
    assert.deepEqual(await scopedLookup(db,'tau',identifier),tauRows);
    assert.deepEqual(await scopedLookup(db,'other',identifier),[{...otherRows[0],id:otherId,name_he:'Other refreshed'}]);
    // After foreign publication a flat UNIQUE cannot be restored: rollback is
    // only verified precommit or before duplicate namespaces are populated.
    await mustFail(db,'ALTER TABLE courses ADD UNIQUE(course_id)',[],'23505');
    await mustFail(db,"INSERT INTO courses(course_id) VALUES ('legacy-write')",[],'23502');
    await mustFail(db,"INSERT INTO courses(institution_id,course_id) VALUES ('not_registered','new-write')",[],'23503');
    await mustFail(db,"INSERT INTO courses(institution_id,course_id) VALUES ('other',$1)",[identifier],'23505');
    await mustFail(db,"INSERT INTO course_offerings(institution_id,course_id,year,semester) VALUES ('other','0599-1001',2026,'A')",[],'23503');
    await mustFail(db,"INSERT INTO course_offerings(institution_id,course_id,year,semester) VALUES ('tau',$1,2026,'A')",[identifier],'23505');
    await mustFail(db,"INSERT INTO course_groups(institution_id,course_id) VALUES ('other','0599-1001')",[],'23503');
    await mustFail(db,"INSERT INTO prerequisites(institution_id,course_id,prerequisite_course_id) VALUES ('other',$1,'0599-1001')",[identifier],'23503');
    await mustFail(db,"INSERT INTO prerequisites(institution_id,course_id,prerequisite_course_id) VALUES ('other','0599-1001','0599-2001')",[],'23503');
    await mustFail(db,"INSERT INTO syllabus_sources(institution_id,course_id,url) VALUES ('other','0599-1001','https://wrong.invalid')",[],'23503');
    await mustFail(db,"INSERT INTO grade_stats(institution_id,course_id,source_name) VALUES ('other','0599-1001','wrong')",[],'23503');
    await mustFail(db,"INSERT INTO programs(institution_id,program_id) VALUES ('other','unprefixed')",[],'23514');
    await mustFail(db,"INSERT INTO program_versions(institution_id,program_id,academic_year) VALUES ('other','mechanical_engineering',2028)",[],'23503');
    await mustFail(db,"INSERT INTO program_courses(institution_id,program_version_id,course_id) SELECT 'other',id,'0599-2001' FROM program_versions WHERE program_id='mechanical_engineering'",[],'23503');
    await mustFail(db,"INSERT INTO program_courses(institution_id,program_version_id,course_id) SELECT 'other',id,'0599-1001' FROM program_versions WHERE program_id='other:mechanical_engineering'",[],'23503');
    // Don't implicitly transfer legacy catalog identity or delete referenced courses.
    await mustFail(db,"UPDATE courses SET institution_id='other' WHERE institution_id='tau' AND course_id='0599-1001'",[],'23503');
    await mustFail(db,"DELETE FROM courses WHERE institution_id='tau' AND course_id=$1",[identifier],'23503');

    assert.deepEqual((await db.query("SELECT board_json FROM program_versions WHERE program_id='mechanical_engineering'")).rows,[{board_json:board}]);
    const migrated=await snapshot(db), migratedSchema=await schemaSnapshot(db);
    await db.exec('BEGIN');
    try { await assert.rejects(db.exec(migration), e=>e.code==='42P07'); }
    finally { await db.exec('ROLLBACK'); }
    assert.deepEqual(await snapshot(db),migrated);
    assert.deepEqual(await schemaSnapshot(db),migratedSchema);
  } finally { await db.close(); }
});

test('old unresolved references preserved; validation is a release blocker, not a fabricated course or silent drop', async()=>{
  const db=await fixture(true);
  try {
    const original=await snapshot(db);
    await db.exec(migration);
    assert.deepEqual(await snapshot(db),original);
    const unresolved=await db.query(`SELECT p.id,p.course_id,p.prerequisite_course_id
      FROM prerequisites p LEFT JOIN courses c
      ON c.institution_id=p.institution_id AND c.course_id=p.prerequisite_course_id
      WHERE c.id IS NULL`);
    assert.equal(unresolved.rows.length,1);
    assert.equal(unresolved.rows[0].prerequisite_course_id,'0000-9999');
    await mustFail(db,'ALTER TABLE prerequisites VALIDATE CONSTRAINT prerequisites_institution_target_fkey',[],'23503');
    await mustFail(db,"INSERT INTO prerequisites(institution_id,course_id,prerequisite_course_id) VALUES ('tau',$1,'0000-9998')",[identifier],'23503');
    assert.equal((await db.query("SELECT convalidated FROM pg_constraint WHERE conname='prerequisites_institution_target_fkey'")).rows[0].convalidated,false);
  } finally { await db.close(); }
});
