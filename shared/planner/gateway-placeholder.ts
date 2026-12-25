/**
 * שער רוח placeholders — a slot a student reserves on the board before choosing
 * the actual course ("קורס שער רוח — טרם נבחר"). A placeholder carries the
 * category's uniform credit (2 ש"ש at TAU) so semester load and degree hours
 * stay honest, and it counts toward the category minimum as a planned slot;
 * the student swaps it for a real course later, narrowing the catalog with the
 * assessment-type filter (planner preference / repository filter).
 *
 * Placeholders are VIRTUAL catalog entries, injected at board-load time
 * (api/ai/board_loader.ts, api/board.ts) — never written into the committed
 * board data, so catalog audits keep counting only official courses. The
 * automatic planner never places one (planner_actions.ts): only the student
 * adds a placeholder, by hand, like any other course.
 */
import { getInstitution, DEFAULT_INSTITUTION_ID } from '../institutions';

const general = getInstitution(DEFAULT_INSTITUTION_ID)?.generalRequirement;
export const GATEWAY_CATEGORY_ID = general?.categoryId ?? 'shaar_ruach';
const GATEWAY_CREDITS = general?.creditsPerCourse ?? 2;
// The configured name is the category title ("קורסי שער רוח"); a single slot is one course of it.
const GATEWAY_NAME_HE = (general?.nameHe ?? 'שער רוח').replace(/^קורסי\s+/, '');

/** One placeholder per required course; the cap only guards a malformed minimum. */
const MAX_PLACEHOLDERS = 6;
export const GATEWAY_PLACEHOLDER_IDS: readonly string[] = Array.from(
  { length: MAX_PLACEHOLDERS },
  (_, i) => `${GATEWAY_CATEGORY_ID}_placeholder_${i + 1}`,
);

export function isGatewayPlaceholderId(courseId: unknown): boolean {
  return typeof courseId === 'string'
    && (GATEWAY_PLACEHOLDER_IDS as readonly string[]).includes(courseId);
}

function placeholderCourse(index: number, categoryNameHe: string, semesterIds: string[]) {
  // The slot is named after THIS program's category ("קורסי שאר רוח" -> "קורס
  // שאר רוח"), never the institution default: another faculty's general
  // requirement is a different programme, not engineering שער רוח.
  const slotNameHe = categoryNameHe.replace(/^קורסי\s+/, '') || GATEWAY_NAME_HE;
  return {
    course_id: GATEWAY_PLACEHOLDER_IDS[index],
    name_he: `קורס ${slotNameHe} — טרם נבחר (מציין מקום ${index + 1})`,
    weekly_hours: GATEWAY_CREDITS,
    credits: GATEWAY_CREDITS,
    category_id: GATEWAY_CATEGORY_ID,
    program_category_name_he: categoryNameHe,
    is_mandatory: false,
    course_type: 'elective',
    placement_policy: 'flexible',
    // A slot, not an offering: it may sit in any semester on the board.
    offered_semesters: ['A', 'B'],
    effective_allowed_semesters: semesterIds,
    prerequisites: [],
    does_not_count_as_engineering_elective: true,
    // No assessment is known until the student picks a course; the
    // assessment-type filters must keep treating it as unknown, never as a type.
    syllabus_assessment_he: null,
    assessment_type: null,
    syllabus_url: null,
    is_placeholder: true,
    source: 'gateway_placeholder',
  };
}

/**
 * The board with its שער רוח placeholders present: leading the category in the
 * repository (so they are findable without scrolling the whole catalog) and
 * members of the category pool (so a placed slot counts toward the minimum).
 * Boards without the general-requirement category are returned unchanged, and
 * re-applying the function is a no-op. The input board is never mutated.
 */
export function withGatewayPlaceholders<T>(board: T): T {
  const source = board as any;
  const metadata = source?.metadata;
  const repository: any[] = metadata?.program_repository_courses ?? [];
  const categories: any[] = metadata?.program_requirements_categories?.categories ?? [];
  const category = categories.find((c) => c?.category_id === GATEWAY_CATEGORY_ID);
  if (!category && !repository.some((c) => c?.category_id === GATEWAY_CATEGORY_ID)) return board;
  if (repository.some((c) => isGatewayPlaceholderId(c?.course_id))) return board;

  const minCourses = Number(category?.min_courses) || 0;
  const count = Math.min(MAX_PLACEHOLDERS, Math.max(1, minCourses || 3));
  const semesterIds: string[] = (source?.semesters ?? [])
    .map((s: any) => s?.semester_id)
    .filter((id: unknown): id is string => typeof id === 'string');
  const placeholders = Array.from({ length: count }, (_, i) =>
    placeholderCourse(i, category?.name_he ?? `קורסי ${GATEWAY_NAME_HE}`, semesterIds));

  const firstGateway = repository.findIndex((c) => c?.category_id === GATEWAY_CATEGORY_ID);
  const nextRepository = firstGateway === -1
    ? [...repository, ...placeholders]
    : [...repository.slice(0, firstGateway), ...placeholders, ...repository.slice(firstGateway)];

  const placeholderIds = placeholders.map((c) => c.course_id);
  const nextCategories = categories.map((c) => (c?.category_id === GATEWAY_CATEGORY_ID
    ? { ...c, course_ids: [...placeholderIds, ...(c.course_ids ?? [])] }
    : c));

  return {
    ...source,
    metadata: {
      ...metadata,
      program_repository_courses: nextRepository,
      ...(metadata?.program_requirements_categories
        ? { program_requirements_categories: { ...metadata.program_requirements_categories, categories: nextCategories } }
        : {}),
    },
  };
}
