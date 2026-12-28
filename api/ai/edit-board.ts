/** POST /api/ai/edit-board — authoritative manual board mutation. */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { manualBoardEditRequestSchema, type ManualBoardEditResponse } from '../../shared/planner/wire';
import {
  ensurePlannerStorageReady,
  getAcademicContextStore,
  getBoardRepository,
  plannerStorageErrorCode,
} from './apply_runtime';
import { loadLocalBoardJson } from './board_loader';
import type { CommittedBoard } from './board_repository';
import {
  prepareManualCourseAdd, prepareManualCourseMove, prepareManualCourseRemove, prepareManualSemesterChange,
  type ManualAddFailureCode, type ManualRemoveFailureCode, type ManualSemesterFailureCode,
} from './manual_board_edit_service';
import { committedBoardView } from './committed_board_view';
import { resolveRequestOwner } from './auth_session';
import { loadBoardWithAddedSemesters, saveAddedSemesters } from './student_semesters';
import { addedSemesterIds } from './planner_model';
import { isEditableDegreePreview } from '../../shared/programs';
import { HUMANITIES_REVIEW_MESSAGE, reviewDraftHumanitiesChange } from './tau_humanities_review';
import { isIeCohortMember } from '../../shared/planner/ie-cohort-pair';

type FailureCode = ManualAddFailureCode | ManualRemoveFailureCode | ManualSemesterFailureCode
  | 'INVALID_REQUEST' | 'METHOD_NOT_ALLOWED' | 'ACADEMIC_CONTEXT_NOT_FOUND'
  | 'PROGRAM_NOT_FOUND' | 'BOARD_VERSION_CONFLICT' | 'IDEMPOTENCY_CONFLICT'
  | 'PLANNER_STORAGE_UNAVAILABLE' | 'PLANNER_SCHEMA_MISMATCH' | 'INTERNAL_ERROR';

const MESSAGE_HE: Record<FailureCode, string> = {
  INVALID_REQUEST: 'בקשת העריכה אינה תקינה.',
  METHOD_NOT_ALLOWED: 'שיטה לא נתמכת.',
  ACADEMIC_CONTEXT_NOT_FOUND: 'יש לבנות תוכנית מחדש לפני עריכה ידנית.',
  PROGRAM_NOT_FOUND: 'לא נמצאו נתוני תוכנית סמכותיים.',
  ACADEMIC_STATUS_MISMATCH: 'המצב האקדמי השתנה. יש לבנות מחדש.',
  UNKNOWN_COURSE: 'הקורס אינו מוכר בקטלוג התוכנית.',
  UNKNOWN_SEMESTER: 'הסמסטר אינו מוכר בתוכנית.',
  COURSE_ALREADY_PRESENT: 'הקורס כבר נמצא בלוח.',
  COURSE_NOT_PRESENT: 'הקורס אינו נמצא בלוח.',
  COURSE_COMPLETED: 'קורס שהושלם אינו ניתן להוספה מחדש.',
  COURSE_CURRENTLY_TAKING: 'הקורס כבר נלמד כעת.',
  COURSE_HARD_EXCLUDED: 'הקורס מוחרג לפי אילוץ מאושר.',
  SEMESTER_ALREADY_PRESENT: 'הסמסטר כבר נמצא בלוח.',
  SEMESTER_NOT_REMOVABLE: 'ניתן להסיר רק סמסטר שנוסף ללוח.',
  SEMESTER_NOT_EMPTY: 'ניתן להסיר סמסטר רק כשאין בו קורסים.',
  PLAN_INVALID: 'לא ניתן לבצע את השיבוץ לפי דרישות התוכנית.',
  BOARD_VERSION_CONFLICT: 'הלוח השתנה. יש לרענן ולנסות שוב.',
  IDEMPOTENCY_CONFLICT: 'מזהה העריכה כבר שימש לפעולה אחרת.',
  PLANNER_STORAGE_UNAVAILABLE: 'אחסון התכנון אינו זמין כרגע. נא לנסות שוב מאוחר יותר.',
  PLANNER_SCHEMA_MISMATCH: 'אחסון התכנון אינו זמין כרגע. נא לנסות שוב מאוחר יותר.',
  INTERNAL_ERROR: 'אירעה שגיאה פנימית.',
};


