/**
 * academic_progress.ts — ONE authoritative recognition of what a student has
 * already completed, and what the degree therefore still requires.
 *
 * ── The defect this exists to fix ────────────────────────────────────────────
 * The shared requirement accounting was asymmetric. `assessCompleteness`
 * filtered mandatory requirements by `completedCourseIds`, and `priorHours`
 * credited completed hours — but `CategoryReq.required` was the program's FULL
 * `min_courses` and nothing ever reduced it, while `categoriesSatisfied`
 * counted only courses PLACED in the plan state (which
 * `planContextToState` has already stripped completed courses from). A student
 * who had genuinely completed the one course their category required was still
 * told to take another from the same category.
 *
 * ── What is authoritative here ───────────────────────────────────────────────
 * Only two things: the program's own requirement declaration
 * (`metadata.program_requirements_categories` — `min_courses` plus an explicit
 * `course_ids` pool per category) and the catalog record for a course id.
 * Nothing else may create a contribution:
 *
 *   - an aggregate hours total never creates a course identity;
 *   - a user-entered label never creates a course identity;
 *   - a course TITLE never determines a category;
 *   - a syllabus topic never determines a formal degree category.
 *
 * ── Category semantics, established from the real data, not assumed ──────────
 * `min_courses` is a COUNT of courses, not credits. In the TAU Mechanical
 * program the pools of the categories that actually require something
 * (`min_courses > 0`) are pairwise DISJOINT — verified directly against
 * `data/boards/mechanical_engineering_2027.json`. So membership is FIXED, and
 * there is no allocation/choice rule to model: a deterministic allocation layer
 * would have been inventing a rule this program does not have.
 *
 * That is a fact about today's data, not a licence to assume it forever. So a
 * course found in two or more requiring pools is NOT silently allocated to one
 * of them and NOT counted twice: it is reported as `ambiguous` and contributes
 * to no category, because over-crediting could let someone believe a
 * requirement is met when the program never said so. Under-crediting is
 * recoverable — the planner simply schedules a course — and it is surfaced
 * rather than hidden.
 *
 * ── Generic by construction ─────────────────────────────────────────────────
 * Nothing here reads a course id, a Hebrew category name, a year, or a title.
 * It consumes typed requirements and a course→pool mapping, so a different
 * program model is the only thing another degree needs.
 */
import { createHash } from 'crypto';
import {
  bestSurplusAllocation,
  type CategorySubstitution,
} from './category_substitution';

/** One category as the PROGRAM declares it. */
export interface ProgramCategoryRequirement {
  categoryId: string;
  name: string;
  /** Minimum number of courses the program requires from this pool. */
  minCourses: number;
  /** Minimum credits (ש"ס) from this pool, when the program states one (> 0). */
  minCredits?: number;
  /** The authoritative membership pool. Nothing else confers membership. */
  courseIds: readonly string[];
}

/** Why a completed course did or did not contribute. Never inferred. */
export type RecognitionStatus =
  /** In the catalog, and mapped to exactly one requiring category. */
  | 'recognized_category'
  /** In the catalog, but no requiring category claims it. Credits still count. */
  | 'recognized_no_category'
  /** In two or more requiring pools with no authoritative rule to choose. */
  | 'ambiguous_category'
  /** No authoritative catalog record — contributes nothing at all. */
  | 'unresolved';

export interface CompletedCourseRecognition {
  courseId: string;
  status: RecognitionStatus;
  /** Authoritative hours, or null when the catalog does not state them. */
  hours: number | null;
  /** The single category it contributed to, when status is recognized_category. */
  categoryId?: string;
  /** Every requiring pool containing it — populated for the ambiguous case. */
  candidateCategoryIds?: string[];
}

