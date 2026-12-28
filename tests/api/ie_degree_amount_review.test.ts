import { readFileSync } from 'node:fs';
import { buildConstraintModel } from '../../api/ai/planner_model';
import { PlannerWorker } from '../../api/ai/planner_worker';
import { validateCandidate } from '../../api/ai/planner_validate';
import { emptyState } from '../../api/ai/planner_types';
import { recomputeRequirements } from '../../api/ai/requirements_recompute';
import { boardResponseToModel } from '../../shared/planner/adapters';
import { DEGREE_AMOUNT_REVIEW_WARNING } from '../../shared/planner/degree_amount_review';

const board = (file: string) => JSON.parse(readFileSync('data/boards/' + file + '.json', 'utf8'));
const id = 'industrial_engineering_2027';

test.each([id, 'industrial_engineering_years_1_2_2027'])('actual hidden %s source amounts never certify completion', filename => {
  const raw = board(filename);
  const review = raw.metadata.program_requirements_categories.degree_amount_review;
  expect(review).toMatchObject({ status: 'needs_review', reported_degree_semester_hours: 182,
    reported_mandatory_semester_hours: 152, listed_mandatory_semester_hours: 154,
    listed_mandatory_weighted_credits: 144, degree_weighted_credit_quota: null });
  expect(raw.metadata.program_requirements_validation.valid).toBe(false);
  const model = buildConstraintModel(raw, { programId: id, priorHours: 1000 });
  expect(model.degreeAmountReview).toEqual(review);
  const state = emptyState(model.knownSemesterIds);
  const report = validateCandidate(state, model);
  expect(report.degreeHours).toBeGreaterThanOrEqual(model.degreeRequiredHours);
  expect(report).toMatchObject({ valid: false, complete: false, degreeMet: false, degreeAmountReview: review });
  expect(report.errors).toContain(DEGREE_AMOUNT_REVIEW_WARNING);
  const worker = new PlannerWorker(model, state);
  expect(worker.isGoalReached()).toBe(false);
  expect(worker.explain().summary_he).toContain('182');
  expect(worker.explain().summary_he).toContain('152');
  expect(worker.explain().summary_he).toContain('154');
  expect(worker.explain().summary_he).toContain('144');
  expect(worker.explain().summary_he).toContain(DEGREE_AMOUNT_REVIEW_WARNING);
  const recomputed = recomputeRequirements(raw, raw.semesters.map((s: any) => ({
    semesterId: s.semester_id, courseIds: s.courses.map((c: any) => c.course_id),
  })), {}, [], [], { allowExplicitNoCoreMinimum: true });
  expect(recomputed).toMatchObject({ valid: false, degree_amount_review: review });
  expect(boardResponseToModel(raw).requirementsValidation).toMatchObject({
    valid: false, degreeAmountReview: review,
  });
});

test('malformed or mismatched source review cannot fall back to legacy pass', () => {
  const raw = board(id);
  raw.metadata.program_requirements_categories.degree_amount_review.scope.program_id = 'other';
  const model = buildConstraintModel(raw, { programId: id, priorHours: 1000 });
  expect(model.degreeAmountReview).toEqual({ status: 'needs_review', source_data_invalid: true });
  expect(validateCandidate(emptyState(model.knownSemesterIds), model).degreeMet).toBe(false);
});

test.each(['mechanical_engineering_2027', 'electrical_engineering_2027', 'computer_science_2027'])(
  'live %s keeps legacy default', filename => {
    const model = buildConstraintModel(board(filename), { programId: filename, priorHours: 1000 });
    expect(model).not.toHaveProperty('degreeAmountReview');
    expect(validateCandidate(emptyState(model.knownSemesterIds), model).degreeMet).toBe(true);
  },
);

test.each(['missing_scope', 'missing_source', 'unknown_weighted_total', 'one_sided'])(
  'unknown metric/source condition %s never becomes verified', condition => {
    const raw = board(id);
    const block = raw.metadata.program_requirements_categories;
    const review = block.degree_amount_review;
    if (condition === 'missing_scope') delete review.scope;
    if (condition === 'missing_source') review.mandatory_source_ids = [];
    if (condition === 'unknown_weighted_total') review.degree_weighted_credit_quota = 182;
    if (condition === 'one_sided') delete block.degree_amount_review;
    const model = buildConstraintModel(raw, { programId: id, priorHours: 1000 });
    expect(model.degreeAmountReview).toEqual({ status: 'needs_review', source_data_invalid: true });
    expect(validateCandidate(emptyState(model.knownSemesterIds), model)).toMatchObject({
      degreeMet: false, complete: false, valid: false,
    });
    expect(boardResponseToModel(raw).requirementsValidation).toMatchObject({
      valid: false, degreeAmountReview: { status: 'needs_review', source_data_invalid: true },
    });
  },
);
