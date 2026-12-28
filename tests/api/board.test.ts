/**
 * Tests for GET /api/board/:programId  (api/board.ts)
 *
 * The postgres module is mocked — no real database connection is required.
 * Tests cover parsing, happy path, all error branches, and fixture counts.
 */

// ── postgres mock (must be declared before any import that uses it) ───────────

const mockEnd = jest.fn().mockResolvedValue(undefined);
const mockSql  = Object.assign(
  jest.fn().mockResolvedValue([]),  // default: empty result set
  { end: mockEnd },
);
jest.mock('postgres', () => jest.fn().mockReturnValue(mockSql));

// ── imports ───────────────────────────────────────────────────────────────────

import { PROGRAM_REGISTRY, getProgramEntry, type ProgramEntry } from '../../shared/programs';
import { boardResponseSchema } from '../../shared/planner/wire';
import handler, {
  parseProgramVersionId,
  queryBoardJson,
} from '../../api/board';

// ── Board fixture with exact expected counts ──────────────────────────────────

const REPO_COURSES = Array.from({ length: 56 }, (_, i) => ({
  course_id: `0542-${4000 + i}`,
  name_he: `קורס ${i + 1}`,
  weekly_hours: 3,
}));

const MANDATORY_IDS = [
  '0512-1204', '0542-2400', '0542-2500', '0542-3243',
  '0542-3620', '0542-3780', '0542-4000', '0542-4001',
  '0542-4100', '0542-4200', '0542-4300', '0542-4400',
];

const MOCK_BOARD = {
  semesters: [
    {
      semester_id: 'year_3_semester_a',
      display_name: "שנה ג׳ — סמסטר א׳",
      courses: MANDATORY_IDS.slice(0, 6).map(id => ({
        course_id: id, course_type: 'mandatory', name_he: id,
      })),
    },
    {
      semester_id: 'year_3_semester_b',
      display_name: "שנה ג׳ — סמסטר ב׳",
      courses: MANDATORY_IDS.slice(6).map(id => ({
        course_id: id, course_type: 'mandatory', name_he: id,
      })),
    },
  ],
  metadata: {
    program_repository_courses: REPO_COURSES,
    program_requirements_categories: [],
  },
  warnings: [],
  summary: { total_placed: 12 },
};

// ── Request / response helpers ────────────────────────────────────────────────

function makeReq(programId: string, method = 'GET') {
  return { method, query: { programId } } as unknown as import('@vercel/node').VercelRequest;
}

function makeRes() {
  const res = {} as any;
  res.status = jest.fn().mockReturnValue(res);
  res.json   = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn().mockReturnValue(res);
  return res as import('@vercel/node').VercelResponse;
}

// ── parseProgramVersionId ─────────────────────────────────────────────────────

