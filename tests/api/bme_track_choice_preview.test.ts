/** Hidden preview only, using mocked board and isolated owner/document stores.
 * No paid provider calls, customer data, or hosted DB.
 */
jest.mock('../../api/ai/board_loader', () => ({ loadLocalBoardJson: jest.fn(() => BOARD) }));
import { readFileSync } from 'fs';
import { join } from 'path';
import workspace from '../../api/ai/student-workspace';
import apply from '../../api/ai/apply-plan';
import { getAcademicContextStore, getBoardRepository, resetApplyRuntime } from '../../api/ai/apply_runtime';
import { MemoryStudentWorkspaceStore, installStudentWorkspaceStoreForTests } from '../../api/ai/student_workspace_store';
import { SESSION_COOKIE } from '../../api/ai/session_owner';
import { BME_TRACK_DOCUMENT_SCOPE, loadBmeTrackChoice } from '../../api/ai/bme_track_choice';
import { BME_TRACK_PROGRAM_ID as PROGRAM, BME_TRACK_CATALOG_KEY, BME_TRACK_IDS } from '../../shared/planner/bme-track-choice';
import { windowBoardId } from '../../shared/planner/window_board';
import { buildModel } from '../../api/ai/generate-plan';
import { degreeRuleResults } from '../../api/ai/planner_validate';
import { constraintFingerprint } from '../../api/ai/plan_alternatives';
import { validateAuthoritativeCandidate } from '../../api/ai/authoritative_candidate_validation';

const OWNER = 'b'.repeat(43), OTHER = 'c'.repeat(43), ME = 'mechanical_engineering_2027';
const A = 'year_3_semester_a', B = 'year_3_semester_b', C = 'year_4_semester_a', D = 'year_4_semester_b';
const SEMS = [A, B, C, D];
const spec = JSON.parse(readFileSync(join(__dirname,'../../data/degrees/tau/biomedical_engineering/2027/spec.json'),'utf8'));
const rule = spec.course_rules.find((r: any) => r.rule_id === 'bme-two-track-core-selection');
const pair = ['imaging_and_sensing', 'materials_and_tissue'] as const;
const bioPair = ['biomechanics', 'imaging_and_sensing'] as const;
const ids: string[] = [...rule.params.required_core_members[pair[0]], ...rule.params.required_core_members[pair[1]],
  '0555-3110', '0555-4550', '0555-3140', '0555-4713'];
const BOARD = {
  semesters: SEMS.map(semester_id => ({ semester_id, courses: [] })),
  metadata: {
    degree_rules: [rule],
    program_requirements_categories: { total_required_hours: 40, categories: spec.categories },
    program_repository_courses: rule.course_ids.map((course_id: string) => ({
      course_id, name_he: course_id, weekly_hours: rule.params.semester_hours_by_course[course_id],
      category_id: 'bme_electives', prerequisites: [],
    })),
  },
};
const semesters = SEMS.map((semesterId, i) => ({ semesterId, courseIds: ids.filter((_, j) => j % 4 === i) }));
const state = { semesters: Object.fromEntries(semesters.map(s => [s.semesterId, s.courseIds])) };
const ctx = { personal_status: { completed: [] }, semesters: [] };
let store: MemoryStudentWorkspaceStore;
const ORIGINAL = { ...process.env };
beforeEach(async () => {
  resetApplyRuntime();
  store = new MemoryStudentWorkspaceStore();
  installStudentWorkspaceStoreForTests(store);
  process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = PROGRAM;
  process.env.VERCEL_ENV = 'preview';
  process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
  await getAcademicContextStore().put({ ownerId: OWNER, programId: PROGRAM, digest: 'as_current',
    personalStatus: ctx.personal_status, planContext: ctx, preferences: {} });
});
afterEach(() => {
  installStudentWorkspaceStoreForTests(undefined); resetApplyRuntime();
  for (const key of ['NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS','VERCEL_ENV','NEXT_PUBLIC_VERCEL_ENV'] as const) {
    if (ORIGINAL[key] === undefined) delete process.env[key]; else process.env[key] = ORIGINAL[key];
  }
});
function response() { return { statusCode: 0, body: undefined as any, headers: {} as Record<string, unknown>,
  setHeader(k: string, v: unknown) { this.headers[k] = v }, getHeader(k: string) { return this.headers[k] },
  status(code: number) { this.statusCode = code; return this }, json(value: unknown) { this.body = value; return this },
} }
async function call(method: string, body: unknown, owner = OWNER, query: Record<string,string> = {}, handler = workspace) {
  const res = response();
  await handler({ method, headers: { cookie: SESSION_COOKIE + '=' + owner }, query, body } as any, res as any);
  return res;
}
const write = (trackIds: readonly string[], expected_revision = 0, program_id = PROGRAM) => ({
  scope: 'degree_tracks', program_id, expected_revision,
  data: { catalog_key: BME_TRACK_CATALOG_KEY, track_ids: [...trackIds] },
});
const status = (m: ReturnType<typeof buildModel>) => degreeRuleResults(state, m).find(r => r.rule_id === rule.rule_id)?.status;
const fingerprint = (m: ReturnType<typeof buildModel>) => constraintFingerprint({
  model: m, completedCourseIds: [], profileVersion: 1,
});

