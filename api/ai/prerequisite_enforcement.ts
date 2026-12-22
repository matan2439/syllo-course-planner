/**
 * Blocking enforcement of OFFICIAL, VERIFIED prerequisites (AND/OR) for new
 * AI proposals — the switch-on of what `prerequisites.ts` used to only audit
 * in shadow mode.
 *
 * Classification of every unmet verified requirement (per requirement group,
 * where a group is "one of these alternatives"):
 *
 *  - `blocking`: the planner could have prevented it. At least one
 *    alternative is in this program's course universe, so the planner can
 *    add it earlier, delay the dependent course, or drop the dependent
 *    course. A proposal carrying a blocking group is NOT valid and must not
 *    be presented as valid or applied.
 *  - `official_data_exception`: the violation is an inconsistency of the
 *    official data / official program path itself, not a planning choice:
 *      * no placement inside this planning window could cure it: every
 *        alternative lies OUTSIDE this program's universe (the planner
 *        cannot add or order it — e.g. D1 in the PR #153 discrepancy
 *        register: mechanical-engineering 0542-3804 officially requires
 *        0509-1820, a course the official ME path never takes; the path
 *        takes 0542-1821 instead), or
 *      * the official sources disagree / the record is flagged
 *        `needs_review`, or
 *      * the identical violation already sits in the baseline board the AI
 *        started from AND the course is pinned/locked there (committed
 *        board / official default skeleton) — the AI cannot move it, so it
 *        plans around it and discloses it. An unpinned pre-placed course is
 *        NOT an exception: the planner must fix it or the plan blocks.
 *    Exceptions never block building or applying a plan, but they are always
 *    disclosed by name in Hebrew — never silent, never labelled "valid
 *    without caveats" by omission.
 *  - `advisory`: the record is not `verified` (unknown / none_listed /
 *    assumed_none / not_in_catalog), or the student's completion history is
 *    unknown (an empty completed list then means "never asked", not
 *    "nothing completed"). Advisory requirements never block.
 *
 * Scope: this runs only on models built for AI proposals
 * (`enforceVerifiedPrerequisites`). Manual board editing keeps its existing
 * validation unchanged, so existing student plans are never retroactively
 * invalidated by this layer.
 */
import {
  loadPrerequisiteCatalog,
  prerequisiteRecord,
  shadowPrerequisiteAudit,
  type EquivalenceCatalog,
  type PrerequisiteCatalog,
} from './prerequisites';
import type { ConstraintModel, PlanState } from './planner_types';

export type PrerequisiteClassification = 'blocking' | 'official_data_exception' | 'advisory';

export interface ClassifiedPrerequisiteViolation {
  courseId: string;
  semesterId: string;
  classification: Exclude<PrerequisiteClassification, 'advisory'>;
  /** Unmet requirement groups that make this violation blocking (alternatives per group). */
  blockingGroups: string[][];
  /** Unmet requirement groups classified as official-data exceptions. */
  exceptionGroups: string[][];
  /** Why each exception group is an exception (same order as exceptionGroups). */
  exceptionReasonsHe: string[];
  /** Hebrew explanation naming the course and the missing prerequisite(s). */
  messageHe: string;
}

export interface PrerequisiteEnforcementResult {
  blocking: ClassifiedPrerequisiteViolation[];
  officialDataExceptions: ClassifiedPrerequisiteViolation[];
}

const groupKey = (courseId: string, group: string[]) => `${courseId}|${[...group].sort().join(',')}`;
const baselineGroupCache = new WeakMap<ConstraintModel, Set<string>>();


/**
 * Could any placement inside this window cure an unmet group? Curable when an
 * in-universe alternative can sit strictly before the dependent course, or
 * the dependent course (not annual/fixed) can move to a semester after an
 * alternative, or the dependent course is an elective the planner may drop.
 * Incurable example (official skeleton): an annual mandatory course starting
 * in the window's first semester whose prerequisite is mandatory in that
 * same first semester — nothing can precede it and it cannot be delayed.
 */
function groupIsCurable(
  group: string[],
  courseId: string,
  semesterIndex: number,
  model: ConstraintModel,
): boolean {
  const profile = model.profiles.get(courseId);
  // An elective is curable by dropping/delaying only when a prerequisite
  // alternative exists in this program at all; an offered elective whose
  // every alternative is outside the program is a registrar inconsistency,
  // not a planning choice.
  if (profile && !profile.is_mandatory) return group.some((id) => model.profiles.has(id));
  const legalIndices = (id: string): number[] => {
    const p = model.profiles.get(id);
    const allowed = p?.effective_allowed_semesters ?? p?.offered_semesters
      ?? p?.allowed_semesters ?? p?.program_allowed_semesters;
    const ids = allowed?.length ? allowed : model.knownSemesterIds;
    return ids.map((sem) => model.knownSemesterIds.indexOf(sem)).filter((i) => i >= 0);
  };
  const alternatives = group.filter((id) => model.profiles.has(id));
  if (!alternatives.length) return false;
  if (alternatives.some((id) => legalIndices(id).some((i) => i < semesterIndex))) return true;
  const movable = profile && !profile.is_annual && profile.placement_policy !== 'fixed'
    && !(profile.spans_semesters?.length);
  if (!movable) return false;
  const earliestAlternative = Math.min(...alternatives.flatMap(legalIndices));
  return legalIndices(courseId).some((i) => i > earliestAlternative);
}