export interface CategoryProgress {
  categoryId: string;
  name: string;
  /** The program's own minimum. Never mutated. */
  required: number;
  /** Completed course ids authoritatively recognized for this category. */
  satisfiedBy: string[];
  /** What the plan must still supply: `max(0, required - satisfiedBy.length - unidentified count)`. */
  remainingRequired: number;
  /** Stated credit minimum, present only when the program declares minCredits > 0. */
  requiredCredits?: number;
  /** Credits still to supply from identified completions (unnamed counts have no known weight). */
  remainingCredits?: number;
  /**
   * Completed from-category courses counted toward this category under a
   * recorded one-way substitution (see category_substitution.ts). Present
   * only when a substitution actually allocated surplus here; these ids are
   * NOT in `satisfiedBy`, which stays this category's own pool only.
   */
  substitutedBy?: string[];
  /** Substituted courses in total, including unnamed surplus (count only). */
  substitutedCount?: number;
}

/** A completed course's proven contribution to prerequisite eligibility. */
export interface PrerequisiteContribution {
  completedCourseId: string;
  /** Courses whose complete authoritative prerequisite set is now satisfied. */
  unlockedCourseIds: string[];
}

/** The prerequisite facts supplied by the authoritative program catalog. */
export interface ProgramCoursePrerequisiteFact {
  courseId: string;
  name: string;
  prerequisiteCourseIds: readonly string[];
}

export interface AcademicProgress {
  /** Deduplicated and sorted — the same id reported twice is one course. */
  completedCourseIds: string[];
  /** Completed ids with an authoritative catalog record. */
  recognizedCourseIds: string[];
  /** Completed ids with NO authoritative record. Unknown, not absent. */
  unresolvedCourseIds: string[];
  /** Completed ids claimed by two or more requiring pools. */
  ambiguousCourseIds: string[];
  /**
   * Hours credited from authoritative course records only. A recognized course
   * whose catalog hours are unknown adds nothing rather than a guess.
   */
  recognizedHours: number;
  /** Recognized courses whose authoritative hours are unknown — disclosure. */
  unknownHoursCourseIds: string[];
  categories: CategoryProgress[];
  /** Unnamed completed courses per requiring category that reduced `remainingRequired` (positive counts only). */
  unidentifiedCompletedByCategory: Record<string, number>;
  perCourse: CompletedCourseRecognition[];
  prerequisiteContributions: PrerequisiteContribution[];
  /** Dependents with incompatible authoritative prerequisite definitions. */
  conflictingPrerequisiteCourseIds: string[];
  /** Internal display labels for factual explanations; never category evidence. */
  courseNames: Record<string, string>;
  /**
   * A stable digest of the RECOGNITION RESULT, for audit and for proving every
   * alternative in one response was planned against the same progress.
   *
   * Deliberately distinct from `apply_runtime.academicStatusDigest`, which
   * digests the raw status a CLIENT claims. This one digests what the SERVER
   * actually recognized from it; they answer different questions and a single
   * value could not honestly serve both.
   */
  digest: string;
}

export interface ComputeAcademicProgressInput {
  /** Raw completed ids as reported — duplicates and unknowns welcome. */
  completedCourseIds: readonly string[];
  /** Authoritative catalog hours by course id. Absent id ⇒ no catalog record. */
  catalogHours: ReadonlyMap<string, number | null | undefined>;
  /** The program's declared requirements. */
  requirements: readonly ProgramCategoryRequirement[];
  /** Optional for generic accounting callers; planner models always supply it. */
  prerequisiteFacts?: readonly ProgramCoursePrerequisiteFact[];
  /**
   * Courses the student reports completing in a category without naming them
   * (e.g. "3 שער רוח courses"). They reduce what the plan must still supply but
   * never appear in `satisfiedBy`, which stays identified-courses only.
   */
  unidentifiedCompletedByCategory?: Readonly<Record<string, number>>;
  /**
   * One-way category substitutions the program records as data (e.g. CS core
   * instead of CS elective). Surplus completed from-category courses beyond
   * that category's own minimums reduce the to-category's remaining
   * requirement, exactly as validate/progress count them. Absent = none,
   * and recognition is byte-identical to before.
   */
  categorySubstitutions?: readonly CategorySubstitution[];
}

const sha16 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);

/**
 * Recognize completion against the authoritative program and catalog.
 *
 * Pure and deterministic: every output list is sorted, so nothing depends on
 * the order ids arrived in, the order categories are declared in, or object
 * key order.
 */
