/** Disposable, synthetic independent-session PostgreSQL rehearsal only.
 * This suite refuses any non-explicit local service/database target.
 */
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { nextRecord } from '../../api/ai/board_repository';
import { windowBoardId } from '../../shared/planner/window_board';
import {
  REVIEW_SCHEMA, reviewAdmit,
  type ReviewAdmission, type ReviewDatabase, type ReviewTransaction,
} from './helpers/degree_claim_review';

const url = process.env.BME_REVIEW_PG_URL;
const active = process.env.BME_REVIEW_PG_DISPOSABLE === '1';
const describeReal = active ? describe : describe.skip;

function verifyDisposableUrl(raw: string | undefined): string {
  if (!raw) throw new Error('Explicit disposable PostgreSQL URL required');
  const parsed = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)
      || !['127.0.0.1', 'localhost'].includes(parsed.hostname)
      || parsed.username !== 'review' || parsed.pathname !== '/bme_degree_claim_review'
      || parsed.search || parsed.hash) {
    throw new Error('Refusing any non-disposable local review PostgreSQL target');
  }
  return raw;
}

type Sql = ReturnType<typeof postgres>;
function adapter(sql: Sql): ReviewDatabase {
  return {
    transaction: async <T>(fn: (tx: ReviewTransaction) => Promise<T>): Promise<T> => {
      // The same reviewAdmit code and synthetic schema used by #305. Each
      // instance has its own PostgreSQL backend, not a shared PGlite queue.
      const result = await sql.begin(async tx => fn({
        query: async <R>(statement: string, parameters: unknown[] = []) => ({
          rows: [...await tx.unsafe(statement, parameters as never[])] as R[],
        }),
      }));
      return result as T;
    },
  };
}

