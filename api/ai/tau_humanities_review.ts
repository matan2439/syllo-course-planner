/** TAU current-source humanities review guard, only for three hidden drafts.
 * Membership and offered-term evidence are not proof of student eligibility.
 * Ordinary membership is verified; this is not evidence that each ordinary
 * course needs special personal approval. The current draft still has an
 * outdated or absent mounted catalog, so all new/moved humanities remain
 * held until the scoped ordinary projection is integrated and reconciled.
 */
import manifest from '../../data/config/tau_engineering_humanities_2026_review.json';
import { getProgramEntry } from '../../shared/programs';
import { programIdOfBoard } from '../../shared/planner/window_board';
import { isGatewayPlaceholderId, GATEWAY_CATEGORY_ID } from '../../shared/planner/gateway-placeholder';
import { recomputeRequirements } from './requirements_recompute';
import type { BoardSemesterState } from './board_repository';

const TARGETS: Record<string, string> = {
  industrial_engineering_2027: '8913',
  biomedical_engineering_2027: '7623',
  materials_engineering_2027: '7843',
};

function scope(programId: string) {
  const id = programIdOfBoard(programId);
  if (!Object.prototype.hasOwnProperty.call(TARGETS, id)) return null;
  const entry = getProgramEntry(id);
  if (!entry || entry.status !== 'draft') return null;
  if (entry.institution !== 'tau' || entry.sourceYear !== 2026 || entry.sourceIds.tcid !== TARGETS[id]
      || manifest.source_year !== 2026 || manifest.tcid !== '7739') {
    throw new Error('TAU humanities draft evidence scope mismatch');
  }
  return id;
}

const canonical = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4})[-.]?(\d{4})$/.exec(raw);
  return m ? `${m[1]}-${m[2]}` : null;
};
const current = new Set(manifest.courses.map(row => row.course_id));
const historicallyListed = new Set(manifest.historical_ids);
const ordinary = manifest.courses.filter(row =>
  !row.review_flags.length && row.handbook_hours === 2 && row.handbook_credits === 2);
const ordinaryIds = new Set(ordinary.map(row => row.course_id));
const held = manifest.courses.filter(row => !ordinaryIds.has(row.course_id));
// Only an exact in-process review mount can opt in. Serialized board metadata is not authority.
const mountedReviewBoards = new WeakSet<object>();
const ordinaryById = new Map(ordinary.map(row => [row.course_id, row]));

/** Discovery-only metadata, deliberately not program_repository_courses.
 * The current renderer has no review-only bucket; consumers must not treat
 * these nominal current offerings as selectable/credit-bearing records.
 */
export function humanitiesReviewOptions(programId: string) {
  if (!scope(programId)) return null;
  if (current.size !== 86 || ordinary.length !== 74 || held.length !== 12) throw new Error('Review source membership mismatch');
  return {
    source_year: manifest.source_year, source_url: manifest.source_url,
    personal_eligibility_verified: false, activation_allowed: false,
    ordinary_options: ordinary.map(row => ({ ...row, catalog_status: 'current_listed_not_mounted' as const })),
    needs_review: held.map(row => ({ ...row, needs_review: true as const })),
    historical_only_ids: [...historicallyListed].filter(id => !current.has(id)).sort(),
  };
}

function nonHumanitiesIds(boardJson: any): Set<string> {
  const block = boardJson?.metadata?.program_requirements_categories;
  const categories = block?.categories;
  const allowed = new Set<string>();
  if (!Array.isArray(categories)) return allowed;
  for (const cat of categories) {
    if (cat?.category_id === GATEWAY_CATEGORY_ID || !Array.isArray(cat?.course_ids)) continue;
    for (const raw of cat.course_ids) {
      const id = canonical(raw);
      if (id) allowed.add(id);
    }
  }
  for (const raw of Array.isArray(block.mandatory_course_ids) ? block.mandatory_course_ids : []) {
    const id = canonical(raw);
    if (id) allowed.add(id);
  }
  for (const sem of boardJson?.semesters ?? []) for (const row of sem.courses ?? []) {
    const id = canonical(row.course_id);
    if (id && row.is_mandatory === true) allowed.add(id);
  }
  // Historical/current general membership wins over conflicting generic category
  // labels. Explicit board general membership and placeholders also fail closed.
  for (const cat of categories) if (cat?.category_id === GATEWAY_CATEGORY_ID) {
    for (const raw of Array.isArray(cat.course_ids) ? cat.course_ids : []) {
      const id = canonical(raw);
      if (id) allowed.delete(id);
    }
  }
  for (const id of [...current, ...historicallyListed]) allowed.delete(id);
  return allowed;
}