function reject(res: VercelResponse, code: FailureCode, currentBoardVersion?: string | null, details?: string[]): void {
  const body: ManualBoardEditResponse = {
    ok: false, code, message_he: code === 'PLAN_INVALID' && details?.length ? details.slice(0, 3).join('\n') : MESSAGE_HE[code],
    ...(currentBoardVersion !== undefined ? { currentBoardVersion } : {}),
  };
  const status = code === 'METHOD_NOT_ALLOWED' ? 405
    : code === 'INVALID_REQUEST' ? 400
      : code === 'ACADEMIC_CONTEXT_NOT_FOUND' || code === 'PROGRAM_NOT_FOUND' ? 404
        : code === 'BOARD_VERSION_CONFLICT' || code === 'IDEMPOTENCY_CONFLICT' ? 409
          : code === 'PLANNER_STORAGE_UNAVAILABLE' || code === 'PLANNER_SCHEMA_MISMATCH' ? 503
            : code === 'INTERNAL_ERROR' ? 500 : 422;
  res.status(status).json(body);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (req.method !== 'POST') { reject(res, 'METHOD_NOT_ALLOWED'); return; }
    const parsed = manualBoardEditRequestSchema.safeParse(req.body);
    if (!parsed.success) { reject(res, 'INVALID_REQUEST'); return; }
    const request = parsed.data;
    // A replay must not expose the hidden cohort edit in production.
    if (request.operation === 'move_course' && isIeCohortMember(request.program_id, request.course_id) && !isEditableDegreePreview(request.program_id)) {
      reject(res, 'PROGRAM_NOT_FOUND'); return;
    }
    await ensurePlannerStorageReady();
    const owner = await resolveRequestOwner(req as any, res);
    const repo = getBoardRepository();
    const currentBoard = await loadBoardWithAddedSemesters(repo, owner.ownerId, request.program_id);
    const context = await getAcademicContextStore().load(owner.ownerId, request.program_id);
    // Unnamed completions in the stored context count toward the board's categories.
    const boardView = (board: CommittedBoard) => committedBoardView(board, context?.planContext);
    const candidateId = request.operation === 'add_course'
      ? `add:${request.course_id}:${request.semester_id}:${request.academic_status_digest}`
      : request.operation === 'move_course'
        ? `move:${request.course_id}:${request.semester_id}:${request.academic_status_digest}${request.cohort_confirmation ? ':' + JSON.stringify(request.cohort_confirmation) : ''}`
        : request.operation === 'remove_course'
          ? `remove:${request.course_id}:${request.academic_status_digest}`
          : `${request.operation}:${request.semester_id}:${request.academic_status_digest}`;

    // A retry legitimately carries the old version. Ask the repository first;
    // only its history can distinguish that replay from a stale new mutation.
    if ((currentBoard?.version ?? null) !== (request.expected_board_version ?? null) && currentBoard) {
      const replay = await repo.commit({
        ownerId: owner.ownerId, programId: request.program_id,
        expectedVersion: request.expected_board_version,
        semesters: currentBoard.semesters,
        proposalId: 'manual-board-edit', candidateId, idempotencyKey: request.operation_id,
      });
      if (replay.ok && replay.replayed) {
        res.status(200).json({ ok: true, replayed: true, operation_id: request.operation_id, board: boardView(replay.board) });
        return;
      }
      if (!replay.ok) { reject(res, replay.reason, replay.board?.version ?? null); return; }
    }

    if (!context) { reject(res, 'ACADEMIC_CONTEXT_NOT_FOUND'); return; }
    const boardJson = loadLocalBoardJson(request.program_id);
    if (!boardJson) { reject(res, 'PROGRAM_NOT_FOUND'); return; }
    const prepared = request.operation === 'add_course'
      ? prepareManualCourseAdd({ boardJson, context, currentBoard, request })
      : request.operation === 'move_course'
          ? prepareManualCourseMove({ boardJson, context, currentBoard, request })
          : request.operation === 'remove_course'
            ? prepareManualCourseRemove({ boardJson, context, currentBoard, request })
            : prepareManualSemesterChange({ boardJson, context, currentBoard, request });
    if (!prepared.ok) { reject(res, prepared.code, undefined, 'details' in prepared ? prepared.details : undefined); return; }
    const humanitiesReview = reviewDraftHumanitiesChange({
      programId: request.program_id, boardJson, saved: currentBoard?.semesters ?? [],
      proposed: prepared.semesters,
    });
    if (!humanitiesReview.allowed) { reject(res, 'PLAN_INVALID', undefined, [HUMANITIES_REVIEW_MESSAGE]); return; }
    if (request.operation === 'add_semester' || request.operation === 'remove_semester') {
      // The account preference is the authority for added columns; the board commit only shows them.
      try {
        await saveAddedSemesters(owner.ownerId, request.program_id, addedSemesterIds(boardJson, prepared.semesters.map((s) => s.semesterId)));
      } catch (error) {
        console.error('[ai/edit-board] added semesters not saved:', error instanceof Error ? error.message : String(error));
        reject(res, 'PLANNER_STORAGE_UNAVAILABLE'); return;
      }
    }

    const commit = await repo.commit({
      ownerId: owner.ownerId, programId: request.program_id,
      expectedVersion: request.expected_board_version,
      semesters: prepared.semesters,
      proposalId: 'manual-board-edit', candidateId, idempotencyKey: request.operation_id,
    });
    if (!commit.ok) { reject(res, commit.reason, commit.board?.version ?? null); return; }
    res.status(200).json({
      ok: true, replayed: commit.replayed, operation_id: request.operation_id,
      board: boardView(commit.board),
    });
  } catch (error) {
    const storageCode = plannerStorageErrorCode(error);
    if (storageCode) { reject(res, storageCode); return; }
    console.error('[ai/edit-board] unexpected error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) reject(res, 'INTERNAL_ERROR');
  }
}
