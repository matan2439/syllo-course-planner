import { readFileSync } from 'fs';
import { join } from 'path';
import { buildModel } from '../../api/ai/generate-plan';
import { gatewayAssessmentType, gatewayAssessmentMismatchIds } from '../../api/ai/gateway_assessment';
import { applyConversationClarificationAnswers } from '../../api/ai/conversation_clarification';
import { prepareManualCourseAdd } from '../../api/ai/manual_board_edit_service';
import {
  gatewayPaperPreferenceFitById, gatewayAssessmentNoteHe, GATEWAY_PAPER_SOFT_FIT,
} from '../../api/ai/gateway_assessment';
import { buildPlanAlternatives } from '../../api/ai/plan_alternatives';

const board = JSON.parse(readFileSync(join(__dirname, '../../data/boards/mechanical_engineering_2027.json'), 'utf-8'));
const course = (id: string) => board.metadata.program_repository_courses.find((c: any) => c.course_id === id);

test('classifies שער רוח assessment types from the official syllabus line', () => {
  expect(gatewayAssessmentType(course('0609-1005'))).toBe('final_exam');
  expect(gatewayAssessmentType(course('0609-1003'))).toBe('paper');
  expect(gatewayAssessmentType({ syllabus_assessment_he: 'בחינת בית ייתכנו מטלות' })).toBe('home_exam');
  expect(gatewayAssessmentType({ syllabus_assessment_he: 'ייתכנו מטלות נוספות' })).toBeNull();
});

test('a paper-only preference hard-blocks exam שער רוח courses from planning', () => {
  const mismatched = gatewayAssessmentMismatchIds(board, ['paper']);
  expect(mismatched).toContain('0609-1005');
  expect(mismatched).not.toContain('0609-1003');

  const model = buildModel(board, {}, { gateway_assessment_types: ['paper'], disallowed_course_ids: ['X'] });
  expect(model.disallowedCourseIds.has('0609-1005')).toBe(true);
  expect(model.disallowedCourseIds.has('0609-1003')).toBe(false);
  expect(model.disallowedCourseIds.has('X')).toBe(true);
  expect(buildModel(board, {}, {}).disallowedCourseIds.has('0609-1005')).toBe(false);
});

test('a course already on the board is never blocked by the assessment choice', () => {
  const ctx = { semesters: [{ id: 'year_3_semester_a', courses: [{ course_id: '0609-1005' }] }] };
  expect(buildModel(board, ctx, { gateway_assessment_types: ['paper'] }).disallowedCourseIds.has('0609-1005')).toBe(false);
});

test('the student can still add an unticked-type course by hand', () => {
  const A = 'year_3_semester_a';
  const tiny = {
    semesters: [{ semester_id: A, courses: [] }],
    metadata: {
      program_requirements_categories: { total_required_hours: 2, categories: [] },
      program_repository_courses: [{
        course_id: 'G-1', name_he: 'G', weekly_hours: 2, category_id: 'shaar_ruach', offered_semesters: [A],
        prerequisites: [], syllabus_assessment_he: 'בחינה סופית',
      }],
    },
  };
  const context = {
    ownerId: 'o'.repeat(43), programId: 'test_program_2027', digest: 'd', updatedAt: 1,
    personalStatus: { completed: [], currently_taking: [], completed_knowledge: { status: 'known' } },
    planContext: { semesters: [], personal_status: { completed: [], currently_taking: [], completed_knowledge: { status: 'known' } } },
    preferences: { gateway_assessment_types: ['paper'] },
  };
  expect(buildModel(tiny, {}, { gateway_assessment_types: ['paper'] }).disallowedCourseIds.has('G-1')).toBe(true);
  const result = prepareManualCourseAdd({
    boardJson: tiny, context: context as never, currentBoard: null,
    request: { operation: 'add_course', program_id: 'test_program_2027', expected_board_version: null,
      operation_id: 'edit_0123456789abcdef', course_id: 'G-1', semester_id: A, academic_status_digest: 'd' },
  });
  expect(result).toEqual(expect.objectContaining({ ok: true }));
});

test('the profile panel answer lands in the stored preferences', () => {
  const result = applyConversationClarificationAnswers({
    programId: 'mechanical_engineering_2027',
    personalStatus: {},
    planContext: {},
    preferences: {},
    answers: [{ questionId: 'gateway_assessment', value: ['paper', 'home_exam'] }],
  });
  expect(result.preferences).toEqual({ gateway_assessment_types: ['paper', 'home_exam'] });
  expect(result.changed).toBe(true);

  const invalid = applyConversationClarificationAnswers({
    programId: 'mechanical_engineering_2027', personalStatus: {}, planContext: {}, preferences: {},
    answers: [{ questionId: 'gateway_assessment', value: ['oral'] }],
  });
  expect(invalid.preferences).toEqual({});
  expect(invalid.invalidAnswers).toHaveLength(1);
});

// ── Soft paper-course default (no explicit student choice) ──────────────────

const tinyGatewayBoard = {
  semesters: [{ semester_id: 'year_3_semester_a', courses: [] }],
  metadata: {
    program_requirements_categories: { total_required_hours: 2, categories: [] },
    program_repository_courses: [
      { course_id: 'G-PAPER', name_he: 'קורס מטלה', weekly_hours: 2, category_id: 'shaar_ruach', syllabus_assessment_he: 'עבודת בית ייתכנו מטלות נוספות' },
      { course_id: 'G-EXAM', name_he: 'קורס מבחן', weekly_hours: 2, category_id: 'shaar_ruach', syllabus_assessment_he: 'בחינה סופית ייתכנו מטלות נוספות' },
      { course_id: 'G-UNKNOWN', name_he: 'קורס לא ידוע', weekly_hours: 2, category_id: 'shaar_ruach', syllabus_assessment_he: null },
      { course_id: 'shaar_ruach_placeholder_1', name_he: 'קורס שער רוח — טרם נבחר (מציין מקום 1)', weekly_hours: 2, category_id: 'shaar_ruach', syllabus_assessment_he: null, assessment_type: null },
      { course_id: 'E-PAPER', name_he: 'לא שער רוח', weekly_hours: 2, category_id: 'electives', syllabus_assessment_he: 'עבודת בית' },
    ],
  },
};

