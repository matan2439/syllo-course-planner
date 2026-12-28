import ieBoard from '../../data/boards/industrial_engineering_2027.json';
import { buildConstraintModel } from '../../api/ai/planner_model';
import { degreeRuleResults, validatePlanState } from '../../api/ai/planner_validate';
import { evaluateDegreeRules, type DegreeRule } from '../../shared/planner/degree-rules';
import { classifyDegreeRule } from '../../shared/planner/degree-rule-schema';
import ieSpec from '../../data/degrees/tau/industrial_engineering/2027/spec.json';
import { isServableProgramId } from '../../shared/programs';

const pair = ieSpec.course_rules.find(r => r.rule_id === 'concurrent-0571-4126-0571-4152')! as DegreeRule;
const [first, second] = pair.course_ids;
const A = 'year_3_semester_a', B = 'year_3_semester_b';
const evaluate = (placements: {courseId: string, semesterId: number|string}[], completedCourseIds: string[] = []) =>
  evaluateDegreeRules([pair], {placements, completedCourseIds})[0];

test('official IE cohort rule rejects split or out-of-window placements but never certifies the unknown cohort', () => {
  expect(classifyDegreeRule(pair)).toBe('evaluated_with_unmodeled_params');
  for (const semesterId of [5, 6, A, B]) {
    expect(evaluate([{courseId: first, semesterId}, {courseId: second, semesterId}]).status).toBe('needs_review');
  }
  expect(evaluate([{courseId: first, semesterId: 5}, {courseId: second, semesterId: 6}]).status).toBe('fail');
  expect(evaluate([{courseId: first, semesterId: 7}, {courseId: second, semesterId: 7}]).status).toBe('fail');
  expect(evaluate([{courseId: first, semesterId: 5}]).status).toBe('needs_review');
  expect(evaluate([{courseId: first, semesterId: 5}], [second]).status).toBe('needs_review');
  expect(evaluate([], [first, second]).status).toBe('needs_review');
  expect(evaluate([{courseId: first, semesterId: 'unknown'}, {courseId: second, semesterId: 5}]).status).toBe('needs_review');
  const simple = {...pair, params: {semesters:[5,6]}};
  expect(classifyDegreeRule(simple)).toBe('evaluated');
  expect(evaluateDegreeRules([simple], {placements: [{courseId:first,semesterId:5}, {courseId:second,semesterId:5}]})[0].status).toBe('pass');
  expect(classifyDegreeRule({...simple, course_ids:[first, first]})).toBe('malformed');
});

test('the exact IE board built from official facts carries the pair into both real validator and rule result', () => {
  expect(isServableProgramId('industrial_engineering_2027')).toBe(false);
  const model = buildConstraintModel(ieBoard, {});
  const state = {semesters: Object.fromEntries(ieBoard.semesters.map(s => [s.semester_id, s.courses.map(c => c.course_id)]))};
  const inA = state.semesters[A].includes(first) && state.semesters[A].includes(second);
  const from = inA ? A : B;
  const to = inA ? B : A;
  expect(state.semesters[from]).toEqual(expect.arrayContaining([first,second]));
  expect(degreeRuleResults(state, model).find(r => r.rule_id === pair.rule_id)?.status).toBe('needs_review');
  expect(validatePlanState(state, model).warnings.some(w => w.includes(pair.rule_id))).toBe(true);
  const split = {semesters: {...state.semesters, [from]:state.semesters[from].filter(id=>id!==second), [to]:[...state.semesters[to],second]}};
  expect(validatePlanState(split, model).errors.some(e=>e.includes(pair.rule_id))).toBe(true);
  // An atomic candidate containing both in the other permitted semester is
  // structurally allowed by the pair rule, but the cohort still needs review.
  const joined = {semesters: {...split.semesters, [from]:split.semesters[from].filter(id=>id!==first), [to]:[...split.semesters[to],first]}};
  expect(degreeRuleResults(joined, model).find(r => r.rule_id === pair.rule_id)?.status).toBe('needs_review');
});
