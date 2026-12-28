import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '../../data/config/tau_engineering_humanities_2026_review.json';
import { humanitiesReviewOptions, reviewDraftHumanitiesChange } from '../../api/ai/tau_humanities_review';

const programId = 'industrial_engineering_2027';
const board = JSON.parse(readFileSync(resolve(process.cwd(), 'data/boards/industrial_engineering_2027.json'), 'utf8'));
const source = JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/tau_shaar_ruach_2026_reconciliation.json'), 'utf8'));
const semesterId = 'year_3_semester_a';
const otherTerm = 'year_4_semester_b';
const make = (courseIds: string[], id = semesterId) => ({ semesterId: id, courseIds });

test('source projection is exact and three real hidden drafts expose only sourced ordinary review options', () => {
  expect(manifest.courses).toEqual(source.courses.map((r: any) => ({
    course_id: r.course_id, name_he: r.name_he, handbook_hours: r.handbook_hours,
    handbook_credits: r.handbook_credits, schedule_semesters: r.schedule_semesters, review_flags: r.review_flags,
  })));
  expect(manifest.historical_ids).toEqual(source.old_catalog.normalized_ids);
  for (const id of [programId, 'industrial_engineering_years_1_2_2027',
    'biomedical_engineering_2027', 'materials_engineering_2027']) {
    const options = humanitiesReviewOptions(id)!;
    expect(options.ordinary_options).toHaveLength(74);
    expect(options.needs_review).toHaveLength(12);
    expect(options.historical_only_ids).toHaveLength(47);
    expect(options.ordinary_options.every(r => r.catalog_status === 'current_listed_not_mounted' && r.handbook_credits === 2)).toBe(true);
    expect(options.personal_eligibility_verified).toBe(false);
    expect(options.activation_allowed).toBe(false);
  }
});

test('actual IE board: retained old and flagged courses not rewritten; new, moved, duplicate, ordinary-unapproved and placeholders refuse', () => {
  const saved = [make(['0669-6175', '0608-1010'])];
  const before = JSON.stringify([board, saved]);
  expect(reviewDraftHumanitiesChange({ programId, boardJson: board, saved, proposed: saved }).allowed).toBe(true);
  // Actual non-humanities IE course (from canonical program category).
  expect(reviewDraftHumanitiesChange({ programId, boardJson: board, saved,
    proposed: [make([...saved[0].courseIds, '0542-4125'])] }).allowed).toBe(true);
  // Actual mandatory IE course represented on the authoritative board.
  expect(reviewDraftHumanitiesChange({ programId, boardJson: board, saved,
    proposed: [make(['0571-2901'])] }).allowed).toBe(true);
  const rows = humanitiesReviewOptions(programId)!;
  const testIds = [
    ...rows.needs_review.map(r => r.course_id), ...rows.historical_only_ids,
    ...rows.ordinary_options.map(r => r.course_id), '9999-9999',
    '0607-5402-01', 'shaar_ruach_placeholder_1',
  ];
  for (const id of testIds) {
    const result = reviewDraftHumanitiesChange({ programId, boardJson: board,
      saved, proposed: [...saved, make([id], otherTerm)] });
    expect(result).toEqual({ allowed: false, rejected: [{ semesterId: otherTerm, courseId: id }] });
  }
  expect(reviewDraftHumanitiesChange({ programId, boardJson: board, saved,
    proposed: [make([...saved[0].courseIds, '0669-6175'])] }).allowed).toBe(false);
  expect(reviewDraftHumanitiesChange({ programId, boardJson: board, saved, proposed: [] }).allowed).toBe(true);
  expect(JSON.stringify([board, saved])).toBe(before);
});

test('missing authoritative catalog fails new admission and live ME/EE/CS are unchanged', () => {
  expect(reviewDraftHumanitiesChange({ programId, boardJson: null, saved: [],
    proposed: [make(['0542-4125'])] }).allowed).toBe(false);
  for (const id of ['mechanical_engineering_2027', 'electrical_engineering_2027', 'computer_science_2027']) {
    expect(humanitiesReviewOptions(id)).toBeNull();
    expect(reviewDraftHumanitiesChange({ programId: id, boardJson: null, saved: [],
      proposed: [make(['0669-6175'])] }).allowed).toBe(true);
  }
});