export const HUMANITIES_REVIEW_MESSAGE = 'המאגר העדכני של קורסי שאר רוח טרם הופעל בתוכנית זו. קורסים ללא שיוך מאומת דורשים בדיקה לפני שיבוץ חדש.';

export function reviewDraftHumanitiesChange(input: {
  programId: string; boardJson: unknown;
  saved: readonly BoardSemesterState[]; proposed: readonly BoardSemesterState[];
}): { allowed: boolean; rejected: Array<{ semesterId: string; courseId: string }> } {
  const scopedId = scope(input.programId);
  if (!scopedId) return { allowed: true, rejected: [] };
  const options = humanitiesReviewOptions(input.programId);
  if (!options) throw new Error('Missing review source');
  const nonHumanities = nonHumanitiesIds(input.boardJson);
  const existing = new Map<string, number>();
  for (const sem of input.saved) for (const id of sem.courseIds) {
    const key = JSON.stringify([sem.semesterId, id]);
    existing.set(key, (existing.get(key) ?? 0) + 1);
  }
  const mounted = scopedId === 'industrial_engineering_2027'
    && input.programId === scopedId && input.boardJson !== null && typeof input.boardJson === 'object'
    && mountedReviewBoards.has(input.boardJson);
  const rejected: Array<{ semesterId: string; courseId: string }> = [];
  for (const sem of input.proposed) for (const id of sem.courseIds) {
    const key = JSON.stringify([sem.semesterId, id]);
    const retained = existing.get(key) ?? 0;
    if (retained > 0) { existing.set(key, retained - 1); continue; }
    const base = canonical(id);
    const row = mounted && base === id ? ordinaryById.get(base) : undefined;
    const term = /^year_\d+_semester_([ab])$/.exec(sem.semesterId)?.[1]?.toUpperCase();
    const currentOrdinary = !!row && !!term && row.schedule_semesters.includes(term);
    if (isGatewayPlaceholderId(id) || !base || (!currentOrdinary && !nonHumanities.has(base))) {
      rejected.push({ semesterId: sem.semesterId, courseId: id });
    }
  }
  return { allowed: !rejected.length, rejected };
}

export function hasDraftHumanitiesReview(programId: string): boolean {
  return scope(programId) !== null;
}

/** Detached hidden IE fixture mount only; never called by production/default loader.
 * Keep historical course details separate from discovery, for future saved-row rendering.
 * No status flip, recognition decision, durable data or personal eligibility claim.
 */