/**
 * Classify the verified-prerequisite violations of `state` under `model`.
 * Pure and deterministic; the catalog/equivalences default to the committed
 * local data (no network). `baseline` defaults to the model's recorded
 * baseline board (the board the AI started from).
 */
export function classifyVerifiedPrerequisites(
  state: PlanState,
  model: ConstraintModel,
  opts: {
    catalog?: PrerequisiteCatalog | null;
    equivalences?: EquivalenceCatalog;
    baseline?: PlanState | null;
  } = {},
): PrerequisiteEnforcementResult {
  const result: PrerequisiteEnforcementResult = { blocking: [], officialDataExceptions: [] };
  // Unknown completion history: never block on a guess (see header).
  if (!model.completedCoursesKnown) return result;
  const catalog = opts.catalog === undefined ? loadPrerequisiteCatalog() : opts.catalog;
  if (!catalog) return result;

  const satisfied = new Set<string>([
    ...model.completedCourseIds,
    ...(model.currentlyPlannedCourseIds ?? []),
  ]);
  const auditOf = (s: PlanState) => shadowPrerequisiteAudit({
    semesters: model.knownSemesterIds
      .filter((id) => (s.semesters[id] ?? []).length > 0)
      .map((id) => ({ semesterId: id, courseIds: s.semesters[id] })),
    completedCourseIds: satisfied,
    catalog,
    equivalences: opts.equivalences,
    programId: model.programId,
  });

  // Violations already present in the baseline are inherited, not introduced.
  // The baseline never changes during planning, so cache its groups per model
  // (this runs on the search's validation hot path).
  const baseline = opts.baseline === undefined ? model.prerequisiteBaseline : opts.baseline;
  let baselineGroups = baseline ? baselineGroupCache.get(model) : undefined;
  if (baseline && !baselineGroups) {
    baselineGroups = new Set<string>();
    for (const check of auditOf(baseline).wouldBlock) {
      if (check.status !== 'verified') continue;
      for (const group of [...check.unmetPrerequisites, ...check.unmetCorequisites]) {
        baselineGroups.add(groupKey(check.courseId, group));
      }
    }
    if (opts.baseline === undefined) baselineGroupCache.set(model, baselineGroups);
  }
  baselineGroups ??= new Set<string>();

  const nameOf = (id: string, forCourseId?: string) => model.profiles.get(id)?.name_he
    ?? (forCourseId ? prerequisiteRecord(catalog, forCourseId).course_names?.[id] : undefined) ?? id;
  for (const check of auditOf(state).wouldBlock) {
    if (check.status !== 'verified') continue; // unverified stays advisory
    const record = prerequisiteRecord(catalog, check.courseId);
    const groups = [...check.unmetPrerequisites, ...check.unmetCorequisites];
    const blockingGroups: string[][] = [];
    const exceptionGroups: string[][] = [];
    const exceptionReasonsHe: string[] = [];
    for (const group of groups) {
      if (record.sources_disagree || record.needs_review) {
        exceptionGroups.push(group);
        exceptionReasonsHe.push('המקורות הרשמיים חלוקים לגבי תנאי הקדם של קורס זה');
      } else if (model.pinnedCourseIds.has(check.courseId) && baselineGroups.has(groupKey(check.courseId, group))) {
        exceptionGroups.push(group);
        exceptionReasonsHe.push('ההפרה כבר קיימת בלוח שממנו התחיל התכנון והקורס נעול בו (שלד רשמי/לוח קיים), כך שההצעה לא יצרה אותה ואינה יכולה להזיז את הקורס');
      } else if (!groupIsCurable(group, check.courseId, model.knownSemesterIds.indexOf(check.semesterId), model)) {
        exceptionGroups.push(group);
        exceptionReasonsHe.push(group.some((id) => model.profiles.has(id))
          ? 'אין שיבוץ בחלון התכנון שיכול למלא את הקדם לפני הקורס (שניהם במסלול הרשמי באותו סמסטר פתיחה) — אי־עקביות בנתון הרשמי/במסלול הרשמי'
          : 'אף חלופה של תנאי הקדם אינה חלק מתוכנית הלימודים הזו — אי־עקביות בנתון הרשמי/במסלול הרשמי');
      } else {
        blockingGroups.push(group);
      }
    }
    const describe = (gs: string[][]) => gs
      .map((group) => group.map((id) => nameOf(id, check.courseId)).join(' או '))
      .join('; ');
    if (blockingGroups.length) {
      result.blocking.push({
        courseId: check.courseId,
        semesterId: check.semesterId,
        classification: 'blocking',
        blockingGroups,
        exceptionGroups,
        exceptionReasonsHe,
        messageHe: `תנאי קדם רשמי לא מולא: ${nameOf(check.courseId)} דורש ${describe(blockingGroups)} לפניו. התוכנית אינה תקפה עד שהקדם יושלם, ישובץ מוקדם יותר, או שהקורס יידחה/יוסר.`,
      });
    } else if (exceptionGroups.length) {
      result.officialDataExceptions.push({
        courseId: check.courseId,
        semesterId: check.semesterId,
        classification: 'official_data_exception',
        blockingGroups,
        exceptionGroups,
        exceptionReasonsHe,
        messageHe: `חריגת נתון רשמי (אינה חוסמת): ${nameOf(check.courseId)} דורש רשמית ${describe(exceptionGroups)}, אך ${exceptionReasonsHe[0]}. מומלץ לוודא מול מזכירות התוכנית.`,
      });
    }
  }
  return result;
}
