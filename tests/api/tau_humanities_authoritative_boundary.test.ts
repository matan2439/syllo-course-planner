jest.mock('../../api/ai/program_provider', () => ({ programProviderFor: jest.fn() }));
jest.mock('../../api/ai/apply_runtime', () => ({ getAcademicContextStore: jest.fn(), getBoardRepository: jest.fn() }));
jest.mock('../../api/ai/generate-plan', () => ({ buildModel: jest.fn() }));
jest.mock('../../api/ai/planner_validate', () => ({ validatePlanState: jest.fn() }));
jest.mock('../../api/ai/plan_alternatives', () => ({ constraintFingerprint: jest.fn() }));
jest.mock('../../api/db_env', () => ({ databaseUrl: () => '' }));

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mountCurrentIeHumanitiesForReview } from '../../api/ai/tau_humanities_review';
import { validateAuthoritativeCandidate } from '../../api/ai/authoritative_candidate_validation';
import { programProviderFor } from '../../api/ai/program_provider';
import { getAcademicContextStore, getBoardRepository } from '../../api/ai/apply_runtime';
import { buildModel } from '../../api/ai/generate-plan';
import { validatePlanState } from '../../api/ai/planner_validate';
import { constraintFingerprint } from '../../api/ai/plan_alternatives';

const programId = 'industrial_engineering_2027';
const board = JSON.parse(readFileSync(resolve(process.cwd(), 'data/boards/industrial_engineering_2027.json'), 'utf8'));
const semesterId = 'year_3_semester_a';
const saved = [{ semesterId, courseIds: ['0669-6175'] }];
const input = { ownerId: 'owner', programId, profileVersion: 1, expectedBoardVersion: 'bv_1' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(programProviderFor).mockReturnValue({ loadBoard: jest.fn().mockResolvedValue(board) } as any);
  jest.mocked(getAcademicContextStore).mockReturnValue({ load: jest.fn().mockResolvedValue({
    ownerId: 'owner', programId, planContext: {}, preferences: {},
  }) } as any);
  jest.mocked(getBoardRepository).mockReturnValue({
    load: jest.fn().mockResolvedValue({ version: 'bv_1', semesters: saved }),
  } as any);
  jest.mocked(buildModel).mockReturnValue({ knownSemesterIds: [semesterId], completedCourseIds: new Set() } as any);
  jest.mocked(validatePlanState).mockReturnValue({ valid: true, errors: [] } as any);
  jest.mocked(constraintFingerprint).mockReturnValue('cf_current');
});

test('authoritative Apply refuses an unapproved new humanities credit even if planner would allow it', async () => {
  const result = await validateAuthoritativeCandidate({
    ...input, semesters: [{ semesterId, courseIds: ['0669-6175', '0609-1013'] }],
  });
  expect(result).toEqual({ valid: false, constraintFingerprint: 'cf_humanities_review' });
  expect(buildModel).not.toHaveBeenCalled();
});

test('authoritative Apply accepts retention plus sourced engineering, but fails version mismatch', async () => {
  const result = await validateAuthoritativeCandidate({
    ...input, semesters: [{ semesterId, courseIds: ['0669-6175', '0542-4125'] }],
  });
  expect(result).toEqual({ valid: true, constraintFingerprint: 'cf_current' });
  expect(await validateAuthoritativeCandidate({
    ...input, expectedBoardVersion: 'bv_0', semesters: saved,
  })).toEqual({ valid: false, constraintFingerprint: 'cf_humanities_review' });
});

test('detached mounted exact fixture allows ordinary nominal source option through actual authoritative Apply', async () => {
  const mounted = mountCurrentIeHumanitiesForReview(programId, board);
  jest.mocked(programProviderFor).mockReturnValue({ loadBoard: jest.fn().mockResolvedValue(mounted) } as any);
  expect(await validateAuthoritativeCandidate({
    ...input, semesters: [{ semesterId, courseIds: ['0669-6175', '0607-5402'] }],
  })).toEqual({ valid: true, constraintFingerprint: 'cf_current' });
  expect(await validateAuthoritativeCandidate({
    ...input, semesters: [{ semesterId, courseIds: ['0669-6175', '0608-1010'] }],
  })).toEqual({ valid: false, constraintFingerprint: 'cf_humanities_review' });
});