describe('parseProgramVersionId', () => {
  it('parses mechanical_engineering_2027', () => {
    expect(parseProgramVersionId('mechanical_engineering_2027')).toEqual({
      base: 'mechanical_engineering',
      year: 2027,
    });
  });

  it('parses computer_science_2028', () => {
    expect(parseProgramVersionId('computer_science_2028')).toEqual({
      base: 'computer_science',
      year: 2028,
    });
  });

  it('returns null when no year suffix', () => {
    expect(parseProgramVersionId('mechanical_engineering')).toBeNull();
  });

  it('returns null for non-4-digit year', () => {
    expect(parseProgramVersionId('prog_27')).toBeNull();
    expect(parseProgramVersionId('prog_202')).toBeNull();
    expect(parseProgramVersionId('prog_20270')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(parseProgramVersionId('')).toBeNull();
  });
});

// ── handler ───────────────────────────────────────────────────────────────────

describe('GET /api/board/[programId] handler', () => {
  const VALID_DB_URL = 'postgresql://test:test@localhost/testdb';

  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockResolvedValue([]);
    process.env.DATABASE_URL = VALID_DB_URL;
  });

  afterEach(() => {
    delete process.env.DATABASE_URL;
  });

  // ── 400 bad request ──────────────────────────────────────────────────────

  it('returns 400 for programId without year suffix', async () => {
    const res = makeRes();
    await handler(makeReq('no-year-here'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(400);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body.code).toBe('INVALID_PROGRAM_ID');
  });

  it('returns 400 for empty programId', async () => {
    const res = makeRes();
    await handler(makeReq(''), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(400);
  });

  it('rejects a foreign namespace before querying the legacy database', async () => {
    const res = makeRes();
    await handler(makeReq('other:mechanical_engineering_2027'), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockSql).not.toHaveBeenCalled();
  });

  it('rejects path-like identifiers before querying the database', async () => {
    const res = makeRes();
    await handler(makeReq('../mechanical_engineering_2027'), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockSql).not.toHaveBeenCalled();
  });

  // ── 503 no database — ONLY when no committed local board exists ───────────
  // (A program WITH a committed data/boards/<id>.json falls back to it — see
  //  the "committed local board fallback" block below. These use a program id
  //  that has no local snapshot, so the DB outage is genuinely unrecoverable.)

  it('returns 503 with NO_DATABASE_URL when DATABASE_URL is absent and no local board exists', async () => {
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq('nonexistent_program_9999'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(503);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body.code).toBe('NO_DATABASE_URL');
  });

  it('returns 503 with DB_ERROR on database exception when no local board exists', async () => {
    mockSql.mockRejectedValueOnce(new Error('Connection refused'));
    const res = makeRes();
    await handler(makeReq('nonexistent_program_9999'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(503);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body.code).toBe('DB_ERROR');
  });

  // ── committed local board fallback (resilience: DB outage must not block ──
  //    the board display when the identical board_json is committed locally —
  //    the same loadLocalBoardJson fallback api/ai/generate-plan.ts already
  //    uses. Regression for the preview 503: ENOTFOUND on the Supabase pooler
  //    503'd the whole /planner/native journey at board load) ────────────────

  it('falls back to the committed local board (200) when DATABASE_URL is absent', async () => {
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
    // Published boards are identical for everyone: CDN-cacheable, so a phone
    // load does not open a fresh DB connection every time.
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', expect.stringContaining('s-maxage=300'));
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body).toHaveProperty('semesters');
    expect(body.metadata).toHaveProperty('board_data_version'); // real snapshot, adapter-parseable
  });

  it('falls back to the committed local board (200) when the DB query throws (ENOTFOUND etc.)', async () => {
    mockSql.mockRejectedValueOnce(new Error('(ENOTFOUND) tenant/user postgres.lxwtycowmqosuyfumcbo not found'));
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body).toHaveProperty('semesters');
    expect(body).toHaveProperty('metadata');
  });

  // ── 404 not found ────────────────────────────────────────────────────────

  it('returns 404 when no rows are returned from DB', async () => {
    mockSql.mockResolvedValueOnce([]);
    const res = makeRes();
    await handler(makeReq('unknown_program_9999'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(404);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body.code).toBe('NOT_FOUND');
  });

  it('returns 404 when board_json column is null and no board file is published', async () => {
    mockSql.mockResolvedValueOnce([{ board_json: null }]);
    const res = makeRes();
    await handler(makeReq('unknown_program_9999'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(404);
  });

  it('serves a file-only board (the Years 1–2 window board) when the DB has no row for it', async () => {
    mockSql.mockResolvedValueOnce([]);
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_years_1_2_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body.semesters.map((s: any) => s.semester_id)).toEqual([
      'year_1_semester_a', 'year_1_semester_b', 'year_2_semester_a', 'year_2_semester_b',
    ]);
    // The client rejects a board that breaks the wire contract, so the published file must satisfy it.
    expect(boardResponseSchema.safeParse(body).success).toBe(true);
  });

  // ── 200 happy path ───────────────────────────────────────────────────────

  it('returns 200 with board JSON when found', async () => {
    mockSql.mockResolvedValueOnce([{ board_json: MOCK_BOARD }]);
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body).toHaveProperty('semesters');
    expect(body).toHaveProperty('metadata');
    expect(body).toHaveProperty('warnings');
  });

  it('repository count is 56 in returned board fixture', async () => {
    mockSql.mockResolvedValueOnce([{ board_json: MOCK_BOARD }]);
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    const body = (res.json as jest.Mock).mock.calls[0][0] as typeof MOCK_BOARD;
    // 144 catalog courses + 3 virtual שער רוח placeholders (one per required course).
    expect(body.metadata.program_repository_courses).toHaveLength(147);
    const shaarRuach = body.metadata.program_repository_courses.filter(
      (course: any) => course.category_id === 'shaar_ruach',
    );
    expect(shaarRuach.filter((course: any) => !course.is_placeholder)).toHaveLength(88);
    expect(shaarRuach.filter((course: any) => course.is_placeholder)).toHaveLength(3);
    expect(shaarRuach.every((course: any) => course.weekly_hours === 2)).toBe(true);
  });

  it('mandatory courses count is 12 in returned board fixture', async () => {
    mockSql.mockResolvedValueOnce([{ board_json: MOCK_BOARD }]);
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    const body = (res.json as jest.Mock).mock.calls[0][0] as typeof MOCK_BOARD;
    const mandatory = body.semesters.flatMap(s =>
      s.courses.filter(c => c.course_type === 'mandatory'),
    );
    expect(mandatory).toHaveLength(12);
  });

  it('does not expose DATABASE_URL in response body', async () => {
    mockSql.mockResolvedValueOnce([{ board_json: MOCK_BOARD }]);
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    const bodyStr = JSON.stringify((res.json as jest.Mock).mock.calls[0][0]);
    expect(bodyStr).not.toContain('DATABASE_URL');
    expect(bodyStr).not.toContain('postgresql://');
  });

  // ── 405 wrong method ─────────────────────────────────────────────────────

  it('returns 405 for non-GET requests', async () => {
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027', 'POST'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(405);
  });
});

// ── drafts are never served ───────────────────────────────────────────────────

describe('draft degrees are not served', () => {
  const live = getProgramEntry('mechanical_engineering_2027')!;
  // A registered DRAFT whose committed board file exists on disk (the draft/test_program share a file).
  const draft: ProgramEntry = { ...live, id: 'test_program_2027', base: 'test_program', year: 2027, sourceYear: 2026, status: 'draft', isFamilyDefault: false };

  beforeEach(() => { (PROGRAM_REGISTRY as ProgramEntry[]).push(draft); });
  afterEach(() => {
    (PROGRAM_REGISTRY as ProgramEntry[]).splice((PROGRAM_REGISTRY as ProgramEntry[]).indexOf(draft), 1);
    delete process.env.DATABASE_URL;
  });

  it('returns 404 NOT_FOUND for a draft id without DATABASE_URL (no local-file leak)', async () => {
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq('test_program_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(404);
    expect((res.json as jest.Mock).mock.calls[0][0].code).toBe('NOT_FOUND');
  });

  it('returns 404 for a draft id even when the DB has a row, and never queries the DB', async () => {
    process.env.DATABASE_URL = 'postgres://x';
    mockSql.mockClear();
    mockSql.mockResolvedValueOnce([{ board_json: MOCK_BOARD }]);
    const res = makeRes();
    await handler(makeReq('test_program_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(404);
    expect(mockSql).not.toHaveBeenCalled();
  });

  it('serves a live registry id', async () => {
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq('mechanical_engineering_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
  });

  it('serves an unregistered test board', async () => {
    (PROGRAM_REGISTRY as ProgramEntry[]).splice((PROGRAM_REGISTRY as ProgramEntry[]).indexOf(draft), 1);
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq('test_program_2027'), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
    (PROGRAM_REGISTRY as ProgramEntry[]).push(draft); // restored for afterEach
  });
});

describe("a draft program's window board is not served", () => {
  const registry = PROGRAM_REGISTRY as ProgramEntry[];
  const windowId = 'mechanical_engineering_years_1_2_2027'; // committed file, not a registry id
  let index = -1;
  let original: ProgramEntry;
  beforeEach(() => {
    index = registry.findIndex((p) => p.id === 'mechanical_engineering_2027');
    original = registry[index];
    registry[index] = { ...original, status: 'draft' };
  });
  afterEach(() => {
    registry[index] = original;
    delete process.env.DATABASE_URL;
  });

  it('returns 404 without DATABASE_URL (no committed window-file leak)', async () => {
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq(windowId), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(404);
  });

  it('returns 404 with a DB and never queries it (no file fallback for a missing row)', async () => {
    process.env.DATABASE_URL = 'postgres://x';
    mockSql.mockClear();
    mockSql.mockResolvedValueOnce([]);
    const res = makeRes();
    await handler(makeReq(windowId), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(404);
    expect(mockSql).not.toHaveBeenCalled();
  });

  it('serves the window board once its program is live again', async () => {
    registry[index] = original;
    delete process.env.DATABASE_URL;
    const res = makeRes();
    await handler(makeReq(windowId), res);
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(200);
  });
});
