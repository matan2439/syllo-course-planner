import type { ManualBoardEditRequest } from '../../shared/planner/wire';
import type { AcademicContextRecord } from './academic_context_store';
import type { CommittedBoard, BoardSemesterState } from './board_repository';
import { buildModel } from './generate-plan';
import { addedSemesterIds, planContextToState, withCommittedColumns } from './planner_model';
import { validateManualBoardChange } from './manual_board_validation';
import { programIdOfBoard } from '../../shared/planner/window_board';
import { isEditableDegreePreview } from '../../shared/programs';
import { hasExactIeCohortRule, isIeCohortMember, IE_COHORT_COURSES, IE_COHORT_RULE, IE_COHORT_SEMESTERS } from '../../shared/planner/ie-cohort-pair';

export type ManualAddFailureCode =
  | 'ACADEMIC_STATUS_MISMATCH'
  | 'UNKNOWN_COURSE'
  | 'UNKNOWN_SEMESTER'
  | 'COURSE_ALREADY_PRESENT'
  | 'COURSE_COMPLETED'
  | 'COURSE_CURRENTLY_TAKING'
  | 'COURSE_HARD_EXCLUDED'
  | 'PLAN_INVALID';
export type ManualRemoveFailureCode = ManualAddFailureCode | 'COURSE_NOT_PRESENT';
export type ManualSemesterFailureCode = 'ACADEMIC_STATUS_MISMATCH' | 'UNKNOWN_SEMESTER' | 'SEMESTER_ALREADY_PRESENT' | 'SEMESTER_NOT_REMOVABLE' | 'SEMESTER_NOT_EMPTY';

export type ManualAddResult =
  | { ok: true; semesters: BoardSemesterState[] }
  | { ok: false; code: ManualAddFailureCode; details?: string[] };

export interface PrepareManualCourseAddInput {
  boardJson: unknown;
  context: AcademicContextRecord;
  currentBoard: CommittedBoard | null;
  request: Extract<ManualBoardEditRequest, { operation: 'add_course' }>;
}

export interface PrepareManualCourseRemoveInput {
  boardJson: unknown;
  context: AcademicContextRecord;
  currentBoard: CommittedBoard | null;
  request: Extract<ManualBoardEditRequest, { operation: 'remove_course' }>;
}
export interface PrepareManualCourseMoveInput {
  boardJson: unknown;
  context: AcademicContextRecord;
  currentBoard: CommittedBoard | null;
  request: Extract<ManualBoardEditRequest, { operation: 'move_course' }>;
}

const statusIds = (status: unknown, field: 'completed' | 'currently_taking'): Set<string> => {
  const source = (status ?? {}) as Record<string, unknown>;
  const entries = Array.isArray(source[field]) ? source[field] as Array<{ course_id?: unknown }> : [];
  return new Set(entries.map((entry) => String(entry?.course_id ?? '')).filter(Boolean));
};

const boardState = (
  currentBoard: CommittedBoard | null,
  context: AcademicContextRecord,
  model: ReturnType<typeof buildModel>,
) => currentBoard
  ? { semesters: Object.fromEntries(model.knownSemesterIds.map((semesterId) => [
      semesterId,
      [...(currentBoard.semesters.find((semester) => semester.semesterId === semesterId)?.courseIds ?? [])],
    ])) }
  : planContextToState(context.planContext as any, model);

/**
 * The שער רוח assessment-type choice limits what the planner and co-pilot add; it never
 * blocks the student's own manual add/move/remove.
 */
function manualEditPreferences(preferences: unknown): any {
  const { gateway_assessment_types: _planningOnly, ...rest } = (preferences ?? {}) as Record<string, unknown>;
  return rest;
}