test('soft default: only verified paper שער רוח courses get the fit bonus', () => {
  const fit = gatewayPaperPreferenceFitById(tinyGatewayBoard, undefined);
  expect(fit.get('G-PAPER')).toBe(GATEWAY_PAPER_SOFT_FIT);
  expect(fit.has('G-EXAM')).toBe(false);
  expect(fit.has('G-UNKNOWN')).toBe(false); // unknown is never guessed as paper
  expect(fit.has('shaar_ruach_placeholder_1')).toBe(false);
  expect(fit.has('E-PAPER')).toBe(false);
  // Real board: the known paper course is bonused, the exam course is not,
  // and neither is hard-blocked by the soft default.
  const model = buildModel(board, {}, {});
  expect(model.courseFitById?.get('0609-1003')).toBe(GATEWAY_PAPER_SOFT_FIT);
  expect(model.courseFitById?.has('0609-1005')).toBe(false);
  expect(model.disallowedCourseIds.has('0609-1005')).toBe(false);
  expect(model.profiles.get('0609-1003')?.gateway_assessment_type).toBe('paper');
  expect(model.profiles.get('0609-1005')?.gateway_assessment_type).toBe('final_exam');
});

test('an explicit student choice governs: no soft bonus on top of it', () => {
  expect(gatewayPaperPreferenceFitById(tinyGatewayBoard, ['final_exam']).size).toBe(0);
  expect(gatewayPaperPreferenceFitById(tinyGatewayBoard, ['paper']).size).toBe(0);
  const model = buildModel(board, {}, { gateway_assessment_types: ['final_exam'] });
  expect(model.courseFitById?.has('0609-1003') ?? false).toBe(false);
  expect(model.disallowedCourseIds.has('0609-1003')).toBe(true); // existing hard filter
  expect(model.disallowedCourseIds.has('0609-1005')).toBe(false);
  expect(model.gatewayAssessmentTypes).toEqual(['final_exam']);
});

test('card note explains the paper preference and states unknown plainly', () => {
  expect(gatewayAssessmentNoteHe([{ nameHe: 'קורס מטלה', type: 'paper' }], undefined))
    .toContain('מטלת סיום בעבודה/פרויקט בלי מבחן סופי');
  expect(gatewayAssessmentNoteHe([{ nameHe: 'קורס מטלה', type: 'paper' }], undefined))
    .toContain('ברירת מחדל רכה');
  expect(gatewayAssessmentNoteHe([{ nameHe: 'קורס מטלה', type: 'paper' }], ['paper']))
    .toContain('לפי בחירתך');
  expect(gatewayAssessmentNoteHe([{ nameHe: 'מציין מקום', type: null }], undefined))
    .toContain('אין נתון הערכה');
  expect(gatewayAssessmentNoteHe([{ nameHe: 'קורס מבחן', type: 'final_exam' }], undefined))
    .toContain('בחינה סופית');
  expect(gatewayAssessmentNoteHe([], undefined)).toBeNull();
});

test('alternative cards carry the שער רוח assessment note', () => {
  const profile = (name_he: string, gateway_assessment_type: string | null) => ({
    hours: 2, grade_average: null, name_he, category_id: 'shaar_ruach', gateway_assessment_type,
  });
  const cand = (id: string, rank: number, courseId: string) => ({
    id, rank, valid: true, validationErrors: [], nonDominated: true,
    normalizedIdentity: id, composedUtility: 0, objectiveScores: [],
    state: { semesters: { year_3_semester_a: [courseId] } },
  }) as any;
  const model = {
    profiles: new Map([
      ['G-PAPER', profile('קורס מטלה', 'paper')],
      ['G-UNKNOWN', profile('קורס לא ידוע', null)],
    ]),
  } as any;
  const alternatives = buildPlanAlternatives({
    candidates: [cand('c_paper', 0, 'G-PAPER'), cand('c_unknown', 1, 'G-UNKNOWN')],
    selectedId: 'c_paper', model, constraintFingerprint: 'cf', snapshotId: 's',
    profileVersion: 1, objectiveIds: [],
  });
  const paper = alternatives.find((a) => a.recommended)!;
  expect(paper.differences.some((d) => d.kind === 'gateway_assessment'
    && d.textHe.includes('בלי מבחן סופי'))).toBe(true);
  const unknown = alternatives.find((a) => !a.recommended)!;
  expect(unknown.differencesHe.some((d) => d.includes('אין נתון הערכה'))).toBe(true);
});

test('English gateway note distinguishes verified paper and unknown assessment, using course code', () => {
  expect(gatewayAssessmentNoteHe([
    { nameHe: 'קורס מטלה', courseId: 'G-PAPER', type: 'paper' },
    { nameHe: 'קורס לא ידוע', courseId: 'G-UNKNOWN', type: null },
  ], ['paper'], 'en')).toBe('Gateway courses: G-PAPER — Paper/project without a final exam, as you chose; G-UNKNOWN — No assessment data, so no assessment type was assumed.');
  expect(gatewayAssessmentNoteHe([{ nameHe: 'שם מקורי', type: null }], undefined, 'en')).toContain('Original: שם מקורי');
});
