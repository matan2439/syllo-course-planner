import type { DegreeRule } from './degree-rules';

/** Identity pin for the official current-TAU IE conditional pair. No personal
 * registrar assignment is known; a student's report is not certification. */
export const IE_COHORT_PROGRAM = 'industrial_engineering_2027';
export const IE_COHORT_RULE = 'concurrent-0571-4126-0571-4152';
export const IE_COHORT_COURSES = ['0571-4126', '0571-4152'] as const;
export const IE_COHORT_SEMESTERS = ['year_3_semester_a', 'year_3_semester_b'] as const;

export function isIeCohortMember(programId: string, courseId: string): boolean {
  return programId === IE_COHORT_PROGRAM && IE_COHORT_COURSES.some(id => id === courseId);
}

export function hasExactIeCohortRule(rules: readonly DegreeRule[] = []): boolean {
  const matching = rules.filter(rule => rule.rule_id === IE_COHORT_RULE);
  if (matching.length !== 1) return false;
  const rule = matching[0];
  return rule.kind === 'same_semester' && rule.course_ids.length === 2
    && IE_COHORT_COURSES.every(id => rule.course_ids.includes(id))
    && Array.isArray(rule.params?.semesters) && rule.params.semesters.length === 2
    && rule.params.semesters.includes(5) && rule.params.semesters.includes(6)
    && rule.params?.cohort_split === 'half the class in semester 5, half in semester 6'
    && rule.enforced_by === 'none';
}
