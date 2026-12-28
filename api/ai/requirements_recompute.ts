/**
 * Recomputes the degree-requirements snapshot (`program_requirements_validation`) for ANY plan.
 *
 * The shipped board JSON carries this snapshot for the base board only, so after a manual edit or a
 * proposal the client-side badge would keep showing the base numbers. The rules must not be
 * re-implemented in React, so the server does it: this is a line-for-line port of
 * `validate_program_plan` in app/analysis/program_requirements.py (same inputs, same Hebrew strings,
 * same rounding). tests/api/requirements_recompute.test.ts checks it against Python-generated golden
 * output, so the two cannot drift silently.
 *
 * Returns null (caller keeps the base snapshot) whenever the board does not carry every input the
 * check needs - e.g. a board generated before `is_core` / `mandatory_course_ids` were emitted.
 */

import { type DegreeAmountReview, readBoardDegreeAmountReview, DEGREE_AMOUNT_REVIEW_WARNING } from '../../shared/planner/degree_amount_review';

// A type alias (not an interface) so it is assignable to the wire schema's passthrough shape.
export type RecomputedRequirements = {
  valid: boolean;
  degree_amount_review?: DegreeAmountReview;
  total_required_hours: number;
  planned_hours: number;
  unknown_hours_courses: number;
  remaining_hours: number;
  core_courses_total_min: number | null;
  core_courses_selected: number | null;
  core_courses_satisfied: boolean | null;
  group_results?: Array<{ group: string; min_courses: number; selected_courses: string[]; selected_count: number; satisfied: boolean; missing_count: number }>;
  category_results: Array<{
    category_id: string;
    name_he: string;
    min_courses: number;
    /** Present only when the program states a credit minimum (min_credits > 0). */
    min_credits?: number;
    selected_credits?: number;
    missing_credits?: number;
    /** Present only when the program states a cap (max_courses/max_credits >= 0). */
    max_courses?: number;
    excess_count?: number;
    max_credits?: number;
    excess_credits?: number;
    needs_review: boolean;
    membership_view_only?: boolean;
    is_core: boolean;
    selected_courses: string[];
    selected_count: number;
    satisfied: boolean;
    missing_count: number;
  }>;
  missing_mandatory_courses: string[];
  missing_required_categories: string[];
  warnings: string[];
  explanation: string;
};

interface CategoryBlock {
  group?: string;
  category_id: string;
  name_he?: string;
  min_courses?: number;
  min_credits?: number;
  max_courses?: number;
  max_credits?: number;
  needs_review?: boolean;
  membership_view_only?: boolean;
  is_core: boolean;
  course_ids: string[];
}