export function computeAcademicProgress(input: ComputeAcademicProgressInput): AcademicProgress {
  // Duplicates collapse here, once, before anything can count them twice —
  // including the same id appearing in both a "courses" and an "electives"
  // section of the request, which arrive as one list by the time they reach us.
  const completedCourseIds = [...new Set(input.completedCourseIds.map((id) => String(id)))].sort();

  // Only categories that actually REQUIRE something can be satisfied. A pool
  // with `minCourses: 0` (an "other/by approval" bucket) is not a requirement,
  // so membership in it is not a contribution and does not make a course
  // ambiguous either.
  const requiring = input.requirements
    .filter((c) => c.minCourses > 0 || (typeof c.minCredits === 'number' && c.minCredits > 0))
    .slice()
    .sort((a, b) => (a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0));

  /** course id → every requiring category claiming it. */
  const claims = new Map<string, string[]>();
  for (const cat of requiring) {
    for (const id of new Set(cat.courseIds)) {
      const list = claims.get(id) ?? [];
      if (!list.includes(cat.categoryId)) list.push(cat.categoryId);
      claims.set(id, list);
    }
  }

  const perCourse: CompletedCourseRecognition[] = [];
  const satisfiedByCategory = new Map<string, string[]>();
  const unknownHoursCourseIds: string[] = [];
  let recognizedHours = 0;

  for (const courseId of completedCourseIds) {
    const hasRecord = input.catalogHours.has(courseId);
    if (!hasRecord) {
      // No authoritative record: no credits, no category, no prerequisite claim
      // beyond what the planner's own engine derives from the id itself.
      perCourse.push({ courseId, status: 'unresolved', hours: null });
      continue;
    }

    const raw = input.catalogHours.get(courseId);
    const hours = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    if (hours === null) unknownHoursCourseIds.push(courseId);
    else recognizedHours += hours;

    const claimedBy = (claims.get(courseId) ?? []).slice().sort();
    if (claimedBy.length === 0) {
      // Genuinely completed and credited, but no requiring category claims it.
      perCourse.push({ courseId, status: 'recognized_no_category', hours });
      continue;
    }
    if (claimedBy.length > 1) {
      // Two authoritative pools, no authoritative rule to choose between them.
      // Counting it for both would manufacture a satisfied requirement; picking
      // one arbitrarily would be a decision the program never made.
      perCourse.push({ courseId, status: 'ambiguous_category', hours, candidateCategoryIds: claimedBy });
      continue;
    }

    const categoryId = claimedBy[0];
    perCourse.push({ courseId, status: 'recognized_category', hours, categoryId });
    satisfiedByCategory.set(categoryId, [...(satisfiedByCategory.get(categoryId) ?? []), courseId]);
  }

  const hoursOfCompleted = new Map(perCourse.map((c) => [c.courseId, c.hours]));
  const categories: CategoryProgress[] = requiring.map((cat) => {
    const satisfiedBy = (satisfiedByCategory.get(cat.categoryId) ?? []).slice().sort();
    const minCredits = typeof cat.minCredits === 'number' && cat.minCredits > 0 ? cat.minCredits : null;
    const creditedHours = satisfiedBy.reduce((sum, id) => sum + (hoursOfCompleted.get(id) ?? 0), 0);
    return {
      categoryId: cat.categoryId,
      name: cat.name,
      required: cat.minCourses,
      satisfiedBy,
      // A student cannot "over-satisfy" a category into negative work.
      remainingRequired: Math.max(
        0,
        cat.minCourses - satisfiedBy.length - (input.unidentifiedCompletedByCategory?.[cat.categoryId] ?? 0),
      ),
      ...(minCredits !== null ? {
        requiredCredits: minCredits,
        remainingCredits: Math.max(0, Math.round((minCredits - creditedHours) * 10) / 10),
      } : {}),
    };
  });

  // One-way category substitution over COMPLETED courses: surplus recognized
  // from-category completions beyond that category's own minimums count
  // toward the to-category, so `remainingRequired`/`remainingCredits` agree
  // with validate/progress instead of buying the to-category a second time.
  // Only recognized completions participate — an ambiguous course (claimed
  // by two pools) is in neither `satisfiedBy`, so it can never manufacture
  // surplus here. Placed (not yet completed) surplus is planner_goals' side
  // of the same accounting.
  for (const substitution of input.categorySubstitutions ?? []) {
    const sourceReq = requiring.find((c) => c.categoryId === substitution.fromCategoryId);
    const targetReq = requiring.find((c) => c.categoryId === substitution.toCategoryId);
    const source = categories.find((c) => c.categoryId === substitution.fromCategoryId);
    const target = categories.find((c) => c.categoryId === substitution.toCategoryId);
    if (!sourceReq || !targetReq || !source || !target) continue;
    // Validate's gates: the from-category must itself be satisfied, and a
    // to-category already satisfied needs no substitution.
    if (source.remainingRequired > 0 || (source.remainingCredits ?? 0) > 0) continue;
    if (target.remainingRequired === 0 && (target.remainingCredits ?? 0) === 0) continue;
    const targetUnnamed = input.unidentifiedCompletedByCategory?.[target.categoryId] ?? 0;
    const targetCredits = target.satisfiedBy
      .reduce((sum, id) => sum + (hoursOfCompleted.get(id) ?? 0), 0);
    const allocation = bestSurplusAllocation({
      sourceIds: source.satisfiedBy,
      hoursOf: (id) => hoursOfCompleted.get(id) ?? 0,
      sourceUnnamed: input.unidentifiedCompletedByCategory?.[source.categoryId] ?? 0,
      sourceMinCount: sourceReq.minCourses,
      sourceMinCredits: typeof sourceReq.minCredits === 'number' && sourceReq.minCredits > 0
        ? sourceReq.minCredits : null,
      targetCount: target.satisfiedBy.length + targetUnnamed + (target.substitutedCount ?? 0),
      targetCredits: targetCredits
        + (target.substitutedBy ?? []).reduce((sum, id) => sum + (hoursOfCompleted.get(id) ?? 0), 0),
      targetMinCount: targetReq.minCourses,
      targetMinCredits: typeof targetReq.minCredits === 'number' && targetReq.minCredits > 0
        ? targetReq.minCredits : null,
    });
    if (!allocation) continue;
    target.substitutedBy = [...(target.substitutedBy ?? []), ...allocation.surplusIds].sort();
    target.substitutedCount = (target.substitutedCount ?? 0) + allocation.surplusCount;
    target.remainingRequired = Math.max(0, target.remainingRequired - allocation.surplusCount);
    if (target.remainingCredits !== undefined) {
      target.remainingCredits = Math.max(
        0, Math.round((target.remainingCredits - allocation.surplusCredits) * 10) / 10);
    }
  }

  const byStatus = (s: RecognitionStatus) =>
    perCourse.filter((c) => c.status === s).map((c) => c.courseId).sort();

  const recognizedSet = new Set(
    perCourse.filter((c) => c.status !== 'unresolved').map((c) => c.courseId),
  );
  const courseNames: Record<string, string> = {};
  const unlockedByCompleted = new Map<string, Set<string>>();
  const factsByCourse = new Map<string, ProgramCoursePrerequisiteFact[]>();
  for (const fact of input.prerequisiteFacts ?? []) {
    factsByCourse.set(fact.courseId, [...(factsByCourse.get(fact.courseId) ?? []), fact]);
  }
  const conflictingPrerequisiteCourseIds: string[] = [];
  for (const courseId of [...factsByCourse.keys()].sort()) {
    const facts = factsByCourse.get(courseId)!;
    courseNames[courseId] = facts.map((f) => f.name).sort()[0] ?? courseId;
    const definitions = new Map<string, string[]>();
    for (const fact of facts) {
      const prerequisites = [...new Set(fact.prerequisiteCourseIds.map(String))].sort();
      definitions.set(JSON.stringify(prerequisites), prerequisites);
    }
    if (definitions.size > 1) {
      conflictingPrerequisiteCourseIds.push(courseId);
      continue;
    }
    const prerequisites = [...definitions.values()][0] ?? [];
    if (!prerequisites.length || !prerequisites.every((id) => recognizedSet.has(id))) continue;
    for (const completedCourseId of prerequisites) {
      const unlocked = unlockedByCompleted.get(completedCourseId) ?? new Set<string>();
      unlocked.add(courseId);
      unlockedByCompleted.set(completedCourseId, unlocked);
    }
  }
  const prerequisiteContributions: PrerequisiteContribution[] = [...unlockedByCompleted]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([completedCourseId, unlocked]) => ({
      completedCourseId,
      unlockedCourseIds: [...unlocked].sort(),
    }));

  const progress: Omit<AcademicProgress, 'digest'> = {
    completedCourseIds,
    recognizedCourseIds: perCourse.filter((c) => c.status !== 'unresolved').map((c) => c.courseId).sort(),
    unresolvedCourseIds: byStatus('unresolved'),
    ambiguousCourseIds: byStatus('ambiguous_category'),
    recognizedHours,
    unknownHoursCourseIds: unknownHoursCourseIds.slice().sort(),
    categories,
    unidentifiedCompletedByCategory: Object.fromEntries(
      requiring
        .map((cat) => [cat.categoryId, input.unidentifiedCompletedByCategory?.[cat.categoryId] ?? 0] as const)
        .filter(([, n]) => n > 0),
    ),
    perCourse,
    prerequisiteContributions,
    conflictingPrerequisiteCourseIds,
    courseNames,
  };

  // Digest the DECISIONS, not the inputs: two different inputs that were
  // recognized identically describe the same academic reality.
  const digestSource = JSON.stringify({
    recognized: progress.recognizedCourseIds,
    unresolved: progress.unresolvedCourseIds,
    ambiguous: progress.ambiguousCourseIds,
    hours: progress.recognizedHours,
    categories: progress.categories.map((c) => [c.categoryId, c.required, c.remainingRequired, c.satisfiedBy, c.requiredCredits ?? null, c.remainingCredits ?? null, c.substitutedBy ?? null, c.substitutedCount ?? null]),
    prerequisiteContributions: progress.prerequisiteContributions,
    conflictingPrerequisiteCourseIds: progress.conflictingPrerequisiteCourseIds,
  });

  return { ...progress, digest: `ap_${sha16(digestSource)}` };
}

