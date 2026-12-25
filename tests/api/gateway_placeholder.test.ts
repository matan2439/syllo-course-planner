import { readFileSync } from 'fs';
import { join } from 'path';
import {
  GATEWAY_PLACEHOLDER_IDS,
  isGatewayPlaceholderId,
  withGatewayPlaceholders,
} from '../../shared/planner/gateway-placeholder';
import { loadLocalBoardJson } from '../../api/ai/board_loader';
import { buildModel } from '../../api/ai/generate-plan';
import { enumerateActions } from '../../api/ai/planner_actions';
import { prepareManualCourseAdd } from '../../api/ai/manual_board_edit_service';
import { recomputeRequirements } from '../../api/ai/requirements_recompute';
import { gatewayAssessmentMismatchIds } from '../../api/ai/gateway_assessment';

const rawBoard = () => JSON.parse(
  readFileSync(join(__dirname, '../../data/boards/mechanical_engineering_2027.json'), 'utf-8'),
);
const shaarCourses = (board: any) => board.metadata.program_repository_courses
  .filter((c: any) => c.category_id === 'shaar_ruach');
const placeholders = (board: any) => shaarCourses(board)
  .filter((c: any) => isGatewayPlaceholderId(c.course_id));

test('board loading exposes one שער רוח placeholder per required course, before the real catalog', () => {
  const board = loadLocalBoardJson('mechanical_engineering_2027');
  const found = placeholders(board);
  expect(found.map((c: any) => c.course_id)).toEqual(GATEWAY_PLACEHOLDER_IDS.slice(0, 3));
  expect(found).toHaveLength(3); // the category minimum
  for (const course of found) {
    expect(course.name_he).toContain('טרם נבחר');
    expect(course.weekly_hours).toBe(2);
    expect(course.is_placeholder).toBe(true);
    expect(course.effective_allowed_semesters).toEqual(board.semesters.map((s: any) => s.semester_id));
  }
  // Placeholders lead the category so a student finds them without scrolling the catalog.
  expect(shaarCourses(board).slice(0, 3).every((c: any) => isGatewayPlaceholderId(c.course_id))).toBe(true);
  // The real catalog is untouched: still 88 official courses.
  expect(shaarCourses(board).filter((c: any) => !isGatewayPlaceholderId(c.course_id))).toHaveLength(88);
});

test('injection is idempotent, does not mutate the source board, and skips boards without the category', () => {
  const raw = rawBoard();
  const once = withGatewayPlaceholders(raw);
  const twice = withGatewayPlaceholders(once);
  expect(placeholders(twice)).toHaveLength(3);
  expect(placeholders(raw)).toHaveLength(0);

  const noGateway = { semesters: [], metadata: { program_repository_courses: [], program_requirements_categories: { categories: [] } } };
  expect(withGatewayPlaceholders(noGateway)).toBe(noGateway);
});

test('a student can add a placeholder to the board by hand; it counts toward hours and the category', () => {
  const board = withGatewayPlaceholders(rawBoard());
  const semesterId = board.semesters[0].semester_id;
  const context = {
    ownerId: 'o'.repeat(43), programId: 'mechanical_engineering_2027', digest: 'd', updatedAt: 1,
    personalStatus: { completed: [], currently_taking: [], completed_knowledge: { status: 'known' } },
    planContext: { semesters: [], personal_status: { completed: [], currently_taking: [], completed_knowledge: { status: 'known' } } },
    preferences: {},
  };
  const result = prepareManualCourseAdd({
    boardJson: board, context: context as never, currentBoard: null,
    request: {
      operation: 'add_course', program_id: 'mechanical_engineering_2027', expected_board_version: null,
      operation_id: 'edit_0123456789abcdef', course_id: GATEWAY_PLACEHOLDER_IDS[0],
      semester_id: semesterId, academic_status_digest: 'd',
    },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.semesters.find((s) => s.semesterId === semesterId)?.courseIds)
    .toContain(GATEWAY_PLACEHOLDER_IDS[0]);

  const requirements = recomputeRequirements(board, result.semesters);
  const category = requirements?.category_results.find((c) => c.category_id === 'shaar_ruach');
  expect(category?.selected_courses).toContain(GATEWAY_PLACEHOLDER_IDS[0]);
  expect(category?.selected_count).toBe(1);
  expect(requirements?.unknown_hours_courses).toBe(0);
});

test('the automatic planner never places a placeholder instead of a real course', () => {
  const board = withGatewayPlaceholders(rawBoard());
  const model = buildModel(board, {}, {}, 'mechanical_engineering_2027');
  const actions = enumerateActions({ semesters: {} }, model);
  const added = actions.filter((a) => a.type === 'ADD_COURSE').map((a) => (a as any).courseId);
  expect(added.some((id: string) => isGatewayPlaceholderId(id))).toBe(false);
  // …while the category still offers real courses to the planner.
  const category = model.categories.find((c) => c.id === 'shaar_ruach');
  expect(category?.candidateIds.some((id) => !isGatewayPlaceholderId(id))).toBe(true);
});

test('assessment-type filtering keeps working and never treats a placeholder as a known type', () => {
  const board = withGatewayPlaceholders(rawBoard());
  const mismatched = gatewayAssessmentMismatchIds(board, ['paper']);
  expect(mismatched).toContain('0609-1005'); // final exam
  expect(mismatched).not.toContain('0609-1003'); // paper
  expect(mismatched.some((id) => isGatewayPlaceholderId(id))).toBe(false);
});

test('a program with an empty unverified general pool still gets placeholders carrying its quota', () => {
  // CS שאר רוח shape: category present (min 3, needs_review), no real courses
  // in the repository — placeholders alone must carry 3 x 2 = 6 ש"ס, named
  // after this program's category, not engineering שער רוח.
  const board = withGatewayPlaceholders({
    semesters: [{ semester_id: 'year_1_semester_a' }, { semester_id: 'year_1_semester_b' }],
    metadata: {
      program_repository_courses: [],
      program_requirements_categories: {
        categories: [{
          category_id: 'shaar_ruach', name_he: 'קורסי שאר רוח',
          min_courses: 3, needs_review: true, course_ids: ['0609-1004'],
        }],
      },
    },
  });
  const found = placeholders(board);
  expect(found).toHaveLength(3);
  expect(found.reduce((sum: number, c: any) => sum + c.credits, 0)).toBe(6);
  for (const course of found) {
    expect(course.name_he).toContain('קורס שאר רוח — טרם נבחר');
    expect(course.name_he).not.toContain('שער רוח');
    expect(course.program_category_name_he).toBe('קורסי שאר רוח');
  }
  // No real (engineering) course was invented or inherited.
  expect(shaarCourses(board).every((c: any) => isGatewayPlaceholderId(c.course_id))).toBe(true);
});