const D = 'biomedical_engineering_2027';
const E = windowBoardId(D, 1);
const LAB = '0555-2910';
const S4 = 'year_2_semester_b';
const S5 = 'year_3_semester_a';
const scope = (i: ReviewAdmission) => [i.ownerId, i.institution, i.degreeId];
const request = (ownerId: string, overrides: Partial<ReviewAdmission> = {}): ReviewAdmission => ({
  ownerId, institution: 'tau', degreeId: D, windowId: E, courseId: LAB,
  semesterId: S4, expectedStatusRevision: 1, expectedVersion: null,
  proposalId: 'proposal-first', candidateId: 'candidate-first', idempotencyKey: 'key-first',
  ...overrides,
});
const later = (i: ReviewAdmission): ReviewAdmission => ({
  ...i, windowId: D, semesterId: S5, proposalId: 'proposal-second',
  candidateId: 'candidate-second', idempotencyKey: 'key-second',
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}

describeReal('bme canonical elective claim — independent disposable PostgreSQL backends', () => {
  jest.setTimeout(40_000);
  const schema = 'review_' + randomUUID().replace(/-/g, '');
  let a: Sql, b: Sql, observer: Sql;
  let pidA: number, pidB: number, pidObserver: number;

  beforeAll(async () => {
    const connection = verifyDisposableUrl(url);
    a = postgres(connection, { max: 1, connect_timeout: 5 });
    b = postgres(connection, { max: 1, connect_timeout: 5 });
    observer = postgres(connection, { max: 1, connect_timeout: 5 });
    await observer.unsafe(`CREATE SCHEMA ${schema}`);
    for (const sql of [a, b, observer]) {
      await sql.unsafe(`SET search_path TO ${schema}`);
      await sql.unsafe("SET statement_timeout = '15s'");
      await sql.unsafe("SET lock_timeout = '15s'");
    }
    await observer.unsafe(REVIEW_SCHEMA);
    [pidA, pidB, pidObserver] = await Promise.all([a, b, observer].map(async sql => {
      const [row] = await sql<{ pid: number; database: string; version: string }[]>`
        SELECT pg_backend_pid() AS pid, current_database() AS database, version() AS version
      `;
      expect(row.database).toBe('bme_degree_claim_review');
      expect(row.version).toMatch(/PostgreSQL 16\./);
      return row.pid;
    }));
    expect(new Set([pidA, pidB, pidObserver]).size).toBe(3);
    console.log('INDEPENDENT_BACKENDS', JSON.stringify({ pidA, pidB, pidObserver }));
    for (const institution of ['tau', 'synthetic_other_institution']) {
      await observer.unsafe(
        'INSERT INTO review_degree_windows VALUES ($1,$2,$3,ARRAY[$4::text,$5::text]),($1,$2,$6,ARRAY[$7::text])',
        [institution, D, E, 'year_1_semester_a', S4, D, S5]);
      await observer.unsafe('INSERT INTO review_repeat_policy VALUES ($1,$2,$3,$4)',
        [institution, D, LAB, 'single_voluntary_elective']);
    }
  });

  afterAll(async () => {
    // This generated schema is created solely by this test in the explicitly
    // disposable database. No production tables are addressed or deleted.
    if (observer) {
      try { await observer.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
      finally { await observer.end({ timeout: 5 }); }
    }
    if (a) await a.end({ timeout: 5 });
    if (b) await b.end({ timeout: 5 });
  });

  async function status(i: ReviewAdmission, verified = true) {
    await observer.unsafe('INSERT INTO review_degree_status VALUES ($1,$2,$3,1,$4,$5::text::jsonb)',
      [...scope(i), verified, JSON.stringify([{ courseId: LAB, semesterId: S4 }, { courseId: LAB, semesterId: S5 }])]);
    const [decoded] = await observer.unsafe<{ kind: string; eligible_placements: unknown }[]>(
      'SELECT jsonb_typeof(eligible_placements) AS kind, eligible_placements FROM review_degree_status WHERE owner_id=$1 AND institution=$2 AND degree_id=$3', scope(i));
    expect(decoded.kind).toBe('array');
    expect(Array.isArray(decoded.eligible_placements)).toBe(true);
  }

  async function state(i: ReviewAdmission) {
    const claims = await observer.unsafe('SELECT course_id,window_id,semester_id FROM review_elective_claims WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 ORDER BY course_id', scope(i));
    const boards = await observer.unsafe('SELECT window_id,board_record FROM review_window_boards WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 ORDER BY window_id', scope(i));
    return { claims: [...claims], boards: [...boards] };
  }

  async function waitForBlocking() {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const [row] = await observer<{ blockers: number[] }[]>`
        SELECT pg_blocking_pids(${pidB}) AS blockers
      `;
      if (row.blockers.includes(pidA)) {
        console.log('OBSERVED_SCOPE_LOCK_WAIT', JSON.stringify({ waiter: pidB, blockers: row.blockers }));
        return;
      }
      await new Promise(r => setTimeout(r, 30));
    }
    throw new Error('Separate backend never observed waiting on the canonical scope lock');
  }

  // Explicit barrier: A inserts the canonical claim while its transaction and
  // scope lock remain open; B then starts from an independently connected
  // backend. Observer must see B actually blocked by A before release.
  async function overlap(i: ReviewAdmission, rollback: boolean) {
    const reached = deferred(), release = deferred();
    const first = reviewAdmit(adapter(a), i, {
      afterClaim: async () => { reached.resolve(); await release.promise; },
      failAfterClaim: rollback,
    }).then(result => ({ result }), error => ({ error: String(error) }));
    let second: ReturnType<typeof reviewAdmit> | undefined;
    try {
      await Promise.race([
        reached.promise,
        first.then(outcome => { throw new Error('First request ended before overlap: ' + JSON.stringify(outcome)); }),
      ]);
      second = reviewAdmit(adapter(b), later(i));
      // Observe any early error without allowing an unhandled rejection while
      // still ensuring Promise.all below reports it.
      void second.catch(() => undefined);
      await waitForBlocking();
      release.resolve();
      return await Promise.all([first, second]);
    } finally {
      release.resolve();
      await Promise.allSettled(second ? [first, second] : [first]);
    }
  }

  test('two distinct backend sessions: actual lock wait then one early/main winner', async () => {
    const i = request('synthetic-real-commit');
    await status(i);
    const [first, second] = await overlap(i, false);
    expect(first).toMatchObject({ result: { ok: true, board: { version: 'bv_1', programId: E } } });
    expect(second).toEqual({ ok: false, reason: 'already_claimed' });
    const saved = await state(i);
    expect(saved.claims).toEqual([{ course_id: LAB, window_id: E, semester_id: S4 }]);
    expect(saved.boards).toHaveLength(1);
    expect(await reviewAdmit(adapter(b), i)).toMatchObject({ ok: true, replayed: true });
    expect(await state(i)).toEqual(saved);
    console.log('COMMIT_RACE', JSON.stringify({ winner: E, claims: saved.claims.length, boards: saved.boards.length }));
  });

  test('actual waiting contender wins after first backend rolls back inserted claim', async () => {
    const i = request('synthetic-real-rollback');
    await status(i);
    const [first, second] = await overlap(i, true);
    expect(first).toMatchObject({ error: expect.stringContaining('synthetic failure after canonical claim') });
    expect(second).toMatchObject({ ok: true, board: { version: 'bv_1', programId: D } });
    const saved = await state(i);
    expect(saved.claims).toEqual([{ course_id: LAB, window_id: D, semester_id: S5 }]);
    expect(saved.boards).toHaveLength(1);
    expect(saved.boards[0].window_id).toBe(D);
    console.log('ROLLBACK_RACE', JSON.stringify({ winner: D, claims: saved.claims.length, boards: saved.boards.length }));
  });

  test('actual stale CAS/status and unknown/unverified status remain nonmutating', async () => {
    const i = request('synthetic-real-stale');
    await status(i);
    const existing = nextRecord(undefined, {
      ownerId: i.ownerId, programId: E, expectedVersion: null,
      semesters: [{ semesterId: S4, courseIds: ['1234-5678'] }],
      proposalId: 'old', candidateId: 'old', idempotencyKey: 'old',
    }, 1_700_000_000_000);
    await observer.unsafe('INSERT INTO review_window_boards VALUES ($1,$2,$3,$4,$5::text::jsonb)',
      [...scope(i), E, JSON.stringify(existing.record)]);
    const before = await state(i);
    expect(await reviewAdmit(adapter(a), i)).toEqual({ ok: false, reason: 'BOARD_VERSION_CONFLICT' });
    expect(await reviewAdmit(adapter(b), { ...i, expectedStatusRevision: 0 })).toEqual({ ok: false, reason: 'status_stale' });
    expect(await reviewAdmit(adapter(a), { ...i, semesterId: 'year_1_semester_a' })).toEqual({ ok: false, reason: 'placement_unverified' });
    expect(await state(i)).toEqual(before);
    const unknown = request('synthetic-real-unknown');
    const unverified = request('synthetic-real-unverified');
    await status(unverified, false);
    for (const target of [unknown, unverified]) {
      expect(await reviewAdmit(adapter(b), target)).toEqual({ ok: false, reason: 'status_uncertain' });
      expect(await state(target)).toEqual({ claims: [], boards: [] });
    }
  });

  test('identical course and degree IDs remain isolated by owner and institution', async () => {
    const i = request('synthetic-real-isolation');
    const j = request('synthetic-real-other-owner');
    const k = request(i.ownerId, { institution: 'synthetic_other_institution' });
    for (const target of [i, j, k]) await status(target);
    const reached = deferred(), release = deferred();
    const first = reviewAdmit(adapter(a), i, {
      afterClaim: async () => { reached.resolve(); await release.promise; },
    });
    void first.catch(() => undefined);
    try {
      await Promise.race([
        reached.promise,
        first.then(outcome => { throw new Error('Isolated owner ended before barrier: ' + JSON.stringify(outcome)); }),
      ]);
      // The first scope still has its lock/claim open while both independent
      // scopes commit through the other backend. A global lock would block.
      expect(await reviewAdmit(adapter(b), j)).toMatchObject({ ok: true });
      expect(await reviewAdmit(adapter(b), k)).toMatchObject({ ok: true });
      console.log('ISOLATION_WHILE_LOCKED', JSON.stringify({ heldBy: pidA, independentBackend: pidB }));
    } finally {
      release.resolve();
      await first;
    }
    expect(await first).toMatchObject({ ok: true });
    for (const target of [i, j, k]) expect((await state(target)).claims).toHaveLength(1);
  });

  test('existing historical duplicate snapshots unchanged, no invented claim', async () => {
    const i = request('synthetic-real-historical');
    await status(i);
    for (const target of [i, later(i)]) {
      const old = nextRecord(undefined, {
        ownerId: target.ownerId, programId: target.windowId, expectedVersion: null,
        semesters: [{ semesterId: target.semesterId, courseIds: [LAB] }],
        proposalId: 'old-' + target.windowId, candidateId: 'old', idempotencyKey: 'old',
      }, 1_700_000_000_000);
      await observer.unsafe('INSERT INTO review_window_boards VALUES ($1,$2,$3,$4,$5::text::jsonb)',
        [...scope(target), target.windowId, JSON.stringify(old.record)]);
    }
    const before = await state(i);
    expect(before.boards).toHaveLength(2);
    expect(await reviewAdmit(adapter(b), { ...i, expectedVersion: 'bv_1' })).toEqual({
      ok: false, reason: 'historical_reconciliation_required',
    });
    expect(await state(i)).toEqual(before);
    expect(before.claims).toEqual([]);
  });
});
