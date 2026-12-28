import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { recomputeRequirements } from '../../api/ai/requirements_recompute';
import { mountCurrentIeHumanitiesForReview, recomputeMountedIeReviewRequirements, reviewDraftHumanitiesChange } from '../../api/ai/tau_humanities_review';

const programId = 'industrial_engineering_2027';
const original = JSON.parse(readFileSync(resolve(process.cwd(), 'data/boards/industrial_engineering_2027.json'), 'utf8'));
const semesterId = 'year_3_semester_a';
const otherTerm = 'year_3_semester_b';
const make = (courseIds: string[], semester = semesterId) => ({ semesterId: semester, courseIds });

test('detached exact IE fixture mounts 74 ordinary current options with nominal source hours; historical details retained separately', () => {
  const before = JSON.stringify(original);
  const mounted = mountCurrentIeHumanitiesForReview(programId, original);
  const ordinary = mounted.metadata.program_repository_courses.filter((r: any) => r.category_id === 'shaar_ruach');
  expect(ordinary).toHaveLength(74);
  expect(ordinary.every((row: any) => row.weekly_hours === 2 && row.credits === 2 && row.official_data_year === 2026)).toBe(true);
  expect(ordinary.find((r: any) => r.course_id === '0607-5402')).toMatchObject({ offered_semesters: ['A'], syllabus_url: null });
  expect(ordinary.find((r: any) => r.course_id === '0669-6175')).toBeUndefined();
  expect(ordinary.find((r: any) => r.course_id === '0608-1010')).toBeUndefined();
  expect(mounted.metadata.humanities_review.historical_course_details).toHaveLength(88);
  expect(mounted.metadata.humanities_review.historical_course_details.some((r: any) => r.course_id === '0669-6175')).toBe(true);
  expect(mounted.metadata.program_requirements_categories.categories.find((r: any) => r.category_id === 'shaar_ruach'))
    .toMatchObject({ needs_review: true, min_courses: 0, min_credits: 6 });
  expect(JSON.stringify(original)).toBe(before);
  expect(mounted.semesters).toEqual(original.semesters);
  expect(() => mountCurrentIeHumanitiesForReview('biomedical_engineering_2027', original)).toThrow();
  expect(() => mountCurrentIeHumanitiesForReview(programId, { ...original,
    metadata: { ...original.metadata, board_data_version: 'older' } })).toThrow();
});

test('same authoritative gate admits sourced ordinary nominal review selection only in mounted exact hidden fixture', () => {
  const mounted = mountCurrentIeHumanitiesForReview(programId, original);
  const saved = [make(['0669-6175', '0608-1010'])];
  expect(reviewDraftHumanitiesChange({ programId, boardJson: mounted, saved,
    proposed: [make([...saved[0].courseIds, '0607-5402'])] }).allowed).toBe(true);
  // Source A term; wrong term, flagged, historical only, outside, placeholder and sections refused.
  for (const id of ['0607-5402', '0669-6175', '0608-1010', '9999-9999', 'shaar_ruach_placeholder_1', '0607-5402-01']) {
    expect(reviewDraftHumanitiesChange({ programId, boardJson: mounted, saved,
      proposed: [...saved, make([id], otherTerm)] }).allowed).toBe(false);
  }
  // JSON marker cannot be replayed as authorization by a client or persisted stale board.
  expect(reviewDraftHumanitiesChange({ programId, boardJson: JSON.parse(JSON.stringify(mounted)), saved: [],
    proposed: [make(['0607-5402'])] }).allowed).toBe(false);
  expect(reviewDraftHumanitiesChange({ programId: 'biomedical_engineering_2027', boardJson: mounted, saved: [],
    proposed: [make(['0607-5402'])] }).allowed).toBe(false);
  expect(reviewDraftHumanitiesChange({ programId, boardJson: original, saved: [],
    proposed: [make(['0607-5402'])] }).allowed).toBe(false);
});

test('actual nominal requirements validator counts current ordinary only; old reviewed placements are untouched', () => {
  const mounted = mountCurrentIeHumanitiesForReview(programId, original);
  const proposed = [make(['0669-6175', '0608-1010', '9999-9999', '0607-5402']), make(['0609-1003'], otherTerm)];
  const before = JSON.stringify(proposed);
  // Real IE explicitly has no core-count minimum, but does have credit minimums.
  // The legacy recompute guard returns null; detached opt-in is deliberate.
  expect(original.metadata.program_requirements_categories.core_courses_total_min).toBeNull();
  expect(recomputeRequirements(mounted, proposed)).toBeNull();
  const { core_courses_total_min: omitted, ...missingCore } = mounted.metadata.program_requirements_categories;
  expect(omitted).toBeNull();
  expect(recomputeRequirements({ ...mounted, metadata: {
    ...mounted.metadata, program_requirements_categories: missingCore,
  } }, proposed, {}, [], [], { allowExplicitNoCoreMinimum: true })).toBeNull();
  const accounting = recomputeMountedIeReviewRequirements(mounted, proposed, { shaar_ruach: 9 }, ['0669-6175'], ['0608-1010']);
  // 0609-1003 currently A, not B; exclude unsupported term in accounting.
  expect(accounting.nominal?.planned_hours).toBe(2);
  expect(accounting.nominal?.category_results.find(row => row.category_id === 'shaar_ruach'))
    .toMatchObject({ selected_count: 1, selected_credits: 2, missing_credits: 4, needs_review: true });
  expect(accounting.accounting).toEqual([make(['0607-5402']), make([], otherTerm)]);
  expect(accounting.activationAllowed).toBe(false);
  expect(accounting.degreeRulesVerified).toBe(false);
  expect(accounting.nominal?.core_courses_total_min).toBeNull();
  expect(JSON.stringify(proposed)).toBe(before);
});
