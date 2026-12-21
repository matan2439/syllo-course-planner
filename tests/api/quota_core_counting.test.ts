import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { recomputeRequirements } from '../../api/ai/requirements_recompute';
import { earlyYearHoursById } from '../../shared/planner/early_year_courses';

const boardsDir = join(__dirname, '..', '..', 'data', 'boards');

test('every shipped board snapshot counts each placed course once toward planned hours', () => {
  for (const file of readdirSync(boardsDir).filter((f) => f.endsWith('.json'))) {
    const board = JSON.parse(readFileSync(join(boardsDir, file), 'utf8'));
    const validation = board.metadata?.program_requirements_validation;
    if (!validation) continue;
    // An annual course occupies both halves of its year but its degree hours count once.
    const uniqueWeekly = new Map<string, number>();
    for (const semester of board.semesters ?? []) {
      for (const course of semester.courses ?? []) {
        if (!uniqueWeekly.has(course.course_id)) uniqueWeekly.set(course.course_id, course.weekly_hours ?? 0);
      }
    }
    const expected = Math.round([...uniqueWeekly.values()].reduce((a, b) => a + b, 0) * 10) / 10;
    expect({ file, planned: validation.planned_hours }).toEqual({ file, planned: expected });
  }
});

test('completed Years 1-2 credit is in weekly hours, the quota unit (not נק"ז credits)', () => {
  // The Years 1-2 window quota is the mandatory weekly load: 98 ש"ש for ME.
  // Summing credits (93) instead undercounts completed credit against the 185 ש"ש degree quota.
  const hours = earlyYearHoursById('mechanical_engineering_2027');
  expect(Math.round(Object.values(hours).reduce((a, b) => a + b, 0) * 10) / 10).toBe(98);
});

test('a named completed core course counts toward the core total, not only its subcategory', () => {
  const board = {
    metadata: {
      program_requirements_validation: { valid: false },
      program_requirements_categories: {
        total_required_hours: 185,
        core_courses_total_min: 6,
        mandatory_course_ids: [],
        categories: [
          { category_id: 'fluids', name_he: 'קורסי ליבה — זורמים', min_courses: 1, is_core: true, course_ids: ['0542-3000'] },
          { category_id: 'shaar_ruach', name_he: 'קורסי שער רוח', min_courses: 3, is_core: false, course_ids: ['0609-1005'] },
        ],
      },
      program_repository_courses: [
        { course_id: '0542-3000', weekly_hours: 3.5 },
        { course_id: '0609-1005', weekly_hours: 2 },
      ],
    },
    semesters: [],
  };
  const result = recomputeRequirements(board, [], {}, ['0542-3000'])!;
  expect(result.category_results.find((c) => c.category_id === 'fluids')?.selected_count).toBe(1);
  expect(result.core_courses_selected).toBe(1);
});
