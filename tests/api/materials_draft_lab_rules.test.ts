import { validateCandidate } from '../../api/ai/planner_validate';
import { emptyState, type ConstraintModel } from '../../api/ai/planner_types';
import type { CourseProfile } from '../../api/ai/course_profile';
import materials from '../../data/degrees/tau/materials_engineering/2027/spec.json';
import facts from '../../data/degrees/tau/materials_engineering/2027/draft_facts.json';

const labChoice = materials.categories.find(c => c.category_id === 'advanced_lab_choice')!;
const LABS = labChoice.course_ids as Array<'0581-3132' | '0581-3134'>;
const SEMS = ['year_3_semester_a', 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b'];
const RULES = materials.course_rules.filter(r => r.rule_id.startsWith('advanced-lab-'));

function labModel(): ConstraintModel {
  // Lab-only slice of the real draft; this is NOT a complete degree plan.
  const profiles = new Map(LABS.map(id => {
    const fact = facts[id].programs['7843'];
    const p: CourseProfile = {
      course_id: id, name_he: id, category_id: labChoice.category_id, category_name_he: labChoice.name_he,
      is_mandatory: false, course_type: 'elective', placement_policy: 'elective',
      hours: fact.program.weekly_hours, offered_semesters: fact.offering.offered_semesters,
      effective_allowed_semesters: null, recommended_semester: null, allowed_semesters: null,
      program_allowed_semesters: null, prerequisites: [], corequisites: [], syllabus_url: null,
      syllabus_available: false, syllabus_summary_he: null, syllabus_topics_he: [], assessment_type: null,
      workload_score: null, difficulty_score: null, difficulty_level: null, grade_average: null,
      is_wanted: false, is_unwanted: false, excluded: false, exclusion_reason: null,
      data_confidence: 1, provenance: { source: null, data_quality: null, offering_source_url: fact.offering.url, name_source: null },
    };
    return [id, p];
  }));
  return {
    profiles, knownSemesterIds: SEMS, completedCourseIds: new Set(),
    requiredMandatoryCourseIds: [],
    categories: [{ id: labChoice.category_id, name: labChoice.name_he, required: labChoice.min_courses!,
      maxCourses: labChoice.max_courses!, candidateIds: LABS }],
    degreeRequiredHours: 3, priorHours: 0, maxHoursPerSemester: 22, hardCap: 26,
    disallowedCourseIds: new Set(), pinnedCourseIds: new Set(), wantedCourseIds: new Set(),
    degreeRules: RULES,
  };
}

describe('Materials draft actual lab rules through planner candidate validation', () => {
  test.each(LABS)('either %s alone in fourth-year A satisfies the lab slice', id => {
    const plan = emptyState(SEMS);
    plan.semesters['year_4_semester_a'] = [id];
    expect(validateCandidate(plan, labModel()).valid).toBe(true);
  });

  test.each(['year_3_semester_a', 'year_3_semester_b', 'year_4_semester_b'])(
    'wrong semester %s is rejected even when the course has normal A availability', sem => {
      for (const id of LABS) {
        const plan = emptyState(SEMS);
        plan.semesters[sem] = [id];
        const result = validateCandidate(plan, labModel());
        expect(result.legal).toBe(false);
        expect(result.errors.some(e => e.includes(`advanced-lab-window-${id}`))).toBe(true);
      }
    });

  test('taking both alternative labs cannot satisfy the slice', () => {
    const plan = emptyState(SEMS);
    plan.semesters['year_4_semester_a'] = LABS;
    const result = validateCandidate(plan, labModel());
    expect(result.legal).toBe(false);
    expect(result.errors.some(e => e.includes('advanced-lab-mutual-exclusion'))).toBe(true);
    expect(result.valid).toBe(false);
  });

  test('taking neither leaves the mandatory choice incomplete', () => {
    const result = validateCandidate(emptyState(SEMS), labModel());
    expect(result.valid).toBe(false);
    expect(result.unsatisfiedCategories).toContain(labChoice.category_id);
  });
});
