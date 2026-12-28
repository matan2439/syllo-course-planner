/** Review-only contract. Never imported by runtime, no live enrollment authority. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { recomputeRequirements } from '../../api/ai/requirements_recompute';

type Placement = { semesterId: string; courseIds: readonly string[] };
type Scope = { programId: string; institution: string; sourceYear: number; status: string; tcid: string };
type SourceRow = { course_id: string; handbook_hours: number; handbook_credits: number; review_flags: string[] };
const evidence = JSON.parse(readFileSync(resolve(process.cwd(),
  'tests/fixtures/tau_shaar_ruach_2026_reconciliation.json'), 'utf8'));
const rows = evidence.courses as SourceRow[];
const membership = new Set(rows.map(row => row.course_id));
const ordinary = new Set(rows.filter(row => row.review_flags.length === 0
  && row.handbook_hours === 2 && row.handbook_credits === 2).map(row => row.course_id));
const expectedScope: Record<string, string> = {
  biomedical_engineering_2027: '7623', materials_engineering_2027: '7843',
};
const category = 'shaar_ruach';

/** Strict canonical base course identity, not a lossy normalizer of group suffixes. */
function baseId(raw: string): string | null {
  const match = /^([0-9]{4})[-.]?([0-9]{4})$/.exec(raw);
  return match ? match.slice(1).join('-') : null;
}

/** Scope object and saved board must come from trusted server state in a future integration.
 * A caller's requested category or arbitrary course metadata cannot override membership.
 * The entire function is a detached review simulation; default mode is unchanged legacy.
 */
function review(
  board: any, saved: readonly Placement[], proposed: readonly Placement[],
  completed: readonly string[], anonymousCounts: Record<string, number>,
  knownNonHumanities: ReadonlySet<string>, scope?: Scope,
) {
  if (!scope) return { legacy: true as const, validation: recomputeRequirements(board, proposed, anonymousCounts, completed, completed) };
  if (scope.institution !== 'tau' || scope.sourceYear !== 2026 || scope.status !== 'draft'
      || expectedScope[scope.programId] !== scope.tcid || !scope.tcid
      || evidence.source_year !== 2026 || evidence.handbook.tcid !== '7739'
      || membership.size !== 86 || ordinary.size !== 74) {
    throw new Error('Unverified draft scope');
  }
  const historical = new Set<string>(evidence.old_catalog.normalized_ids);
  if ([...knownNonHumanities].some(id => baseId(id) !== id || membership.has(id) || historical.has(id))) {
    throw new Error('Category overlap or noncanonical identity requires review');
  }
  if (board.metadata.program_requirements_categories.categories.some((cat: any) =>
    cat.category_id !== category && cat.course_ids.some((raw: string) => membership.has(baseId(raw) ?? '')))) {
    throw new Error('Category overlap requires review');
  }
  // Retention means exact course+semester occurrence, not permission to move,
  // duplicate, change groups, or re-add previously deleted courses.
  const retained = new Map<string, number>();
  for (const sem of saved) for (const id of sem.courseIds) {
    const key = JSON.stringify([sem.semesterId, id]);
    retained.set(key, (retained.get(key) ?? 0) + 1);
  }
  const countable = (raw: string) => {
    const id = baseId(raw);
    return id !== null && (ordinary.has(id) || knownNonHumanities.has(id));
  };
  const rejectedNew: Array<{ semesterId: string; courseId: string }> = [];
  const retainedForReview: Array<{ semesterId: string; courseId: string }> = [];
  const visible = proposed.map(sem => ({ semesterId: sem.semesterId, courseIds: [...sem.courseIds] }));
  const accounting = proposed.map(sem => ({
    semesterId: sem.semesterId, courseIds: sem.courseIds.flatMap(raw => {
      const key = JSON.stringify([sem.semesterId, raw]);
      const prior = retained.get(key) ?? 0;
      if (prior) retained.set(key, prior - 1);
      if (countable(raw)) return [baseId(raw)!];
      const item = { semesterId: sem.semesterId, courseId: raw };
      (prior ? retainedForReview : rejectedNew).push(item);
      return [];
    }),
  }));
  // Accounting is a new detached copy, never a mutation or replacement of
  // saved placements. Canonical nominal hours for ordinary rows come only from
  // evidence. Strip general rows from the board's own historic course list,
  // which otherwise takes precedence over the repository in recompute.
  const accountingBoard = {
    ...board,
    semesters: (board.semesters ?? []).map((sem: any) => ({
      ...sem, courses: (sem.courses ?? []).filter((c: any) => knownNonHumanities.has(baseId(c.course_id) ?? '')),
    })),
    metadata: {
      ...board.metadata,
      completed_course_ids: (board.metadata.completed_course_ids ?? []).filter(countable).map(baseId),
      program_repository_courses: [
        ...(board.metadata.program_repository_courses ?? []).filter((c: any) =>
          knownNonHumanities.has(baseId(c.course_id) ?? '')),
        ...[...ordinary].map(course_id => ({ course_id, weekly_hours: 2 })),
      ],
      program_requirements_categories: {
        ...board.metadata.program_requirements_categories,
        categories: board.metadata.program_requirements_categories.categories.map((c: any) =>
          c.category_id === category ? { ...c, course_ids: [...ordinary], min_courses: 0, min_credits: 6, needs_review: true }
            : c),
      },
    },
  };
  const identified = completed.filter(countable).map(id => baseId(id)!);
  const counts = { ...anonymousCounts };
  delete counts[category]; // no verified identity or recognition weight
  const validation = recomputeRequirements(accountingBoard, accounting, counts, identified, identified);
  return {
    legacy: false as const, visible, accounting, rejectedNew, retainedForReview,
    reviewAdmission: rejectedNew.length === 0, activationAllowed: false as const,
    personalEligibilityVerified: false as const, validation,
  };
}