/** True when nothing about the degree is still outstanding by category. */
export function allCategoriesSatisfiedByCompletion(progress: AcademicProgress): boolean {
  return progress.categories.every((c) => c.remainingRequired === 0);
}

// ── E4/E6: what remains, and how to say it truthfully ───────────────────────

/**
 * The lean, user-facing view of prior completion. Deliberately carries no
 * digest, no rule objects, no pools and no score internals — the UI needs to
 * know what was recognized and what remains, not how the engine decided it.
 */
export interface AcademicProgressDisclosure {
  recognizedCourseCount: number;
  recognizedHours: number;
  /** Completed ids with no authoritative catalog record. */
  unresolvedCourseIds: string[];
  /** Recognized, but claimed by two requiring pools with no rule to choose. */
  ambiguousCourseIds: string[];
  /** Recognized and credited, but claimed by no requiring category. */
  creditOnlyCourseIds: string[];
  /** Per category: what the program asks, and what is still owed. */
  remainingByCategory: Array<{ name: string; required: number; remaining: number; satisfiedBy: string[] }>;
  /** Lean factual prerequisite contribution; names are carried only in prose. */
  prerequisiteContributions: PrerequisiteContribution[];
  /** Conflicting catalog mappings were not used to infer eligibility. */
  conflictingPrerequisiteCourseIds: string[];
  /** Short factual Hebrew, one line per distinguishable outcome. */
  explanationHe: string[];
}

