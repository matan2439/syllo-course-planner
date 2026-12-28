jest.mock('../../api/ai/board_loader', () => ({
  loadLocalBoardJson: jest.fn(),
}));

jest.mock('../../api/ai/apply_runtime', () => ({
  getAcademicContextStore: jest.fn(),
  getBoardRepository: jest.fn(),
}));

jest.mock('../../api/ai/generate-plan', () => ({
  buildModel: jest.fn(),
}));

jest.mock('../../api/ai/planner_validate', () => ({
  validatePlanState: jest.fn(),
}));

jest.mock('../../api/ai/plan_alternatives', () => ({
  constraintFingerprint: jest.fn(),
}));

import { loadLocalBoardJson } from '../../api/ai/board_loader';
import { getAcademicContextStore, getBoardRepository } from '../../api/ai/apply_runtime';
import { buildModel } from '../../api/ai/generate-plan';
import { constraintFingerprint } from '../../api/ai/plan_alternatives';
import { validatePlanState } from '../../api/ai/planner_validate';
import { validateAuthoritativeCandidate } from '../../api/ai/authoritative_candidate_validation';
import { preferencesWithPlannerPolicy } from '../../api/ai/planner_policy_context';

const mocked = <T extends (...args: any[]) => any>(fn: T) => fn as jest.MockedFunction<T>;

describe('authoritative stored-candidate revalidation', () => {
  beforeEach(() => jest.clearAllMocks());

  test('rebuilds legality and the fingerprint from server-owned context', async () => {
    const preferences = preferencesWithPlannerPolicy({ disallowed_course_ids: ['X'] }, 'compact');
    mocked(getAcademicContextStore).mockReturnValue({
      load: jest.fn().mockResolvedValue({
        ownerId: 'owner', programId: 'test_program_2027', digest: 'as_1', personalStatus: {},
        planContext: { personal_status: { completed: [] } }, preferences, updatedAt: 1,
      }),
      put: jest.fn(),
    });
    mocked(loadLocalBoardJson).mockReturnValue({ metadata: { version: 1 } });
    const model = {
      knownSemesterIds: ['s1', 's2'],
      completedCourseIds: new Set(['done']),
    } as any;
    mocked(buildModel).mockReturnValue(model);
    mocked(validatePlanState).mockReturnValue({ valid: true, errors: [] } as any);
    mocked(constraintFingerprint).mockReturnValue('cf_current');

    const result = await validateAuthoritativeCandidate({
      ownerId: 'owner', programId: 'test_program_2027', profileVersion: 7,
      semesters: [{ semesterId: 's1', courseIds: ['A'] }],
    });

    expect(buildModel).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), preferences, 'test_program_2027', undefined, undefined, 'compact',
      undefined, { aiProposal: true },
    );
    expect(validatePlanState).toHaveBeenCalledWith({
      semesters: { s1: ['A'], s2: [] },
    }, model);
    expect(constraintFingerprint).toHaveBeenCalledWith({
      model,
      completedCourseIds: ['done'],
      distributionPolicy: 'compact',
      profileVersion: 7,
    });
    expect(result).toEqual({ valid: true, constraintFingerprint: 'cf_current' });
  });

  test('malformed or foreign IDs fail before reading a board or building a model', async () => {
    for (const programId of ['program', 'foreign:test_program_2027']) {
      await expect(validateAuthoritativeCandidate({ ownerId: 'owner', programId, profileVersion: 0, semesters: [] })).resolves.toEqual({valid: false, constraintFingerprint: 'cf_unavailable'});
    }
    expect(loadLocalBoardJson).not.toHaveBeenCalled();
    expect(buildModel).not.toHaveBeenCalled();
  });

  test.each([
    ['missing context', null, {}],
    ['missing program data', { ownerId: 'owner' }, null],
  ])('fails closed for %s', async (_label, context, board) => {
    mocked(getAcademicContextStore).mockReturnValue({
      load: jest.fn().mockResolvedValue(context), put: jest.fn(),
    } as any);
    mocked(loadLocalBoardJson).mockReturnValue(board);

    await expect(validateAuthoritativeCandidate({
      ownerId: 'owner', programId: 'test_program_2027', profileVersion: 0, semesters: [],
    })).resolves.toEqual({ valid: false, constraintFingerprint: 'cf_unavailable' });
    expect(validatePlanState).not.toHaveBeenCalled();
  });

  describe('a problem already on the committed board does not block additions planned around it', () => {
    const OLD = 'קורס A משובץ בs2 אך מותר רק בs1.';
    const setUp = (candidateErrors: string[], committedErrors: string[], committed: Array<{ semesterId: string; courseIds: string[] }> | null) => {
      mocked(getAcademicContextStore).mockReturnValue({
        load: jest.fn().mockResolvedValue({ ownerId: 'owner', programId: 'test_program_2027', digest: 'as_1', personalStatus: {},
          planContext: {}, preferences: {}, updatedAt: 1 }),
        put: jest.fn(),
      });
      mocked(loadLocalBoardJson).mockReturnValue({ metadata: { version: 1 } });
      mocked(buildModel).mockReturnValue({ knownSemesterIds: ['s1', 's2'], completedCourseIds: new Set() } as any);
      mocked(constraintFingerprint).mockReturnValue('cf');
      mocked(validatePlanState)
        .mockReturnValueOnce({ valid: candidateErrors.length === 0, errors: candidateErrors } as any)
        .mockReturnValueOnce({ valid: committedErrors.length === 0, errors: committedErrors } as any);
      mocked(getBoardRepository).mockReturnValue({ load: jest.fn().mockResolvedValue(committed ? { version: 'v1', semesters: committed } : null) } as any);
    };
    const validate = () => validateAuthoritativeCandidate({ ownerId: 'owner', programId: 'test_program_2027', profileVersion: 1,
      semesters: [{ semesterId: 's2', courseIds: ['A', 'B'] }] });

    test('the same error as before is tolerated', async () => {
      setUp([OLD], [OLD], [{ semesterId: 's2', courseIds: ['A'] }]);
      expect((await validate()).valid).toBe(true);
    });

    test('a NEW error still refuses the apply', async () => {
      setUp([OLD, 'שגיאה חדשה'], [OLD], [{ semesterId: 's2', courseIds: ['A'] }]);
      expect((await validate()).valid).toBe(false);
    });

    test('a second copy of an existing error counts as new', async () => {
      setUp([OLD, OLD], [OLD], [{ semesterId: 's2', courseIds: ['A'] }]);
      expect((await validate()).valid).toBe(false);
    });

    test('with no committed board there is nothing to tolerate', async () => {
      setUp([OLD], [], null);
      expect((await validate()).valid).toBe(false);
    });
  });
});
