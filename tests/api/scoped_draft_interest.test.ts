import {
  buildGeneratePlanInterestEvaluation,
  buildScopedDraftInterestEvaluation,
  buildCourseFitByIdFromTopicProfiles,
  scopedDraftInterestChoices,
} from '../../api/ai/generate_plan_interest_evaluation';
import { ACADEMIC_FOCUS_AREAS } from '../../api/ai/academic_interest_profile';
import { capabilitiesFor } from '../../api/ai/semantic_course_extraction';
import { loadLocalBoardJson } from '../../api/ai/board_loader';
import { windowBoardId } from '../../shared/planner/window_board';

const ie = 'industrial_engineering_2027';
const plan = (ids: string[]) => [{ semester_id: 'year_3_semester_b', course_ids: ids }];
const previous = { ...process.env };
beforeEach(() => {
  delete process.env.VERCEL_ENV;
  delete process.env.NEXT_PUBLIC_VERCEL_ENV;
  delete process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS;
});
afterEach(() => { process.env = { ...previous }; });
const allowPreview = () => { process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = ie; };

test('only an explicitly opted-in hidden IE preview has separate interest and cluster questions', () => {
  expect(scopedDraftInterestChoices(ie)).toBeNull();
  expect(buildScopedDraftInterestEvaluation(plan(['0571-4160']), {}, ie)).toBeNull();
  allowPreview();
  const choices = scopedDraftInterestChoices(ie)!;
  expect(choices.focusAreas.map(x => x.id)).toEqual([
    'operations_logistics', 'organizational_management', 'information_systems', 'human_factors',
    'economics_finance_marketing', 'data_statistics', 'machine_learning_ai',
  ]);
  expect(choices.clusters.map(x => x.id)).toEqual(['operations_systems', 'management', 'information_systems']);
  expect(choices.focusPromptHe).toContain('שמות הקורסים בלבד');
  expect(choices.clusterPromptHe).toContain('אינו הוכחה');
  process.env.VERCEL_ENV = 'production';
  expect(scopedDraftInterestChoices(ie)).toBeNull();
  expect(buildScopedDraftInterestEvaluation(plan(['0571-4160']), {}, ie)).toBeNull();
  delete process.env.VERCEL_ENV;
  process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
  expect(scopedDraftInterestChoices(ie)).toBeNull();
});

test('exact title and official cluster signals are separate and unoffered courses remain unoffered', () => {
  allowPreview();
  const profile = { focusAreas: ['operations_logistics', 'organizational_management', 'information_systems', 'operations_logistics', 'robotics'],
    clusterIds: ['operations_systems', 'management', 'information_systems', 'unknown'], avoidAreas: ['human_factors'] };
  const evaluation = buildScopedDraftInterestEvaluation(plan([
    '0542-4125', '0571-4153', '0571-4175', '0571-4160', '0509-1424',
    '0542-4010', '0571-4160',
  ]), profile, ie)!;
  expect(evaluation.profile.focusAreas).toEqual(['operations_logistics', 'organizational_management', 'information_systems']);
  expect(evaluation.unrecognized).toEqual({ focusAreas: ['robotics'], clusterIds: ['unknown'] });
  expect(evaluation.unsupportedProfileFields).toEqual(['avoidAreas']);
  expect(evaluation.missingCourseIds).toEqual(['0542-4010']);
  const byId = new Map(evaluation.courses.map(row => [row.courseId, row]));
  expect(byId.get('0542-4125')).toMatchObject({
    titleTopicHints: [], officialClusterMemberships: [{ category_id: 'operations_systems', evidence_id: 'tau:8913:2026:rama:14:kurs:0542-4125' }],
    titleTopicStatus: 'no_reviewed_selected_title_hint', syllabusTopicStatus: 'not_verified',
  });
  expect(byId.get('0571-4153')).toMatchObject({
    titleTopicHints: [{ area: 'operations_logistics', raw_title_phrase: 'מערכות לוגיסטיות', scope: 'title_only', evidence_ids: ['tau:8913:2026:rama:14:kurs:0571-4153'] }],
    offering: { status: 'not_offered', semesters: [], sourceYear: 2026 }, syllabusTopicStatus: 'not_verified',
  });
  expect(byId.get('0571-4175')?.titleTopicHints[0].area).toBe('organizational_management');
  expect(byId.get('0571-4160')?.titleTopicHints[0].area).toBe('information_systems');
  expect(byId.get('0509-1424')?.titleTopicHints).toEqual([]);
  expect(evaluation.courses).toHaveLength(5);
  expect(evaluation).not.toHaveProperty('fitScore');
  for (const row of evaluation.courses) expect(row).not.toHaveProperty('score');
});