/**
 * Say only what the requirement engine actually proved.
 *
 * Each line names a DIFFERENT relationship, because collapsing them would let
 * "we credited your hours" read as "you finished a requirement":
 *   - recognized AND satisfied a category;
 *   - recognized and credited, but no authoritative category claimed it;
 *   - recognized but claimed by two categories, so no rule decided it;
 *   - no authoritative record at all, so it changed nothing.
 */
export function describeAcademicProgress(progress: AcademicProgress): AcademicProgressDisclosure {
  const nameOf = new Map(progress.categories.map((c) => [c.categoryId, c.name]));
  const explanationHe: string[] = [];

  for (const cat of progress.categories) {
    if (cat.substitutedCount) {
      const courses = (cat.substitutedBy ?? []).join(', ');
      explanationHe.push(
        courses
          ? `הקורסים שהשלמת (${courses}) הוכרו במקום דרישת "${cat.name}" לפי כלל ההחלפה החד-כיווני של התוכנית.`
          : `${cat.substitutedCount} קורסים שהשלמת הוכרו במקום דרישת "${cat.name}" לפי כלל ההחלפה החד-כיווני של התוכנית.`,
      );
    }
    if (!cat.satisfiedBy.length) continue;
    const courses = cat.satisfiedBy.join(', ');
    explanationHe.push(
      cat.remainingRequired === 0
        ? `הקורסים שהשלמת (${courses}) הוכרו והשלימו את דרישת "${cat.name}".`
        : `הקורסים שהשלמת (${courses}) הוכרו בדרישת "${cat.name}"; נותרו ${cat.remainingRequired} קורסים להשלמתה.`,
    );
  }

  const creditOnly = progress.perCourse.filter((c) => c.status === 'recognized_no_category');
  for (const c of creditOnly) {
    explanationHe.push(
      c.hours === null
        ? `הקורס ${c.courseId} הוכר, אך שעותיו אינן ידועות ולכן לא נזקפו נקודות זכות.`
        : `הקורס ${c.courseId} הוכר ונזקף בשעות התואר, אך לא נמצא שיוך סמכותי לקטגוריית בחירה.`,
    );
  }

  for (const c of progress.perCourse.filter((x) => x.status === 'ambiguous_category')) {
    const names = (c.candidateCategoryIds ?? []).map((id) => nameOf.get(id) ?? id).join(', ');
    explanationHe.push(
      `הקורס ${c.courseId} מופיע ביותר מקטגוריית דרישה אחת (${names}), ואין כלל סמכותי שקובע לאיזו הוא נזקף — לכן הוא לא שינה אף דרישה.`,
    );
  }

  for (const id of progress.unresolvedCourseIds) {
    explanationHe.push(`לקורס ${id} לא נמצא רישום סמכותי, ולכן הוא לא שינה את דרישות התואר.`);
  }

  for (const contribution of progress.prerequisiteContributions) {
    const completedName = progress.courseNames[contribution.completedCourseId] ?? contribution.completedCourseId;
    const unlockedNames = contribution.unlockedCourseIds
      .map((id) => progress.courseNames[id] ?? id)
      .join(', ');
    explanationHe.push(
      `השלמת "${completedName}" סיפקה תנאי קדם מלא ופתחה את האפשרות ללמוד: ${unlockedNames}.`,
    );
  }

  for (const id of progress.conflictingPrerequisiteCourseIds) {
    const name = progress.courseNames[id] ?? id;
    explanationHe.push(
      `נמצאו הגדרות סותרות של תנאי הקדם עבור "${name}", ולכן לא הוסקה פתיחת קורס על בסיסן.`,
    );
  }

  return {
    recognizedCourseCount: progress.recognizedCourseIds.length,
    recognizedHours: progress.recognizedHours,
    unresolvedCourseIds: progress.unresolvedCourseIds,
    ambiguousCourseIds: progress.ambiguousCourseIds,
    creditOnlyCourseIds: creditOnly.map((c) => c.courseId).sort(),
    remainingByCategory: progress.categories.map((c) => ({
      name: c.name, required: c.required, remaining: c.remainingRequired, satisfiedBy: c.satisfiedBy,
    })),
    prerequisiteContributions: progress.prerequisiteContributions,
    conflictingPrerequisiteCourseIds: progress.conflictingPrerequisiteCourseIds,
    explanationHe,
  };
}
