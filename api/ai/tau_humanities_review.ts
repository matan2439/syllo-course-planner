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
  if (!scope(input.programId)) return { allowed: true, rejected: [] };
  const options = humanitiesReviewOptions(input.programId);
  if (!options) throw new Error('Missing review source');
  const nonHumanities = nonHumanitiesIds(input.boardJson);
  const existing = new Map<string, number>();
  for (const sem of input.saved) for (const id of sem.courseIds) {
    const key = JSON.stringify([sem.semesterId, id]);
    existing.set(key, (existing.get(key) ?? 0) + 1);
  }
  const rejected: Array<{ semesterId: string; courseId: string }> = [];
  for (const sem of input.proposed) for (const id of sem.courseIds) {
    const key = JSON.stringify([sem.semesterId, id]);
    const retained = existing.get(key) ?? 0;
    if (retained > 0) { existing.set(key, retained - 1); continue; }
    const base = canonical(id);
    if (isGatewayPlaceholderId(id) || !base || !nonHumanities.has(base)) {
      rejected.push({ semesterId: sem.semesterId, courseId: id });
    }
  }
  return { allowed: !rejected.length, rejected };
}

export function hasDraftHumanitiesReview(programId: string): boolean {
  return scope(programId) !== null;
}
