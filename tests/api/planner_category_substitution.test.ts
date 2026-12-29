/**
 * Regression: the AI planner must count one-way category substitution
 * (CS core -> elective) the same way validate/progress do
 * (requirements_recompute.test.ts, PR #340). Before this, planner category
 * accounting counted each category from its own pool only, so a plan whose
 * elective minimum was met by surplus core courses was judged incomplete
 * by assessCompleteness/scorePlan and the planner added unneeded electives;
 * completed surplus core likewise never reduced the remaining elective
 * requirement in buildConstraintModel.
 */

import { buildConstraintModel } from '../../api/ai/planner_model';
import {
  assessCompleteness,
  categoriesSatisfied,
  effectiveCategoryProgress,
  scorePlan,
} from '../../api/ai/planner_goals';
import { enumerateActions } from '../../api/ai/planner_actions';
import { emptyState, type PlanState } from '../../api/ai/planner_types';

// Same shape/numbers as the validate fixture: core min 3 courses / 12 ש"ס,
// elective min 3 / 9 ש"ס, core pool 4+4+4+3+3+3.
const CORE = [
  ['0368-3030', 4], ['0368-3049', 4], ['0368-3065', 4],
  ['0368-3075', 3], ['0368-3077', 3], ['0368-3080', 3],
] as const;
const ELECTIVE = [
  ['0368-3058', 3], ['0368-3076', 3], ['0368-3087', 3],
] as const;
const HOURS = new Map<string, number>([...CORE, ...ELECTIVE]);