test('actual preview whole-degree board courses resolve against the exact official reviewed source without widening early placement', () => {
  allowPreview();
  const early = loadLocalBoardJson(windowBoardId(ie, 1));
  const late = loadLocalBoardJson(ie);
  expect(early).not.toBeNull();
  expect(late).not.toBeNull();
  const courses = new Set<string>();
  for (const board of [early, late]) {
    for (const term of board.semesters) for (const row of term.courses) courses.add(row.course_id);
    for (const row of board.metadata.program_repository_courses) courses.add(row.course_id);
  }
  const choices = scopedDraftInterestChoices(ie)!;
  const evaluation = buildScopedDraftInterestEvaluation(plan([...courses]), {
    focusAreas: choices.focusAreas.map(x => x.id), clusterIds: choices.clusters.map(x => x.id),
  }, ie)!;
  expect(evaluation.courses).toHaveLength(64);
  expect(evaluation.courses.filter(row => row.titleTopicHints.length)).toHaveLength(40);
  expect(evaluation.courses.filter(row => row.officialClusterMemberships.length)).toHaveLength(26);
  expect(evaluation.courses.filter(row => row.offering.status === 'not_offered')).toHaveLength(5);
  expect(evaluation.courses.every(row => row.syllabusTopicStatus === 'not_verified')).toBe(true);
  expect(evaluation.missingCourseIds).not.toContain('0571-4160');
});

test('approved canonical IE ontology stays independent of title-only review preview', () => {
  const freeform = { focusAreas: [{ area: 'strength_analysis', weight: 1 }] };
  const me = 'mechanical_engineering_2027';
  const board = { semesters: [{ courses: [{ course_id: '0542-4010' }] }] };
  const before = buildGeneratePlanInterestEvaluation(plan(['0542-4010']), freeform, me);
  const fit = buildCourseFitByIdFromTopicProfiles(board, ['solid_mechanics'], me);
  const ieProfile = { focusAreas: [{ area: 'operations_logistics', weight: 1 }] };
  const ieBefore = buildGeneratePlanInterestEvaluation(plan(['0571-4153']), ieProfile, ie);
  allowPreview();
  for (const id of [me, 'electrical_engineering_2027', 'computer_science_2027', 'other:industrial_engineering_2027', 'industrial_engineering_2028']) {
    expect(scopedDraftInterestChoices(id)).toBeNull();
    expect(buildScopedDraftInterestEvaluation(plan(['0571-4160']), {}, id)).toBeNull();
  }
  expect(buildGeneratePlanInterestEvaluation(plan(['0542-4010']), freeform, me)).toEqual(before);
  expect(buildCourseFitByIdFromTopicProfiles(board, ['solid_mechanics'], me)).toEqual(fit);
  expect(buildGeneratePlanInterestEvaluation(plan(['0571-4153']), ieProfile, ie)).toEqual(ieBefore);
  expect(ieBefore.alignment.matchedCourseIds).toContain('0571-4153');
  expect(ACADEMIC_FOCUS_AREAS).toContain('operations_logistics');
  expect(capabilitiesFor(ie)).toEqual(['operations_logistics', 'management', 'information_systems_data', 'manufacturing', 'probability_statistics', 'ml_ai']);
});