/** Mirrors eligibility_engine.normalize_course_id: 8 digits -> 'xxxx-xxxx', anything else unchanged. */
export function normalizeCourseIdLikePython(courseId: string): string {
  const digits = courseId.replace(/\D/g, '');
  return digits.length === 8 ? `${digits.slice(0, 4)}-${digits.slice(4)}` : courseId;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * plan_context.completed_category_counts — courses the student completed in a category without
 * naming them (e.g. how many שער רוח courses) — keeping only positive whole counts.
 */
export function completedCategoryCountsFromContext(planContext: unknown): Record<string, number> | undefined {
  const raw = (planContext as { completed_category_counts?: unknown } | null | undefined)?.completed_category_counts;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const counts = Object.fromEntries(
    Object.entries(raw).filter(([, n]) => Number.isInteger(n) && (n as number) > 0),
  ) as Record<string, number>;
  return Object.keys(counts).length ? counts : undefined;
}

/** Course identities, not anonymous category totals, can satisfy group unions. */
export function identifiedCourseIdsFromContext(planContext: unknown): string[] {
  const status = (planContext as { personal_status?: Record<string, unknown> } | null)?.personal_status;
  return [...new Set(['completed', 'currently_taking'].flatMap(key => {
    const entries = status?.[key];
    if (!Array.isArray(entries)) return [];
    return entries.flatMap(entry => typeof entry?.course_id === 'string' ? [normalizeCourseIdLikePython(entry.course_id)] : []);
  }))];
}

/**
 * Named COMPLETED course ids only (not currently-taking). The category counter
 * ("שער רוח שהשלמתי") is a total of completed courses in the category, so a
 * named completed course in that category is already inside the count and
 * must not be added again as an unnamed one.
 */
export function completedCourseIdsFromContext(planContext: unknown): string[] {
  const status = (planContext as { personal_status?: Record<string, unknown> } | null)?.personal_status;
  const entries = status?.completed;
  if (!Array.isArray(entries)) return [];
  return [...new Set(entries.flatMap(entry =>
    typeof entry?.course_id === 'string' ? [normalizeCourseIdLikePython(entry.course_id)] : []))];
}

export function recomputeRequirements(
  boardJson: any,
  semesters: ReadonlyArray<{ semesterId: string; courseIds: readonly string[] }>,
  /** Unnamed completed courses per category (see completedCategoryCountsFromContext). Counted, never listed. */
  unidentifiedCompletedByCategory: Readonly<Record<string, number>> = {},
  identifiedProgress: readonly string[] = [],
  /** Named completed ids (see completedCourseIdsFromContext): already inside the category counts above. */
  identifiedCompleted: readonly string[] = [],
  /** Detached hidden fixture review only; a program can explicitly have no core-count minimum.
   * Default remains fail-closed for legacy boards whose required fields might be absent. */
  reviewOptions: { allowExplicitNoCoreMinimum?: boolean } = {},
): RecomputedRequirements | null {
  const meta = boardJson?.metadata;
  const block = meta?.program_requirements_categories;
  // Only boards that ship a base snapshot show a badge at all; without one there is nothing to refresh.
  if (!meta?.program_requirements_validation || !block) return null;
  const review = readBoardDegreeAmountReview(meta, meta.window_of_program_id);
  const totalHours = block.total_required_hours;
  const coreTotalMin = block.core_courses_total_min;
  const groupMinimums = block.group_minimums as Record<string, number> | undefined;
  if (typeof totalHours !== 'number') return null;
  const reviewedNoCountMinimum = reviewOptions.allowExplicitNoCoreMinimum === true
    && coreTotalMin === null && Array.isArray(block.categories)
    && block.categories.some((cat: CategoryBlock) => typeof cat.min_credits === 'number' && cat.min_credits > 0);
  if (typeof coreTotalMin !== 'number' && !reviewedNoCountMinimum
      && !(coreTotalMin == null && groupMinimums && Object.keys(groupMinimums).length)) return null;
  if (!Array.isArray(block.mandatory_course_ids) || !Array.isArray(block.categories)) return null;
  const categories = block.categories as CategoryBlock[];
  if (categories.some((c) => typeof c.is_core !== 'boolean' || !Array.isArray(c.course_ids))) return null;

  // Weekly hours per course: what is on the base board first, then the elective universe.
  const hoursById = new Map<string, number | null>();
  // Annual (year-long) courses legitimately occupy both halves of one year:
  // their degree hours count once, with no duplicate warning.
  const annualSpansById = new Map<string, string[] | null>();
  const remember = (course: any) => {
    if (!course?.course_id) return;
    const id = normalizeCourseIdLikePython(String(course.course_id));
    if (course.is_annual === true || course.placement_policy === 'annual') {
      const spans = Array.isArray(course.spans_semesters)
        ? course.spans_semesters.filter((x: unknown): x is string => typeof x === 'string')
        : null;
      if (!annualSpansById.has(id) || (spans && spans.length)) annualSpansById.set(id, spans);
    }
    if (hoursById.has(id) && hoursById.get(id) !== null) return;
    hoursById.set(id, typeof course.weekly_hours === 'number' ? course.weekly_hours : null);
  };
  for (const semester of boardJson.semesters ?? []) for (const course of semester.courses ?? []) remember(course);
  for (const course of meta.program_repository_courses ?? []) remember(course);

  const plannedIds = new Set<string>();
  const placementsById = new Map<string, string[]>();
  let plannedHours = 0;
  let unknownHoursCount = 0;
  for (const semester of semesters) {
    for (const rawId of semester.courseIds) {
      if (!rawId) continue;
      const id = normalizeCourseIdLikePython(rawId);
      const placements = placementsById.get(id) ?? [];
      placements.push(semester.semesterId);
      placementsById.set(id, placements);
      // The same course placed twice counts once toward the hours quota.
      if (plannedIds.has(id)) continue;
      plannedIds.add(id);
      const hours = hoursById.get(id);
      if (typeof hours === 'number') plannedHours += hours;
      else unknownHoursCount += 1;
    }
  }
  const duplicateWarnings: string[] = [];
  for (const [id, placements] of placementsById) {
    if (placements.length < 2) continue;
    const semesterIds = [...new Set(placements)];
    const spans = annualSpansById.get(id);
    const isAnnualPair = annualSpansById.has(id) && (spans && spans.length
      ? semesterIds.every((semesterId) => spans.includes(semesterId)) && placements.length === semesterIds.length
      : semesterIds.length === 2 && placements.length === 2 &&
        /^year_(\d+)_semester_a$/.test(semesterIds.find((x) => x.endsWith('_semester_a')) ?? '') &&
        semesterIds.includes((semesterIds.find((x) => x.endsWith('_semester_a')) ?? '').replace('_semester_a', '_semester_b')));
    if (isAnnualPair) continue;
    duplicateWarnings.push(
      `שיבוץ כפול: הקורס ${id} מופיע ${placements.length} פעמים על הלוח (${semesterIds.join(', ')}); הוא נספר פעם אחת בלבד במכסת השעות`,
    );
  }

  const completed = new Set<string>((meta.completed_course_ids ?? []).map((c: string) => normalizeCourseIdLikePython(String(c))));
  // Named completed / currently-taking courses are progress toward their
  // category and the core total, not only toward group unions: a completed
  // core course must move the core header, not just its subcategory row.
  const identified = identifiedProgress.map((c) => normalizeCourseIdLikePython(String(c)));
  const allCourseIds = new Set<string>([...completed, ...plannedIds, ...identified]);

  const mandatoryIds = (block.mandatory_course_ids as string[]).map((c) => normalizeCourseIdLikePython(String(c)));
  const missingMandatory = mandatoryIds.filter((id) => !allCourseIds.has(id));

  // The category counter is a TOTAL ("שער רוח שהשלמתי (מתוך 3)"), so named
  // completed courses in the category are already inside it: only the part of
  // the count beyond them is genuinely unnamed. Without this, one שער רוח
  // course reported both by name and in the counter counted twice (+2 ש"ש).
  const namedCompleted = new Set<string>([
    ...completed,
    ...identifiedCompleted.map((c) => normalizeCourseIdLikePython(String(c))),
  ]);
  const effectiveUnnamed = (cat: CategoryBlock): number => {
    if (cat.membership_view_only) return 0;
    const pool = new Set(cat.course_ids.map((c) => normalizeCourseIdLikePython(String(c))));
    const namedInPool = [...namedCompleted].filter((id) => pool.has(id)).length;
    return Math.max(0, (unidentifiedCompletedByCategory[cat.category_id] ?? 0) - namedInPool);
  };

  const categoryResults: RecomputedRequirements['category_results'] = [];
  const missingRequiredCategories: string[] = [];
  let coreSelected = 0;
  for (const cat of categories) {
    const minCourses = cat.min_courses ?? 1;
    // A stated credit minimum (min_credits > 0, e.g. CS core 12 ש"ס) is enforced
    // alongside the course count; absent/null/0 means no credit minimum, so
    // programs that never stated one (ME/EE live) validate exactly as before.
    // Unnamed completed courses have no known weight, so they never add credits.
    const minCredits = typeof cat.min_credits === 'number' && cat.min_credits > 0 ? cat.min_credits : null;
    // A stated cap (max_courses/max_credits >= 0, 0 = none allowed) is enforced
    // alongside the minimums; absent/null means no cap, so programs that never
    // stated one (all shipped specs today) validate exactly as before.
    const maxCourses = typeof cat.max_courses === 'number' && Number.isInteger(cat.max_courses) && cat.max_courses >= 0
      ? cat.max_courses : null;
    const maxCredits = typeof cat.max_credits === 'number' && cat.max_credits >= 0 ? cat.max_credits : null;
    const needsReview = Boolean(cat.needs_review || cat.membership_view_only);
    const pool = new Set(cat.course_ids.map((c) => normalizeCourseIdLikePython(String(c))));
    const selected = [...allCourseIds].filter((id) => pool.has(id)).sort();
    const count = selected.length + effectiveUnnamed(cat);
    const selectedCredits = round1(selected.reduce((sum, id) => {
      const hours = hoursById.get(id);
      return sum + (typeof hours === 'number' ? hours : 0);
    }, 0));
    const satisfied = count >= minCourses
      && (minCredits === null || selectedCredits >= minCredits)
      && (maxCourses === null || count <= maxCourses)
      && (maxCredits === null || selectedCredits <= maxCredits);
    if (cat.is_core) coreSelected += count;
    if ((minCourses > 0 || minCredits !== null || maxCourses !== null || maxCredits !== null)
      && !needsReview && !satisfied) missingRequiredCategories.push(cat.category_id);
    categoryResults.push({
      category_id: cat.category_id,
      name_he: cat.name_he ?? cat.category_id,
      min_courses: minCourses,
      ...(minCredits !== null ? {
        min_credits: minCredits,
        selected_credits: selectedCredits,
        missing_credits: round1(Math.max(0, minCredits - selectedCredits)),
      } : {}),
      ...(maxCourses !== null ? {
        max_courses: maxCourses,
        excess_count: Math.max(0, count - maxCourses),
      } : {}),
      ...(maxCredits !== null ? {
        max_credits: maxCredits,
        selected_credits: selectedCredits,
        excess_credits: round1(Math.max(0, selectedCredits - maxCredits)),
      } : {}),
      needs_review: needsReview,
      is_core: cat.is_core,
      selected_courses: selected,
      selected_count: count,
      satisfied: satisfied && !cat.membership_view_only,
      ...(cat.membership_view_only ? { membership_view_only: true } : {}),
      missing_count: Math.max(0, minCourses - count),
    });
  }

  // Unnamed completed courses (e.g. "I finished 2 שער רוח courses") count toward the degree total,
  // not only their category: TAU engineering's 6 ש"ס humanities requirement is part of the total
  // credits (docs/requirements/shaar-ruach-credits.md). Their weight is the category's uniform
  // per-course hours (every שער רוח course is 2); a mixed-hours pool can't be credited blindly.
  for (const cat of categories) {
    const count = effectiveUnnamed(cat);
    if (count <= 0) continue;
    const known = new Set(cat.course_ids.map((c) => hoursById.get(normalizeCourseIdLikePython(String(c))))
      .filter((h): h is number => typeof h === 'number'));
    if (known.size === 1) plannedHours += count * [...known][0];
    else unknownHoursCount += count;
  }

  const coreSatisfied = coreTotalMin == null ? null : coreSelected >= coreTotalMin;
  if (coreSatisfied === false) missingRequiredCategories.push('core_total');

  const groupResults = Object.entries(groupMinimums ?? {}).map(([group, minimum]) => {
    const pool = new Set(categories.filter(cat => cat.group === group)
      .flatMap(cat => cat.course_ids.map(normalizeCourseIdLikePython)));
    const progress = identifiedProgress.map(normalizeCourseIdLikePython).filter(id => hoursById.has(id));
    const selected = [...new Set([...allCourseIds, ...progress])].filter(id => pool.has(id)).sort();
    const satisfied = selected.length >= minimum;
    if (!satisfied) missingRequiredCategories.push(`group:${group}`);
    return { group, min_courses: minimum, selected_courses: selected, selected_count: selected.length,
      satisfied, missing_count: Math.max(0, minimum - selected.length) };
  });

  const warnings: string[] = [...duplicateWarnings];
  if (unknownHoursCount > 0) {
    warnings.push(`חלק מהשעות אינן ידועות ולכן חישוב המכסה חלקי (${unknownHoursCount} קורסים ללא שעות)`);
  }
  if (missingMandatory.length > 0) warnings.push(`קורסי חובה חסרים: ${missingMandatory.join(', ')}`);
  for (const catId of missingRequiredCategories) {
    if (catId === 'core_total') {
      warnings.push(`נדרשים לפחות ${coreTotalMin} קורסי ליבה; נבחרו ${coreSelected}`);
    } else if (catId.startsWith('group:')) {
      const group = groupResults.find(g => `group:${g.group}` === catId)!;
      warnings.push(`קבוצת ${group.group}: ${group.selected_count}/${group.min_courses}`);
    } else {
      const cat = categories.find((c) => c.category_id === catId);
      const name = cat ? (cat.name_he ?? catId) : catId;
      const result = categoryResults.find((r) => r.category_id === catId);
      if (result?.excess_count) {
        warnings.push(`קטגוריה חרגה מהמקסימום: ${name} (${result.selected_count}/${result.max_courses} קורסים)`);
      } else if (result?.excess_credits) {
        warnings.push(`קטגוריה חרגה מהמקסימום: ${name} (${result.selected_credits}/${result.max_credits} ש"ס)`);
      } else if (result?.missing_credits) {
        warnings.push(`קטגוריה לא הושלמה: ${name} (${result.selected_credits}/${result.min_credits} ש"ס)`);
      } else {
        warnings.push(`קטגוריה לא הושלמה: ${name}`);
      }
    }
  }

  const valid = !review && missingMandatory.length === 0 && missingRequiredCategories.length === 0;
  let explanation: string;
  if (valid) {
    explanation = 'כל דרישות הקטגוריות מסופקות.';
  } else {
    const parts: string[] = [];
    if (missingMandatory.length > 0) parts.push(`${missingMandatory.length} קורסי חובה חסרים`);
    const realMissing = missingRequiredCategories.filter((c) => c !== 'core_total');
    if (realMissing.length > 0) parts.push(`${realMissing.length} קטגוריות לא הושלמו`);
    if (coreSatisfied === false) parts.push(`קורסי ליבה: ${coreSelected}/${coreTotalMin}`);
    explanation = `דרישות לא מסופקות: ${parts.join('; ')}`;
  }

  if (review) {
    warnings.push(DEGREE_AMOUNT_REVIEW_WARNING);
    explanation = DEGREE_AMOUNT_REVIEW_WARNING;
  }

  return {
    valid,
    ...(review ? { degree_amount_review: review } : {}),
    total_required_hours: totalHours,
    planned_hours: round1(plannedHours),
    unknown_hours_courses: unknownHoursCount,
    remaining_hours: round1(Math.max(0, totalHours - plannedHours)),
    core_courses_total_min: coreTotalMin ?? null,
    core_courses_selected: coreTotalMin == null ? null : coreSelected,
    core_courses_satisfied: coreSatisfied,
    ...(groupResults.length ? { group_results: groupResults } : {}),
    category_results: categoryResults,
    missing_mandatory_courses: missingMandatory,
    missing_required_categories: missingRequiredCategories,
    warnings,
    explanation,
  };
}