function boardWith(extra: Record<string, unknown> = {}, totalHours = 128) {
  return {
    semesters: [
      { semester_id: 'year_3_semester_a', courses: [] },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
    metadata: {
      completed_course_ids: [],
      program_repository_courses: [...HOURS].map(([course_id, weekly_hours]) =>
        ({ course_id, weekly_hours, name_he: course_id })),
      program_requirements_categories: {
        total_required_hours: totalHours,
        categories: [
          { category_id: 'cs_core', name_he: 'ליבה', min_courses: 3, min_credits: 12,
            course_ids: CORE.map(([id]) => id) },
          { category_id: 'cs_elective', name_he: 'בחירה', min_courses: 3, min_credits: 9,
            course_ids: ELECTIVE.map(([id]) => id) },
        ],
        ...(extra.category_substitutions
          ? { category_substitutions: extra.category_substitutions } : {}),
      },
      ...(extra.degree_rules ? { degree_rules: extra.degree_rules } : {}),
    },
  } as any;
}

const SUBSTITUTION = [{ rule_id: 'core-substitutes-elective-one-way',
  from_category: 'cs_core', to_category: 'cs_elective' }];

function stateWith(model: ReturnType<typeof buildConstraintModel>, ids: string[]): PlanState {
  const state = emptyState(model.knownSemesterIds);
  state.semesters['year_3_semester_a'] = [...ids];
  return state;
}

describe('planner one-way category substitution (CS core -> elective)', () => {
  test('placed surplus core satisfies elective in completeness and scoring', () => {
    const model = buildConstraintModel(boardWith({ category_substitutions: SUBSTITUTION }));
    expect(model.categorySubstitutions).toEqual([
      { fromCategoryId: 'cs_core', toCategoryId: 'cs_elective' },
    ]);
    const state = stateWith(model, CORE.map(([id]) => id));
    const progress = effectiveCategoryProgress(state, model).get('cs_elective')!;
    // Same allocation validate chooses: retain 4+4+4, surplus 3+3+3.
    expect(progress).toMatchObject({ count: 3, credits: 9, rawCount: 0, substitutedCount: 3 });
    expect(assessCompleteness(state, model).unsatisfiedCategories).toEqual([]);
    expect(categoriesSatisfied(state, model)).toBe(2);
    expect(scorePlan(state, model)[2]).toBe(1); // requirements_category goal
  });

  test('reverse never counts: elective surplus does not satisfy core', () => {
    const model = buildConstraintModel(boardWith({ category_substitutions: SUBSTITUTION }));
    const state = stateWith(model, [...ELECTIVE.map(([id]) => id), '0368-3030', '0368-3049']);
    expect(assessCompleteness(state, model).unsatisfiedCategories).toEqual(['cs_core']);
    expect(categoriesSatisfied(state, model)).toBe(1);
  });

  test('without a recorded substitution the same plan stays incomplete (generic, not CS-hardcoded)', () => {
    const model = buildConstraintModel(boardWith());
    expect(model.categorySubstitutions).toBeUndefined();
    const state = stateWith(model, CORE.map(([id]) => id));
    expect(assessCompleteness(state, model).unsatisfiedCategories).toEqual(['cs_elective']);
  });

  test('older boards derive the substitution from degree_rules', () => {
    const model = buildConstraintModel(boardWith({ degree_rules: [{
      rule_id: 'core-substitutes-elective-one-way', kind: 'prerequisite_substitute',
      course_ids: CORE.map(([id]) => id),
      params: { from_category: 'cs_core', to_category: 'cs_elective',
        one_way: true, reverse_allowed: false },
    }] }));
    const state = stateWith(model, CORE.map(([id]) => id));
    expect(assessCompleteness(state, model).unsatisfiedCategories).toEqual([]);
  });

  test('completed surplus core reduces the remaining elective requirement', () => {
    const model = buildConstraintModel(
      boardWith({ category_substitutions: SUBSTITUTION }),
      { completedCourseIds: CORE.map(([id]) => id) },
    );
    const elective = model.categories.find(c => c.id === 'cs_elective')!;
    expect(elective.required).toBe(0);
    expect(elective.requiredCredits).toBe(0);
    const progress = model.academicProgress!.categories
      .find(c => c.categoryId === 'cs_elective')!;
    expect(progress.substitutedCount).toBe(3);
    expect(progress.substitutedBy).toEqual(['0368-3075', '0368-3077', '0368-3080']);
  });

  test('completed core meeting its minimum exactly leaves elective untouched; one extra reduces it', () => {
    const exact = buildConstraintModel(
      boardWith({ category_substitutions: SUBSTITUTION }),
      { completedCourseIds: ['0368-3030', '0368-3049', '0368-3065'] },
    );
    expect(exact.categories.find(c => c.id === 'cs_elective'))
      .toMatchObject({ required: 3, requiredCredits: 9 });

    const oneExtra = buildConstraintModel(
      boardWith({ category_substitutions: SUBSTITUTION }),
      { completedCourseIds: ['0368-3030', '0368-3049', '0368-3065', '0368-3075'] },
    );
    expect(oneExtra.categories.find(c => c.id === 'cs_elective'))
      .toMatchObject({ required: 2, requiredCredits: 6 });
  });

  test('planner offers surplus core as elective filler and stops offering electives once satisfied', () => {
    // Degree hours already met by the placed core, so degree-hour fill
    // (group 4) cannot be what proposes the extra core course.
    const model = buildConstraintModel(
      boardWith({ category_substitutions: SUBSTITUTION }, 12));
    const coreMet = stateWith(model, ['0368-3030', '0368-3049', '0368-3065']);
    const adds = enumerateActions(coreMet, model)
      .filter(a => a.type === 'ADD_COURSE')
      .map(a => (a as { courseId: string }).courseId);
    expect(adds).toContain('0368-3075'); // surplus core fills elective
    expect(adds).toContain('0368-3058'); // ordinary elective still offered

    const satisfiedModel = buildConstraintModel(
      boardWith({ category_substitutions: SUBSTITUTION }, 21));
    const allCore = stateWith(satisfiedModel, CORE.map(([id]) => id));
    const satisfiedAdds = enumerateActions(allCore, satisfiedModel)
      .filter(a => a.type === 'ADD_COURSE');
    expect(satisfiedAdds).toEqual([]); // no unneeded electives proposed
  });
});
