import { readFileSync } from 'fs';
import { join } from 'path';
import { PGlite } from '@electric-sql/pglite';
import { nextRecord, type BoardRecord } from '../../api/ai/board_repository';
import { windowBoardId } from '../../shared/planner/window_board';
import { REVIEW_SCHEMA, reviewAdmit, type ReviewAdmission } from './helpers/degree_claim_review';

jest.setTimeout(30_000);
const DEGREE = 'biomedical_engineering_2027';
const EARLY = windowBoardId(DEGREE, 1);
const ME = 'mechanical_engineering_2027';
const ME_EARLY = windowBoardId(ME, 1);
const LAB = '0555-2910';
const S4 = 'year_2_semester_b';
const S5 = 'year_3_semester_a';
const FOUR = ['year_1_semester_a', 'year_1_semester_b', 'year_2_semester_a', S4];
const LATE = [S5, 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b'];

let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(REVIEW_SCHEMA);
  for (const institution of ['tau', 'synthetic_other_institution']) {
    await pg.query('INSERT INTO review_degree_windows VALUES ($1,$2,$3,$4),($1,$2,$5,$6)',
      [institution, DEGREE, EARLY, FOUR, DEGREE, LATE]);
    await pg.query('INSERT INTO review_repeat_policy VALUES ($1,$2,$3,$4),($1,$2,$5,$6)',
      [institution, DEGREE, LAB, 'single_voluntary_elective', '0000-0001', 'annual']);
  }
  await pg.query('INSERT INTO review_degree_windows VALUES ($1,$2,$3,$4),($1,$2,$5,$6)',
    ['tau', ME, ME_EARLY, FOUR, ME, LATE]);
  await pg.query('INSERT INTO review_repeat_policy VALUES ($1,$2,$3,$4)',
    ['tau', ME, '0542-2500', 'compulsory_alternative']);
});
afterAll(async () => { await pg?.close(); });

const request = (ownerId: string, overrides: Partial<ReviewAdmission> = {}): ReviewAdmission => ({
  ownerId, institution: 'tau', degreeId: DEGREE, windowId: EARLY, courseId: LAB,
  semesterId: S4, expectedStatusRevision: 1, expectedVersion: null,
  proposalId: 'proposal-1', candidateId: 'candidate-1', idempotencyKey: 'key-1',
  ...overrides,
});

async function seedStatus(ownerId: string, institution = 'tau', degreeId = DEGREE,
                          verified = true, placements = [
                            { courseId: LAB, semesterId: S4 },
                            { courseId: LAB, semesterId: S5 },
                          ]) {
  await pg.query('INSERT INTO review_degree_status VALUES ($1,$2,$3,1,$4,$5::text::jsonb)',
    [ownerId, institution, degreeId, verified, JSON.stringify(placements)]);
}

async function seedBoard(i: ReviewAdmission, courseId: string): Promise<BoardRecord> {
  const transition = nextRecord(undefined, {
    ownerId: i.ownerId, programId: i.windowId, expectedVersion: null,
    semesters: [{ semesterId: i.semesterId, courseIds: [courseId] }],
    proposalId: 'historical-proposal', candidateId: 'historical-candidate', idempotencyKey: 'historical-key',
  }, 1_700_000_000_000);
  if (!transition.result.ok || !transition.record) throw new Error('fixture CAS failed');
  await pg.query('INSERT INTO review_window_boards VALUES ($1,$2,$3,$4,$5::text::jsonb)',
    [i.ownerId, i.institution, i.degreeId, i.windowId, JSON.stringify(transition.record)]);
  return transition.record;
}

async function snapshot(i: ReviewAdmission) {
  const scope = [i.ownerId, i.institution, i.degreeId];
  const boards = (await pg.query('SELECT window_id,board_record FROM review_window_boards WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 ORDER BY window_id', scope)).rows;
  const claims = (await pg.query('SELECT course_id,window_id,semester_id FROM review_elective_claims WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 ORDER BY course_id', scope)).rows;
  return { boards, claims };
}

test('exact current BME elective and ME alternative are independently source-scoped', () => {
  const bme = JSON.parse(readFileSync(join(__dirname, '../../data/degrees/tau/biomedical_engineering/2027/spec.json'), 'utf8'));
  const labRule = bme.course_rules.find((r: { rule_id: string }) => r.rule_id === 'bme-creative-laboratory-early');
  expect(labRule).toMatchObject({
    course_ids: [LAB], enforced_by: 'none',
    params: { max_degree_elective_count: 1, verified_prerequisite_course_id: '0509-1820' },
  });
  const me = JSON.parse(readFileSync(join(__dirname, '../../data/degrees/tau/mechanical_engineering/2027/spec.json'), 'utf8'));
  expect(me.course_rules.find((r: { rule_id: string }) => r.rule_id === 'window-0542-2500')).toMatchObject({
    course_ids: ['0542-2500'], params: { semesters: [4, 5] },
  });
});