function board() {
  return {
    semesters: [{ courses: [{ course_id: '0669-6175', weekly_hours: 4 }, { course_id: '0607-5402', weekly_hours: 99 }] }],
    metadata: {
      completed_course_ids: ['0608-2105'],
      program_requirements_validation: {},
      program_requirements_categories: { total_required_hours: 6, core_courses_total_min: 0,
        mandatory_course_ids: [], categories: [
          { category_id: category, is_core: false, min_courses: 3, min_credits: 6,
            course_ids: ['0669-6175', '0608-2105', '0607-5402', '9999-9999'] },
        ],
      },
      program_repository_courses: [{ course_id: '9999-9999', weekly_hours: 2 }],
    },
  };
}
const scope: Scope = { institution: 'tau', programId: 'biomedical_engineering_2027',
  sourceYear: 2026, status: 'draft', tcid: '7623' };
const knownNonHumanities = new Set<string>();
const semesterId = 'year_3_semester_a';

test('unflagged ordinary nominal credit only; existing reviewed placements preserved and not counted', () => {
  const initial = board();
  const saved = [{ semesterId, courseIds: ['0669-6175', '9999-9999'] }];
  const proposed = [{ semesterId, courseIds: [...saved[0].courseIds, '0607-5402'] }];
  const before = JSON.stringify([initial, saved, proposed]);
  const result = review(initial, saved, proposed, ['0608-2105'], { [category]: 3 }, knownNonHumanities, scope);
  if (result.legacy) throw new Error('expected guarded rehearsal');
  expect(result.visible).toEqual(proposed);
  expect(result.retainedForReview.map(row => row.courseId)).toEqual(saved[0].courseIds);
  expect(result.rejectedNew).toEqual([]);
  expect(result.validation?.planned_hours).toBe(2);
  expect(result.validation?.category_results[0]).toMatchObject({
    selected_count: 1, selected_credits: 2, missing_credits: 4, satisfied: false, needs_review: true,
  });
  expect(result.activationAllowed).toBe(false);
  expect(result.personalEligibilityVerified).toBe(false);
  expect(JSON.stringify([initial, saved, proposed])).toBe(before);
});

test('all flagged rows, unknown courses, moved/duplicate saved exceptions and section IDs are new refusals', () => {
  const flagged = rows.filter(r => !ordinary.has(r.course_id)).map(r => r.course_id);
  expect(flagged).toHaveLength(12);
  const saved = [{ semesterId, courseIds: ['0669-6175'] }];
  const proposed = [{ semesterId, courseIds: ['0669-6175', '0669-6175', ...flagged.filter(id => id !== '0669-6175'), '9999-9999', '0607-5402-01'] },
    { semesterId: 'year_3_semester_b', courseIds: ['0669-6175'] }];
  const result = review(board(), saved, proposed, flagged, { [category]: 99 }, knownNonHumanities, scope);
  if (result.legacy) throw new Error('expected guarded rehearsal');
  expect(result.retainedForReview).toHaveLength(1);
  expect(result.rejectedNew).toHaveLength(15);
  expect(result.reviewAdmission).toBe(false);
  expect(result.validation?.planned_hours).toBe(0);
  expect(result.validation?.category_results[0]).toMatchObject({ selected_count: 0, selected_credits: 0, satisfied: false });
});

test('legacy remains unchanged; wrong source year, live status, cross-program TCID and overlaps refuse', () => {
  const initial = board();
  const proposed = [{ semesterId, courseIds: ['0669-6175'] }];
  const legacy = review(initial, [], proposed, [], {}, knownNonHumanities);
  expect(legacy.validation).toEqual(recomputeRequirements(initial, proposed, {}, [], []));
  for (const change of [{ sourceYear: 2025 }, { status: 'live' }, { tcid: '7843' },
      { institution: 'other' }, { programId: 'mechanical_engineering_2027' }]) {
    expect(() => review(initial, [], proposed, [], {}, knownNonHumanities, { ...scope, ...change })).toThrow('Unverified draft scope');
  }
  expect(() => review(initial, [], proposed, [], {}, new Set(['0669-6175']), scope)).toThrow('overlap');
  const mat = review(initial, [], [], [], {}, knownNonHumanities,
    { ...scope, programId: 'materials_engineering_2027', tcid: '7843' });
  expect(mat.legacy).toBe(false);
});
