
// Real model, real candidate validator. Only catalog and persistence inputs
// are synthetic; no provider, database or user-data access.
jest.mock('../../api/ai/apply_runtime', () => ({
  ...jest.requireActual('../../api/ai/apply_runtime'),
  getAcademicContextStore: jest.fn(),
  getBoardRepository: jest.fn(),
}));
jest.mock('../../api/ai/program_provider', () => ({
  ...jest.requireActual('../../api/ai/program_provider'),
  programProviderFor: jest.fn(() => ({ loadBoard: jest.fn(async () => BOARD) })),
}));
jest.mock('../../api/db_env', () => ({
  ...jest.requireActual('../../api/db_env'),
  databaseUrl: jest.fn(() => undefined),
}));

import { getAcademicContextStore, getBoardRepository } from '../../api/ai/apply_runtime';
import { validateAuthoritativeCandidate } from '../../api/ai/authoritative_candidate_validation';

const A = 'year_3_semester_a', B = 'year_3_semester_b';
const HELD = '0368-3569', CS = 'computer_science_2027';
const course = (id: string) => ({ course_id: id, name_he: id, weekly_hours: 3, is_mandatory: false,
  course_type: 'elective', placement_policy: 'elective', offered_semesters: [A, B],
  effective_allowed_semesters: [A, B], prerequisites: [] });
const BOARD = { semesters: [{ semester_id: A, courses: [] }, { semester_id: B, courses: [] }], metadata: {
  completed_course_ids: [], program_repository_courses: [course(HELD), course('C1')],
  program_requirements_categories: { total_required_hours: 6, categories: [] },
} };
async function check(programId: string, before: string[] | null, nextA: string[], nextB: string[]) {
  const current = before === null ? null : { ownerId: 'fixture', programId, version: 'bv_1', updatedAt: 1,
    semesters: [{ semesterId: A, courseIds: before }, { semesterId: B, courseIds: [] }] };
  const prior = structuredClone(current);
  jest.mocked(getAcademicContextStore).mockReturnValue({ load: jest.fn(async () => ({
    ownerId: 'fixture', programId, digest: 'as_fixture', personalStatus: {},
    planContext: { semesters: [], personal_status: {} }, preferences: {}, updatedAt: 1,
  })), put: jest.fn() });
  jest.mocked(getBoardRepository).mockReturnValue({ load: jest.fn(async () => current), commit: jest.fn() });
  const result = await validateAuthoritativeCandidate({ ownerId: 'fixture', programId, profileVersion: 1,
    semesters: [{ semesterId: A, courseIds: nextA }, { semesterId: B, courseIds: nextB }] });
  expect(current).toEqual(prior);
  expect(getBoardRepository().commit).not.toHaveBeenCalled();
  return result.valid;
}

describe('annual CS authoritative candidate semantic revalidation', () => {
  test.each<[string[] | null, string[], string[]]>([
    [null, [HELD], []], [[], [], [HELD]], [[HELD], [], [HELD]],
  ])('rejects new annual workshop home despite otherwise valid catalog (%j → %j/%j)', async (before, a, b) => {
    await expect(check(CS, before, a, b)).resolves.toBe(false);
  });
  test('allows an unrelated legal addition around the identical historic home', async () => {
    await expect(check(CS, [HELD], [HELD, 'C1'], [])).resolves.toBe(true);
  });
  test('allows removal of the historic home', async () => {
    await expect(check(CS, [HELD], ['C1'], [])).resolves.toBe(true);
  });
  test.each(['computer_science_2028', 'test_program_2027'])('other program/year unaffected (%s)', async programId => {
    await expect(check(programId, null, [HELD], [])).resolves.toBe(true);
  });
});