/** The model an edit validates against: the stored context, with the committed board's columns. */
function editModel(input: { boardJson: unknown; context: AcademicContextRecord; currentBoard: CommittedBoard | null; request: { program_id: string } }) {
  const { boardJson, context, currentBoard, request } = input;
  const columns = currentBoard?.semesters.map((semester) => semester.semesterId);
  return buildModel(boardJson, withCommittedColumns(boardJson, context.planContext, columns),
    manualEditPreferences(context.preferences), request.program_id);
}

/**
 * Build and validate the exact board the repository may commit. This function
 * is pure: ownership, CAS and idempotency belong to the handler/repository;
 * academic and catalog legality belong here.
 */
export function prepareManualCourseAdd(input: PrepareManualCourseAddInput): ManualAddResult {
  const { boardJson, context, currentBoard, request } = input;
  if (context.digest !== request.academic_status_digest) {
    return { ok: false, code: 'ACADEMIC_STATUS_MISMATCH' };
  }

  const model = editModel(input);
  if (!model.knownSemesterIds.includes(request.semester_id)) {
    return { ok: false, code: 'UNKNOWN_SEMESTER' };
  }
  const profile = model.profiles.get(request.course_id);
  if (!profile) return { ok: false, code: 'UNKNOWN_COURSE' };

  const completed = statusIds(context.personalStatus, 'completed');
  if (completed.has(request.course_id) || model.completedCourseIds.has(request.course_id)) {
    return { ok: false, code: 'COURSE_COMPLETED' };
  }
  if (model.disallowedCourseIds.has(request.course_id) || profile.excluded) {
    return { ok: false, code: 'COURSE_HARD_EXCLUDED' };
  }

  const before = boardState(currentBoard, context, model);
  const state = { semesters: Object.fromEntries(Object.entries(before.semesters).map(([id, ids]) => [id, [...ids]])) };

  if (Object.values(state.semesters).some((ids) => ids.includes(request.course_id))) {
    return { ok: false, code: 'COURSE_ALREADY_PRESENT' };
  }

  const destinations = profile.is_annual && profile.spans_semesters?.length
    ? [...profile.spans_semesters]
    : [request.semester_id];
  for (const semesterId of destinations) {
    if (!model.knownSemesterIds.includes(semesterId)) {
      return { ok: false, code: 'UNKNOWN_SEMESTER' };
    }
    state.semesters[semesterId] = [...(state.semesters[semesterId] ?? []), request.course_id];
  }

  const validation = validateManualBoardChange(state, before, model);
  if (!validation.valid) return { ok: false, code: 'PLAN_INVALID', details: validation.errors };

  return {
    ok: true,
    semesters: model.knownSemesterIds.map((semesterId) => ({
      semesterId,
      courseIds: [...new Set(state.semesters[semesterId] ?? [])].sort(),
    })),
  };
}

export function prepareManualCourseRemove(input: PrepareManualCourseRemoveInput):
  | { ok: true; semesters: BoardSemesterState[] }
  | { ok: false; code: ManualRemoveFailureCode; details?: string[] } {
  const { boardJson, context, currentBoard, request } = input;
  if (context.digest !== request.academic_status_digest) {
    return { ok: false, code: 'ACADEMIC_STATUS_MISMATCH' };
  }
  const model = editModel(input);
  const profile = model.profiles.get(request.course_id);
  if (!profile) return { ok: false, code: 'UNKNOWN_COURSE' };
  // A placed course can always be un-placed by its owner, mandatory included:
  // the board may become incomplete (missing mandatory is disclosed by
  // completeness checks), but the student is never locked into a placement.
  const initialState = boardState(currentBoard, context, model);
  if (!Object.values(initialState.semesters).some((courseIds) => courseIds.includes(request.course_id))) {
    return { ok: false, code: 'COURSE_NOT_PRESENT' };
  }

  const state = { semesters: Object.fromEntries(model.knownSemesterIds.map((semesterId) => [
    semesterId,
    (initialState.semesters[semesterId] ?? []).filter((courseId) => courseId !== request.course_id),
  ])) };
  const validation = validateManualBoardChange(state, initialState, model);
  if (!validation.valid) return { ok: false, code: 'PLAN_INVALID', details: validation.errors };
  return {
    ok: true,
    semesters: model.knownSemesterIds.map((semesterId) => ({
      semesterId, courseIds: [...new Set(state.semesters[semesterId] ?? [])].sort(),
    })),
  };
}

