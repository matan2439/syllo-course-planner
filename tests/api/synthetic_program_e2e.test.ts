/**
 * One synthetic degree crossing every generic layer, data only — TS half.
 *
 * tests/fixtures/synthetic_program_e2e.json is a program that exists nowhere
 * in data/config or code; tests/test_synthetic_program_e2e.py proves the
 * Python half (registry, spec emission, onboarding, live-gate checks, the
 * real board build) and pins the built main board to
 * tests/fixtures/synthetic_program_board.json. This file feeds that exact
 * board through the TypeScript half: registry parse, general-requirement
 * placeholders, the planner constraint model (grouped min/max categories,
 * a cap-only category, a group minimum), completeness/goals, plan
 * validation and the course-rule evaluator. No layer may need to know this
 * program exists.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseRegistry, PROGRAM_REGISTRY } from '../../shared/programs';
import { programIdOfBoard, windowBoardId } from '../../shared/planner/window_board';
import { evaluateDegreeRules } from '../../shared/planner/degree-rules';
import {
  GATEWAY_PLACEHOLDER_IDS,
  isGatewayPlaceholderId,
  withGatewayPlaceholders,
} from '../../shared/planner/gateway-placeholder';
import { buildConstraintModel } from '../../api/ai/planner_model';
import { assessCompleteness, compareScore, scorePlan } from '../../api/ai/planner_goals';
import { validateCandidate, validatePlanState } from '../../api/ai/planner_validate';
import { emptyState, type PlanState } from '../../api/ai/planner_types';

const fixture = JSON.parse(readFileSync(
  join(__dirname, '../fixtures/synthetic_program_e2e.json'), 'utf-8'));
const rawBoard = JSON.parse(readFileSync(
  join(__dirname, '../fixtures/synthetic_program_board.json'), 'utf-8'));
const board = withGatewayPlaceholders(rawBoard);
// Years 1-2 mandatory credits (3.5 + 3) already accrued on the early board.
const model = buildConstraintModel(board, { priorHours: 6.5 });
const degreeRules = model.degreeRules!;

const [PH1, PH2] = GATEWAY_PLACEHOLDER_IDS;
function plan(over: Record<string, string[]> = {}): PlanState {
  const state = emptyState(model.knownSemesterIds);
  state.semesters['year_3_semester_a'] = ['0599-3001', '0599-3101', '0599-3201', '0599-3301', PH1];
  state.semesters['year_3_semester_b'] = ['0599-3102', PH2];
  state.semesters['year_4_semester_b'] = ['0599-4001'];
  for (const [sem, ids] of Object.entries(over)) state.semesters[sem] = ids;
  return state;
}

describe('synthetic program — registry and board identity', () => {
  test('the fixture entry parses under the same registry rules, unregistered', () => {
    expect(parseRegistry([fixture.registry_entry]).map((p) => p.id))
      .toEqual(['synthetic_degree_2027']);
    expect(PROGRAM_REGISTRY.some((p) => p.id === 'synthetic_degree_2027')).toBe(false);
  });

  test('early/main window board ids round-trip generically', () => {
    expect(windowBoardId('synthetic_degree_2027', 1)).toBe('synthetic_degree_years_1_2_2027');
    expect(programIdOfBoard('synthetic_degree_years_1_2_2027')).toBe('synthetic_degree_2027');
    expect(programIdOfBoard('synthetic_degree_2027')).toBe('synthetic_degree_2027');
  });
});

describe('synthetic program — general requirement placeholders', () => {
  test('the unverified pool ships empty; placeholders carry its minimum', () => {
    const rawRepo = rawBoard.metadata.program_repository_courses;
    expect(rawRepo.some((c: any) => c.category_id === 'shaar_ruach')).toBe(false);
    const placeholders = board.metadata.program_repository_courses
      .filter((c: any) => isGatewayPlaceholderId(c.course_id));
    expect(placeholders.map((c: any) => c.course_id)).toEqual([PH1, PH2]); // min_courses = 2
    // Named after this program's own general category, not a faculty default.
    expect(placeholders[0].name_he).toContain('שאר רוח סינתטיים');
    expect(placeholders[0].effective_allowed_semesters).toEqual(model.knownSemesterIds);
  });
});

describe('synthetic program — planner model from board data alone', () => {
  test('quota, mandatory, grouped min/max, cap-only and group minimum all derive', () => {
    expect(model.degreeRequiredHours).toBe(24);
    expect(model.knownSemesterIds).toEqual([
      'year_3_semester_a', 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b']);
    expect([...model.requiredMandatoryCourseIds].sort()).toEqual(['0599-3001', '0599-4001']);
    const cats = new Map(model.categories.map((c) => [c.id, c]));
    expect(cats.get('alpha')).toMatchObject(
      { required: 1, requiredCredits: 3, maxCourses: 2, maxCredits: 7 });
    // Cap-only: no minimum to satisfy, caps still hard.
    expect(cats.get('beta')).toMatchObject({ required: 0, maxCourses: 1, maxCredits: 2 });
    expect(cats.get('gamma')).toMatchObject({ required: 1, requiredCredits: 2 });
    expect(cats.get('group:foundation')).toMatchObject({ required: 2 });
    expect(cats.get('group:foundation')!.candidateIds.sort())
      .toEqual(['0599-3101', '0599-3102', '0599-3201', '0599-3202']);
    expect(cats.get('shaar_ruach')).toMatchObject({ required: 2 });
    expect(cats.get('shaar_ruach')!.candidateIds).toEqual([PH1, PH2, '0599-9001', '0599-9002']);
    // Both spec rules arrived on the board and into the model.
    expect(degreeRules.map((r: any) => r.rule_id))
      .toEqual(['excl-gamma', 'distinct-foundation']);
  });

  test('a complete synthetic plan is complete, legal and outranks an incomplete one', () => {
    const complete = plan();
    const assessment = assessCompleteness(complete, model);
    expect(assessment).toMatchObject({
      degreeMet: true, missingMandatory: [], unsatisfiedCategories: [],
      exceededCategories: [], overCapSemesters: [],
    });
    expect(assessment.degreeHours).toBe(26.5); // 6.5 prior + 20 placed
    expect(validatePlanState(complete, model)).toEqual({ valid: true, errors: [], warnings: [] });
    expect(validateCandidate(complete, model).valid).toBe(true);

    const missingBeta = plan({
      year_3_semester_a: ['0599-3001', '0599-3101', '0599-3301', PH1],
    });
    // The group minimum is still met by the two alpha courses; what breaks
    // is the distinct-categories rule — a completeness warning, not an error.
    expect(assessCompleteness(missingBeta, model).unsatisfiedCategories).toEqual([]);
    const validation = validatePlanState(missingBeta, model);
    expect(validation.valid).toBe(true);
    expect(validation.warnings.some((w) => w.startsWith('distinct-foundation:'))).toBe(true);
    // ...but the final candidate gate refuses it: unresolved degree rules
    // are errors there, so no such plan is ever presented as complete.
    const candidate = validateCandidate(missingBeta, model);
    expect(candidate.valid).toBe(false);
    expect(candidate.errors.some((e) => e.startsWith('distinct-foundation:'))).toBe(true);

    // Goal ranking: satisfying the gamma category outranks leaving it empty
    // at equal degree completion.
    const missingGamma = plan({
      year_3_semester_a: ['0599-3001', '0599-3101', '0599-3201', PH1],
    });
    expect(assessCompleteness(missingGamma, model).unsatisfiedCategories).toEqual(['gamma']);
    expect(compareScore(scorePlan(complete, model), scorePlan(missingGamma, model))).toBeGreaterThan(0);
  });

  test('caps and exclusions bite: cap-only overflow and both exclusive courses fail', () => {
    const overBetaCap = plan({
      year_3_semester_b: ['0599-3102', '0599-3202', PH2],
    });
    const capped = assessCompleteness(overBetaCap, model);
    expect(capped.exceededCategories).toEqual(['beta']);
    expect(capped.unsatisfiedCategories).toContain('beta');

    const bothGamma = plan({
      year_3_semester_b: ['0599-3102', '0599-3302', PH2],
    });
    const validation = validatePlanState(bothGamma, model);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.startsWith('excl-gamma:'))).toBe(true);
  });

  test('the evaluator judges the board-carried rules directly', () => {
    const placements = Object.entries(plan().semesters)
      .flatMap(([semesterId, ids]) => ids.map((courseId) => ({ courseId, semesterId })));
    expect(evaluateDegreeRules(degreeRules, { placements })
      .map((r) => [r.rule_id, r.status]))
      .toEqual([['excl-gamma', 'pass'], ['distinct-foundation', 'pass']]);
    expect(evaluateDegreeRules(degreeRules, { placements: [] })
      .map((r) => [r.rule_id, r.status]))
      .toEqual([['excl-gamma', 'pass'], ['distinct-foundation', 'fail']]);
  });
});