test('existing owner-bound workspace CAS stores only explicit pair/clear at canonical hidden degree', async () => {
  expect(Object.keys(rule.params.track_members).sort()).toEqual([...BME_TRACK_IDS].sort());
  expect((await call('GET', null, OWNER, { scope: 'degree_tracks', program_id: PROGRAM })).body)
    .toEqual({ ok: true, revision: 0, data: null });
  for (const bad of [[pair[0]], [pair[0], pair[0]], [...pair, 'biomechanics'], ['unknown', pair[0]]]) {
    expect((await call('POST', write(bad))).statusCode).toBe(400);
  }
  const saved = await call('POST', write([...pair].reverse()));
  expect(saved.statusCode).toBe(200);
  expect(saved.body).toMatchObject({ revision: 1, data: { track_ids: pair } });
  expect((await call('POST', write(bioPair, 0))).statusCode).toBe(409);
  expect((await call('GET', null, OTHER, { scope: 'degree_tracks', program_id: PROGRAM })).body.revision).toBe(0);
  expect((await loadBmeTrackChoice(OWNER, windowBoardId(PROGRAM, 1)))?.data?.track_ids).toEqual(pair);
  expect(await loadBmeTrackChoice(OWNER, ME)).toBeNull();
  expect((await call('POST', write(pair, 0, ME))).statusCode).toBe(404);
  expect((await call('POST', write(pair, 0, windowBoardId(PROGRAM, 1)))).statusCode).toBe(404);
  expect((await call('POST', write([], 1))).body).toMatchObject({ revision: 2, data: { track_ids: [] } });
});

test('production and non-allowlisted draft never read/write a track choice', async () => {
  for (const env of ['production', 'disabled']) {
    process.env.VERCEL_ENV = env === 'production' ? 'production' : 'preview';
    process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = env === 'disabled' ? '' : PROGRAM;
    expect((await call('POST', write(pair))).statusCode).toBe(404);
    expect((await call('GET', null, OWNER, { scope: 'degree_tracks', program_id: PROGRAM })).statusCode).toBe(404);
    expect(await loadBmeTrackChoice(OWNER, PROGRAM)).toBeNull();
  }
  expect(await store.load(OWNER, BME_TRACK_DOCUMENT_SCOPE)).toBeNull();
});