export function prepareManualCourseMove(input: PrepareManualCourseMoveInput):
  | { ok: true; semesters: BoardSemesterState[] }
  | { ok: false; code: ManualRemoveFailureCode; details?: string[] } {
  const { boardJson, context, currentBoard, request } = input;
  if (context.digest !== request.academic_status_digest) {
    return { ok: false, code: 'ACADEMIC_STATUS_MISMATCH' };
  }
  const model = editModel(input);
  if (!model.knownSemesterIds.includes(request.semester_id)) {
    return { ok: false, code: 'UNKNOWN_SEMESTER' };
  }
  const profile = model.profiles.get(request.course_id);
  if (!profile) return { ok: false, code: 'UNKNOWN_COURSE' };
  const initialState = boardState(currentBoard, context, model);
  if (isIeCohortMember(request.program_id, request.course_id)) {
    const refuse = (message: string) => ({ ok: false as const, code: 'PLAN_INVALID' as const, details: [message] });
    if (!isEditableDegreePreview(request.program_id) || !hasExactIeCohortRule(model.degreeRules)) {
      return refuse('לא ניתן להזיז את קבוצת הקורסים: כלל המחזור הרשמי אינו זמין לבדיקה.');
    }
    const confirmation = request.cohort_confirmation;
    if (!confirmation || confirmation.rule_id !== IE_COHORT_RULE ||
        confirmation.assigned_semester_id !== request.semester_id ||
        confirmation.source !== 'student_reported_faculty_assignment' ||
        !IE_COHORT_SEMESTERS.some(id => id === request.semester_id)) {
      return refuse('שני הקורסים נלמדים יחד בסמסטר 5 או 6 לפי שיוך הפקולטה. יש לאשר במפורש את הסמסטר שהוקצה לך לפני העברתם יחד.');
    }
    const completed = statusIds(context.personalStatus, 'completed');
    const taking = statusIds(context.personalStatus, 'currently_taking');
    for (const id of IE_COHORT_COURSES) {
      const p = model.profiles.get(id);
      const placements = Object.values(initialState.semesters).flat().filter(courseId => courseId === id);
      if (!p || placements.length !== 1) {
        return refuse('לא ניתן להעביר את הקבוצה יחד: שני הקורסים חייבים להופיע פעם אחת בלוח. אין להוסיף קורס חסר אוטומטית.');
      }
      if (completed.has(id) || model.completedCourseIds.has(id) || taking.has(id) ||
          model.currentlyPlannedCourseIds?.has(id) || model.pinnedCourseIds.has(id) ||
          model.disallowedCourseIds.has(id) || p.excluded) {
        return refuse('לא ניתן להעביר את הקבוצה: לפחות אחד מהקורסים הושלם, נלמד כעת, נעול או מוחרג.');
      }
    }
    if (IE_COHORT_COURSES.every(id => initialState.semesters[request.semester_id]?.includes(id))) {
      return { ok: false, code: 'COURSE_ALREADY_PRESENT' };
    }
    const group = new Set<string>(IE_COHORT_COURSES);
    const state = { semesters: Object.fromEntries(model.knownSemesterIds.map(id => [
      id, (initialState.semesters[id] ?? []).filter(courseId => !group.has(courseId)),
    ])) };
    state.semesters[request.semester_id] = [...state.semesters[request.semester_id], ...IE_COHORT_COURSES];
    const validation = validateManualBoardChange(state, initialState, model, IE_COHORT_COURSES);
    if (!validation.valid) return { ok: false, code: 'PLAN_INVALID', details: validation.errors };
    // One complete state for existing repository CAS; self-report is NOT eligibility.
    return { ok: true, semesters: model.knownSemesterIds.map(semesterId => ({
      semesterId, courseIds: [...new Set(state.semesters[semesterId] ?? [])].sort(),
    })) };
  }
  if (request.cohort_confirmation) {
    return { ok: false, code: 'PLAN_INVALID', details: ['אישור מחזור אינו חל על קורס או תוכנית לימודים אלה.'] };
  }
  const sourceSemesterIds = model.knownSemesterIds
    .filter((semesterId) => initialState.semesters[semesterId]?.includes(request.course_id));
  if (!sourceSemesterIds.length) return { ok: false, code: 'COURSE_NOT_PRESENT' };
  if (sourceSemesterIds.includes(request.semester_id)) {
    return { ok: false, code: 'COURSE_ALREADY_PRESENT' };
  }

  const state = { semesters: Object.fromEntries(model.knownSemesterIds.map((semesterId) => [
    semesterId,
    (initialState.semesters[semesterId] ?? []).filter((courseId) => courseId !== request.course_id),
  ])) };
  const destinations = profile.is_annual && profile.spans_semesters?.length
    ? [...profile.spans_semesters]
    : [request.semester_id];
  for (const semesterId of destinations) {
    state.semesters[semesterId] = [...(state.semesters[semesterId] ?? []), request.course_id];
  }
  const validation = validateManualBoardChange(state, initialState, model, request.course_id);
  if (!validation.valid) return { ok: false, code: 'PLAN_INVALID', details: validation.errors };
  return {
    ok: true,
    semesters: model.knownSemesterIds.map((semesterId) => ({
      semesterId, courseIds: [...new Set(state.semesters[semesterId] ?? [])].sort(),
    })),
  };
}