test('two simultaneous early/main admissions have one winner and one elective claim', async () => {
  const first = request('synthetic-race');
  await seedStatus(first.ownerId);
  const second = { ...first, windowId: DEGREE, semesterId: S5,
    proposalId: 'proposal-2', candidateId: 'candidate-2', idempotencyKey: 'key-2' };
  const results = await Promise.all([reviewAdmit(pg, first), reviewAdmit(pg, second)]);
  expect(results.filter(r => r.ok)).toHaveLength(1);
  expect(results.filter(r => !r.ok)).toEqual([{ ok: false, reason: 'already_claimed' }]);
  const winner = results[0].ok ? first : second;
  const result = results.find(r => r.ok);
  expect(result).toMatchObject({ ok: true, board: { version: 'bv_1', programId: winner.windowId } });
  const state = await snapshot(first);
  expect(state.claims).toEqual([{ course_id: LAB, window_id: winner.windowId, semester_id: winner.semesterId }]);
  expect(state.boards).toHaveLength(1);
  expect(await reviewAdmit(pg, winner)).toMatchObject({ ok: true, replayed: true, board: { version: 'bv_1' } });
  expect(await snapshot(first)).toEqual(state);
});

test('owner and institution isolate the identical course and canonical degree numbers', async () => {
  const a = request('synthetic-owner-a');
  const b = request('synthetic-owner-b');
  const c = request(a.ownerId, { institution: 'synthetic_other_institution' });
  await seedStatus(a.ownerId);
  await seedStatus(b.ownerId);
  await seedStatus(c.ownerId, c.institution);
  const results = await Promise.all([reviewAdmit(pg, a), reviewAdmit(pg, b), reviewAdmit(pg, c)]);
  expect(results.every(r => r.ok)).toBe(true);
  expect((await snapshot(a)).claims).toHaveLength(1);
  expect((await snapshot(b)).claims).toHaveLength(1);
  expect((await snapshot(c)).claims).toHaveLength(1);
});

test('rollback leaves neither projected claim nor board/version behind', async () => {
  const i = request('synthetic-rollback');
  await seedStatus(i.ownerId);
  await expect(reviewAdmit(pg, i, { failAfterClaim: true })).rejects.toThrow('synthetic failure');
  expect(await snapshot(i)).toEqual({ boards: [], claims: [] });
  expect(await reviewAdmit(pg, { ...i, windowId: DEGREE, semesterId: S5 })).toMatchObject({
    ok: true, board: { version: 'bv_1', programId: DEGREE },
  });
  expect((await snapshot(i)).claims).toHaveLength(1);
});

test('stale board/status versions, unknown status, or unverified prerequisites fail closed', async () => {
  const i = request('synthetic-stale');
  await seedStatus(i.ownerId);
  const existing = await seedBoard(i, '1234-5678');
  const before = await snapshot(i);
  expect(await reviewAdmit(pg, i)).toEqual({ ok: false, reason: 'BOARD_VERSION_CONFLICT' });
  expect(await reviewAdmit(pg, { ...i, expectedStatusRevision: 0 })).toEqual({ ok: false, reason: 'status_stale' });
  expect(await reviewAdmit(pg, { ...i, semesterId: 'year_1_semester_a' })).toEqual({ ok: false, reason: 'placement_unverified' });
  expect(await snapshot(i)).toEqual(before);
  expect(await reviewAdmit(pg, { ...i, expectedVersion: existing.board.version })).toMatchObject({
    ok: true, board: { version: 'bv_2', semesters: [{ semesterId: S4, courseIds: [LAB, '1234-5678'] }] },
  });
  const unknown = request('synthetic-unknown');
  const unverified = request('synthetic-unverified');
  await seedStatus(unverified.ownerId, 'tau', DEGREE, false);
  for (const candidate of [unknown, unverified]) {
    expect(await reviewAdmit(pg, candidate)).toEqual({ ok: false, reason: 'status_uncertain' });
    expect(await snapshot(candidate)).toEqual({ boards: [], claims: [] });
  }
});

test('historical duplication or an unindexed placement is preserved and flagged, not normalized away', async () => {
  for (const duplicate of [true, false]) {
    const i = request(duplicate ? 'synthetic-historical-duplicate' : 'synthetic-historical-single');
    await seedStatus(i.ownerId);
    const early = await seedBoard(i, LAB);
    if (duplicate) await seedBoard({ ...i, windowId: DEGREE, semesterId: S5 }, LAB);
    const before = await snapshot(i);
    expect(await reviewAdmit(pg, { ...i, expectedVersion: early.board.version }))
      .toEqual({ ok: false, reason: 'historical_reconciliation_required' });
    expect(await snapshot(i)).toEqual(before);
    expect(before.boards).toHaveLength(duplicate ? 2 : 1);
    expect(before.claims).toEqual([]);
  }
});

test('ME compulsory alternatives and annual spans are not passed through a single-voluntary-course guard', async () => {
  const me = request('synthetic-me-historical', {
    degreeId: ME, windowId: ME_EARLY, courseId: '0542-2500',
  });
  await seedStatus(me.ownerId, 'tau', ME, true, [
    { courseId: me.courseId, semesterId: S4 }, { courseId: me.courseId, semesterId: S5 },
  ]);
  await seedBoard(me, me.courseId);
  await seedBoard({ ...me, windowId: ME, semesterId: S5 }, me.courseId);
  const before = await snapshot(me);
  expect(await reviewAdmit(pg, me)).toEqual({ ok: false, reason: 'separate_rule_required' });
  expect(await snapshot(me)).toEqual(before);
  const annual = request('synthetic-annual', { courseId: '0000-0001' });
  await seedStatus(annual.ownerId, 'tau', DEGREE, true, [{ courseId: annual.courseId, semesterId: S4 }]);
  expect(await reviewAdmit(pg, annual)).toEqual({ ok: false, reason: 'separate_rule_required' });
  expect(await snapshot(annual)).toEqual({ boards: [], claims: [] });
});