test('real generate-plan model ignores forged requests and uses actual stored revision/choice only', async () => {
  const forged = buildModel(BOARD, { ...ctx, selected_degree_track_ids: pair },
    { selected_degree_track_ids: pair } as any, PROGRAM, undefined, undefined, undefined, undefined, { aiProposal: true });
  expect(status(forged)).toBe('needs_review');
  await call('POST', write(pair));
  const saved = await loadBmeTrackChoice(OWNER, PROGRAM);
  const m = buildModel(BOARD, ctx, {}, PROGRAM, undefined, undefined, undefined, undefined, { aiProposal: true, bmeTrackChoice: saved });
  expect(m.selectedDegreeTrackIds).toEqual(pair);
  expect(m.degreeTrackChoiceRevision).toBe(1);
  expect(status(m)).toBe('pass');
  const other = buildModel(BOARD, ctx, {}, ME, undefined, undefined, undefined, undefined,
    { aiProposal: true, bmeTrackChoice: saved });
  expect(other.selectedDegreeTrackIds).toBeUndefined();
  const early = buildModel({ ...BOARD, metadata: { ...BOARD.metadata, degree_rules: [] } }, ctx, {}, windowBoardId(PROGRAM, 1),
    undefined, undefined, undefined, undefined, { aiProposal: true, bmeTrackChoice: saved });
  expect(early.selectedDegreeTrackIds).toBeUndefined();
  // Same pair saved again changes the authoritative revision, invalidating
  // a proposal constructed before another confirmed write.
  await call('POST', write(pair, 1));
  const next = buildModel(BOARD, ctx, {}, PROGRAM, undefined, undefined, undefined, undefined,
    { aiProposal: true, bmeTrackChoice: await loadBmeTrackChoice(OWNER, PROGRAM) });
  expect(next.degreeTrackChoiceRevision).toBe(2);
  expect(fingerprint(next)).not.toBe(fingerprint(m));
  // An unavailable, malformed or cleared snapshot cannot use the old choice.
  await store.save(OWNER, BME_TRACK_DOCUMENT_SCOPE, 2, { catalog_key: 'old', track_ids: pair });
  const unavailable = buildModel(BOARD, ctx, {}, PROGRAM, undefined, undefined, undefined, undefined,
    { aiProposal: true, bmeTrackChoice: await loadBmeTrackChoice(OWNER, PROGRAM) });
  expect(status(unavailable)).toBe('needs_review');
  expect(fingerprint(unavailable)).not.toBe(fingerprint(next));
});

test('actual authoritative reload fingerprints chosen tracks; stale or biomechanics/cleared choice never validates', async () => {
  // Combined hidden humanities authority requires the same explicit board CAS
  // version as the real Apply controller. Null means no committed board yet;
  // omission is not a valid authority claim.
  const input = { ownerId: OWNER, programId: PROGRAM, profileVersion: 1, semesters };
  const validate = () => validateAuthoritativeCandidate({ ...input, expectedBoardVersion: null });
  const before = await validate();
  expect(before.valid).toBe(false);
  await call('POST', write(pair));
  const model = buildModel(BOARD, ctx, {}, PROGRAM, undefined, undefined, undefined, undefined,
    { aiProposal: true, bmeTrackChoice: await loadBmeTrackChoice(OWNER, PROGRAM) });
  const good = await validate();
  expect(good.valid).toBe(true);
  expect(good.constraintFingerprint).toBe(fingerprint(model));
  expect(await validateAuthoritativeCandidate(input)).toEqual({ valid: false, constraintFingerprint: 'cf_humanities_review' });
  expect(await validateAuthoritativeCandidate({ ...input, expectedBoardVersion: 'bv_stale' })).toEqual({
    valid: false, constraintFingerprint: 'cf_humanities_review',
  });
  await call('POST', write(bioPair, 1));
  const revised = await validate();
  expect(revised.valid).toBe(false);
  expect(revised.constraintFingerprint).not.toBe(good.constraintFingerprint);
  await call('POST', write([], 2));
  expect((await validate()).valid).toBe(false);
  expect((await validate()).constraintFingerprint).not.toBe(good.constraintFingerprint);
  // Recover from a cleared/incomplete choice by confirming a fresh revision.
  expect((await call('POST', write(pair, 3))).body.revision).toBe(4);
  const recovered = await validate();
  expect(recovered.valid).toBe(true);
  expect(recovered.constraintFingerprint).not.toBe(good.constraintFingerprint);
});

test('hidden preview Apply stays blocked even with a saved choice, and makes no board mutation', async () => {
  await call('POST', write(pair));
  const stale = { program_id: PROGRAM, proposal_id: 'p_1', candidate_id: 'c_1',
    expected_board_version: null, expected_profile_version: 1, idempotency_key: 'idem-track',
    academic_status: { completed: [] },
  };
  const res = await call('POST', stale, OWNER, {}, apply);
  expect(res.statusCode).toBe(422);
  expect(res.body.code).toBe('CANDIDATE_NOT_APPLYABLE');
  await call('POST', write(bioPair, 1));
  const retried = await call('POST', stale, OWNER, {}, apply);
  expect(retried.statusCode).toBe(422);
  expect(retried.body.code).toBe('CANDIDATE_NOT_APPLYABLE');
  expect(await getBoardRepository().load(OWNER, PROGRAM)).toBeNull();
});