export function mountCurrentIeHumanitiesForReview(programId: string, board: any): any {
  if (scope(programId) !== 'industrial_engineering_2027' || programId !== 'industrial_engineering_2027') {
    throw new Error('Only exact hidden IE main fixture can be mounted');
  }
  const options = humanitiesReviewOptions(programId)!;
  const meta = board?.metadata;
  const categories = meta?.program_requirements_categories?.categories;
  if (!Array.isArray(categories) || !Array.isArray(meta?.program_repository_courses)
      || !Array.isArray(board.semesters)) throw new Error('Missing authoritative IE fixture');
  const category = categories.find((c: any) => c.category_id === GATEWAY_CATEGORY_ID);
  if (!category || !Array.isArray(category.course_ids)) throw new Error('Missing gateway category');
  const oldIds = new Set(category.course_ids);
  if (meta.board_data_version !== '22cc097f64c20d4c' || oldIds.size !== historicallyListed.size
      || [...historicallyListed].some(id => !oldIds.has(id))) {
    throw new Error('Exact audited IE fixture revision required');
  }
  const historical = (row: any) => row.category_id === GATEWAY_CATEGORY_ID
    || isGatewayPlaceholderId(row.course_id) || oldIds.has(row.course_id)
    || current.has(canonical(row.course_id) ?? '') || historicallyListed.has(canonical(row.course_id) ?? '');
  const legacyRows = meta.program_repository_courses.filter(historical);
  const ordinaryRows = ordinary.map(row => ({
    course_id: row.course_id, name_he: row.name_he, weekly_hours: 2, credits: 2,
    category_id: GATEWAY_CATEGORY_ID, program_category_name_he: category.name_he,
    source: 'tau_humanities_current_review', offering_source_url: manifest.source_url,
    official_data_year: 2026, offered_semesters: [...row.schedule_semesters], offered_in_year: true,
    effective_allowed_semesters: board.semesters.map((sem: any) => sem.semester_id)
      .filter((id: string) => row.schedule_semesters.some(term => id.endsWith('_semester_' + term.toLowerCase()))),
    syllabus_url: null, official_details_available: false, is_mandatory: false, placement_policy: 'flexible',
    does_not_count_as_engineering_elective: true,
  }));
  const mounted = {
    ...board,
    metadata: {
      ...meta,
      humanities_review: { ...options, ordinary_projection_mounted_for_review: true,
        historical_course_details: legacyRows },
      program_repository_courses: [...meta.program_repository_courses.filter((row: any) => !historical(row)), ...ordinaryRows],
      program_requirements_categories: { ...meta.program_requirements_categories,
        categories: categories.map((cat: any) => cat.category_id === GATEWAY_CATEGORY_ID
          ? { ...cat, course_ids: [...ordinaryIds], min_courses: 0, min_credits: 6, needs_review: true } : cat),
      },
    },
  };
  mountedReviewBoards.add(mounted);
  return mounted;
}

/** Nominal accounting view, not a graduation decision; no deletion from saved boards.
 * Strip out-of-pool old/unknown placements and anonymous humanities counts only
 * from the detached accounting copy. Preserve visible IDs in caller's real state.
 */
export function recomputeMountedIeReviewRequirements(board: any,
  semesters: readonly BoardSemesterState[], counts: Record<string, number> = {},
  identified: readonly string[] = [], completed: readonly string[] = []) {
  if (board === null || typeof board !== 'object' || !mountedReviewBoards.has(board)) {
    throw new Error('Detached IE review mount required');
  }
  const trustedOther = nonHumanitiesIds(board);
  const countable = (raw: string) => {
    const id = canonical(raw);
    return id !== null && (ordinaryIds.has(id) || trustedOther.has(id));
  };
  const normalize = (ids: readonly string[]) => ids.filter(countable).map(raw => canonical(raw)!);
  const accounting = semesters.map(sem => ({
    semesterId: sem.semesterId, courseIds: normalize(sem.courseIds).filter(id => {
      const row = ordinaryById.get(id);
      const term = /^year_\d+_semester_([ab])$/.exec(sem.semesterId)?.[1]?.toUpperCase();
      return !row || (!!term && row.schedule_semesters.includes(term));
    }),
  }));
  const sanitizedBoard = {
    ...board,
    semesters: board.semesters.map((sem: any) => ({
      ...sem, courses: sem.courses.filter((row: any) => trustedOther.has(canonical(row.course_id) ?? '')),
    })),
    metadata: {
      ...board.metadata, completed_course_ids: normalize(board.metadata.completed_course_ids ?? []),
      program_requirements_categories: {
        ...board.metadata.program_requirements_categories,
        categories: board.metadata.program_requirements_categories.categories.map((cat: any) =>
          cat.category_id === GATEWAY_CATEGORY_ID
            ? { ...cat, course_ids: [...ordinaryIds], needs_review: true, min_courses: 0, min_credits: 6 }
            : cat),
      },
    },
  };
  const namedCounts = { ...counts };
  delete namedCounts[GATEWAY_CATEGORY_ID];
  return { nominal: recomputeRequirements(sanitizedBoard, accounting, namedCounts, normalize(identified), normalize(completed), { allowExplicitNoCoreMinimum: true }),
    activationAllowed: false as const, degreeRulesVerified: false as const, accounting };
}