export interface PrepareManualSemesterInput {
  boardJson: unknown;
  context: AcademicContextRecord;
  currentBoard: CommittedBoard | null;
  request: Extract<ManualBoardEditRequest, { operation: 'add_semester' | 'remove_semester' }>;
}

/**
 * Add or remove a semester column past the board's own. Only an added column can be removed, and
 * only while it holds no course, so removing a column can never drop a placement.
 */
export function prepareManualSemesterChange(input: PrepareManualSemesterInput):
  | { ok: true; semesters: BoardSemesterState[] }
  | { ok: false; code: ManualSemesterFailureCode } {
  const { boardJson, context, currentBoard, request } = input;
  if (context.digest !== request.academic_status_digest) {
    return { ok: false, code: 'ACADEMIC_STATUS_MISMATCH' };
  }
  // Only the program's own (last) board grows; a two-year window board is followed by the next window.
  const isAdded = programIdOfBoard(request.program_id) === request.program_id
    && addedSemesterIds(boardJson, [request.semester_id]).length > 0;
  const model = editModel(input);
  const state = boardState(currentBoard, context, model);
  const present = model.knownSemesterIds.includes(request.semester_id);
  let columns = model.knownSemesterIds;
  if (request.operation === 'add_semester') {
    if (!isAdded) return { ok: false, code: 'UNKNOWN_SEMESTER' };
    if (present) return { ok: false, code: 'SEMESTER_ALREADY_PRESENT' };
    columns = [...columns, request.semester_id];
  } else {
    if (!present) return { ok: false, code: 'UNKNOWN_SEMESTER' };
    if (!isAdded) return { ok: false, code: 'SEMESTER_NOT_REMOVABLE' };
    if (state.semesters[request.semester_id]?.length) return { ok: false, code: 'SEMESTER_NOT_EMPTY' };
    columns = columns.filter((id) => id !== request.semester_id);
  }
  return {
    ok: true,
    semesters: columns.map((semesterId) => ({
      semesterId, courseIds: [...new Set(state.semesters[semesterId] ?? [])].sort(),
    })),
  };
}
