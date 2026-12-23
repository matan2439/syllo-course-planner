/**
 * Benchmark gap #2 (23.12.2026): displayed proposal workload was plan-only,
 * hiding the load the student already had in a semester, and a course with
 * unknown hours silently counted as 0.
 */
import { existingLoadBasis, semesterLoads, workloadOf } from '../../api/ai/workload';
import { buildPlanAlternatives } from '../../api/ai/plan_alternatives';

const hours = (table: Record<string, number | null>) => (id: string) => table[id] ?? null;

describe('workloadOf — augmented-board basis', () => {
  test('27 ש״ש already in the semester + 8 added there → peak 35, not 8', () => {
    const workload = workloadOf(
      [{ semesterId: 'year_3_semester_a', courseIds: ['NEW-1', 'NEW-2'] }],
      hours({ 'OLD-1': 15, 'OLD-2': 12, 'NEW-1': 4, 'NEW-2': 4 }),
      new Map([['year_3_semester_a', ['OLD-1', 'OLD-2']]]),
    );
    expect(workload.peakHours).toBe(35);
    expect(workload.totalHours).toBe(35);
    expect(workload.partial).toBe(false);
  });

  test('an existing semester the plan does not cover still sets the peak', () => {
    const workload = workloadOf(
      [{ semesterId: 'year_4_semester_a', courseIds: ['NEW-1'] }],
      hours({ 'OLD-1': 27, 'NEW-1': 8 }),
      new Map([['year_3_semester_a', ['OLD-1']]]),
    );
    expect(workload.peakHours).toBe(27);
    expect(workload.totalHours).toBe(35);
    expect(workload.activePeriods).toBe(2);
  });

  test('a course without known hours marks the load partial instead of counting a silent 0', () => {
    const loads = semesterLoads(
      [{ semesterId: 'year_3_semester_a', courseIds: ['NEW-1'] }],
      hours({ 'NEW-1': 8 }),
      new Map([['year_3_semester_a', ['MYSTERY-1']]]),
    );
    expect(loads).toEqual([{
      semesterId: 'year_3_semester_a', hours: 8, partial: true, unknownCourseIds: ['MYSTERY-1'],
    }]);
    const workload = workloadOf(
      [{ semesterId: 'year_3_semester_a', courseIds: ['NEW-1'] }],
      hours({ 'NEW-1': 8 }),
      new Map([['year_3_semester_a', ['MYSTERY-1']]]),
    );
    expect(workload.partial).toBe(true);
    expect(workload.unknownCourseIds).toEqual(['MYSTERY-1']);
  });

  test('a course already in the plan is not double-counted via the existing basis', () => {
    const workload = workloadOf(
      [{ semesterId: 'year_3_semester_a', courseIds: ['KEPT-1'] }],
      hours({ 'KEPT-1': 27 }),
      new Map([['year_3_semester_a', ['KEPT-1']]]),
    );
    expect(workload.peakHours).toBe(27);
  });
});

describe('existingLoadBasis — what survives a proposal', () => {
  const committed = new Map([
    ['year_3_semester_a', ['DONE-1', 'REMOVED-1', 'UNMANAGED-1']],
    ['year_3_semester_b', ['UNTOUCHED-1']],
  ]);
  const basis = existingLoadBasis(committed, new Set(['year_3_semester_a']), {
    isCompleted: (id) => id === 'DONE-1',
    isManaged: (id) => id !== 'UNMANAGED-1',
  });

  test('completed and proposal-removed courses do not load their semester', () => {
    expect(basis.get('year_3_semester_a')).toEqual(['UNMANAGED-1']);
  });

  test('a semester outside the plan keeps its existing load', () => {
    expect(basis.get('year_3_semester_b')).toEqual(['UNTOUCHED-1']);
  });
});

describe('buildPlanAlternatives — alternatives carry the same basis', () => {
  const candidate = (id: string, courseIds: string[]) => ({
    id, normalizedIdentity: id, valid: true, validationErrors: [], nonDominated: true,
    rank: id === 'a' ? 1 : 2, composedUtility: 0, objectiveScores: [],
    state: { semesters: { year_3_semester_a: courseIds } },
  }) as any;
  const model = {
    profiles: new Map([
      ['OLD-1', { hours: 27, name_he: 'קיים' }],
      ['NEW-1', { hours: 8, name_he: 'חדש' }],
      ['NEW-2', { hours: 4, name_he: 'חדש 2' }],
    ]),
    completedCourseIds: new Set<string>(),
  } as any;

  test('peak includes the 27 ש״ש already in the semester: 27 + 8 = 35', () => {
    const alternatives = buildPlanAlternatives({
      candidates: [candidate('a', ['NEW-1']), candidate('b', ['NEW-2'])],
      selectedId: 'a', model, constraintFingerprint: 'cf', snapshotId: 's',
      profileVersion: 1, objectiveIds: [],
      existingBySemester: new Map([['year_3_semester_a', ['OLD-1']]]),
    });
    expect(alternatives).toHaveLength(2);
    expect(alternatives.find((a) => a.candidateId === 'a')!.workload.peakHours).toBe(35);
    expect(alternatives.find((a) => a.candidateId === 'b')!.workload.peakHours).toBe(31);
  });
});
