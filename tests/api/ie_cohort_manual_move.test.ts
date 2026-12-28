import handler from '../../api/ai/edit-board';
import { getAcademicContextStore, getBoardRepository, resetApplyRuntime } from '../../api/ai/apply_runtime';
import { SESSION_COOKIE } from '../../api/ai/session_owner';
import { loadLocalBoardJson } from '../../api/ai/board_loader';
import { IE_COHORT_COURSES, IE_COHORT_RULE, IE_COHORT_PROGRAM } from '../../shared/planner/ie-cohort-pair';
import { buildModel } from '../../api/ai/generate-plan';
import { degreeRuleResults } from '../../api/ai/planner_validate';

const PROGRAM = IE_COHORT_PROGRAM, OWNER = 'o'.repeat(43);
const A = 'year_3_semester_a', B = 'year_3_semester_b';
const [first, second] = IE_COHORT_COURSES;
const previous = {...process.env};
const makeRes = () => ({
  statusCode: 0, _body: undefined as any, _headers: {} as Record<string, unknown>, headersSent: false,
  setHeader(this: any, key: string, value: unknown) { this._headers[key] = value; return this; },
  getHeader(this: any, key: string) { return this._headers[key]; },
  status(this: any, code: number) { this.statusCode = code; return this; },
  json(this: any, body: unknown) { this._body = body; this.headersSent = true; return this; },
});
const request = (patch: Record<string, unknown> = {}) => ({
  operation: 'move_course', program_id: PROGRAM, expected_board_version: null,
  operation_id: 'ie_move_0123456789abcdef', course_id: first, semester_id: A,
  academic_status_digest: 'as_current', cohort_confirmation: {
    rule_id: IE_COHORT_RULE, assigned_semester_id: A, source: 'student_reported_faculty_assignment',
  }, ...patch,
});
async function call(body: Record<string, unknown>) {
  const res: any = makeRes();
  await handler({ method: 'POST', headers: { cookie: `${SESSION_COOKIE}=${OWNER}` }, body } as any, res);
  return res;
}
async function context(patch: Record<string, unknown> = {}, exclude = false) {
  const board = loadLocalBoardJson(PROGRAM)!;
  expect(board).not.toBeNull();
  await getAcademicContextStore().put({
    ownerId: OWNER, programId: PROGRAM, digest: 'as_current', personalStatus: {},
    planContext: { semesters: board.semesters.map((s: any) => ({ id: s.semester_id,
      courses: s.courses.filter((c: any) => !exclude || c.course_id !== second) })), personal_status: {}, ...patch },
    preferences: { disallowed_course_ids: [] },
  });
}
beforeEach(async () => {
  process.env.AI_DEV_MODE = 'true';
  delete process.env.VERCEL_ENV; delete process.env.NEXT_PUBLIC_VERCEL_ENV;
  process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = PROGRAM;
  delete process.env.DATABASE_URL;
  resetApplyRuntime();
  await context();
});
afterEach(() => { resetApplyRuntime(); process.env = {...previous}; });

test('real IE board moves both existing pair members into reported semester in one version, no certification, retry idempotent', async () => {
  const result = await call(request());
  expect(result.statusCode).toBe(200);
  const board = result._body.board;
  expect(board.version).toBe('bv_1');
  expect(board.semesters.find((s: any) => s.semesterId === A).courseIds).toEqual(expect.arrayContaining([first, second]));
  expect(board.semesters.find((s: any) => s.semesterId === B).courseIds).not.toEqual(expect.arrayContaining([first, second]));
  expect(board.semesters.flatMap((s: any) => s.courseIds).filter((c: string) => c === first)).toHaveLength(1);
  expect(board.semesters.flatMap((s: any) => s.courseIds).filter((c: string) => c === second)).toHaveLength(1);
  const model = buildModel(loadLocalBoardJson(PROGRAM), {}, {}, PROGRAM);
  const state = { semesters: Object.fromEntries(board.semesters.map((s: any) => [s.semesterId, s.courseIds])) };
  expect(degreeRuleResults(state, model).find(r => r.rule_id === IE_COHORT_RULE)?.status).toBe('needs_review');
  const replay = await call(request());
  expect(replay._body).toMatchObject({ ok: true, replayed: true, board: { version: 'bv_1' } });
  const stored = await getBoardRepository().load(OWNER, PROGRAM);
  expect(stored?.version).toBe('bv_1');
  const changed = await call(request({ cohort_confirmation: undefined }));
  expect(changed._body.code).toBe('IDEMPOTENCY_CONFLICT');
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toEqual(stored);
  const stale = await call(request({ operation_id:'ie_stale_0123456789abcdef', course_id: second }));
  expect(stale._body.code).toBe('BOARD_VERSION_CONFLICT');
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toEqual(stored);
});

test.each([
  ['unknown cohort', { cohort_confirmation: undefined }],
  ['wrong assigned semester', { cohort_confirmation: { rule_id: IE_COHORT_RULE, assigned_semester_id: B, source: 'student_reported_faculty_assignment' } }],
  ['wrong rule', { cohort_confirmation: { rule_id:'forged-rule', assigned_semester_id: A, source:'student_reported_faculty_assignment' } }],
  ['outside source window', { semester_id:'year_4_semester_a', cohort_confirmation: { rule_id:IE_COHORT_RULE, assigned_semester_id:'year_4_semester_a',source:'student_reported_faculty_assignment' } }],
  ['stale academic status', { academic_status_digest:'stale' }],
])('%s cannot commit a single, split or invalid move', async (_name, patch) => {
  const result = await call(request(patch));
  expect(result.statusCode).toBe(422);
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toBeNull();
});

test('locked partner and missing partner refuse the entire edit; no silent addition', async () => {
  await context({ pinned_course_ids: [second] });
  expect((await call(request())).statusCode).toBe(422);
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toBeNull();
  await context({}, true);
  expect((await call(request())).statusCode).toBe(422);
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toBeNull();
});

test('production rejects hidden pair even with reported cohort, before any storage mutation', async () => {
  process.env.VERCEL_ENV = 'production';
  const result = await call(request());
  expect(result.statusCode).toBe(404);
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toBeNull();
});
