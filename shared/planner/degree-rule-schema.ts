/** Declarative schema for DegreeSpec.course_rules — the typed contract every
 * program's rules are written against, shared by browser and server.
 *
 * This module is the first layer of the generalized rules engine (roadmap
 * stage 2). It changes no runtime behavior: `evaluateDegreeRules` in
 * degree-rules.ts remains the only evaluator, and this schema mirrors its
 * decisions exactly so a rule can be classified before it is evaluated:
 *
 * - `evaluated` — supported kind, sound shape, no unmodeled params. The
 *   evaluator can return pass or fail.
 * - `evaluated_with_unmodeled_params` — supported kind and sound core shape,
 *   but extra params state conditions the evaluator does not model (e.g. a
 *   minimum average). It can fail on the modeled part, never pass.
 *   A `distinct_categories` alternative route recorded as data
 *   (`same_track_requires_third_lab`, the EE labs rule) is evaluated like
 *   the ordinary route — both reduce to minimum count plus distinct-
 *   category matching — while theory-credit accounting for an extra
 *   course is named in the explanation, never certified by a pass.
 * - `malformed` — a supported kind whose shape the evaluator cannot
 *   interpret (e.g. a self-referential exclusion, a timing rule with no
 *   timing). Always needs_review.
 * - `unsupported_kind` — a recorded rule kind with no pass/fail evaluator
 *   yet. Always needs_review. All four such kinds are deliberately here,
 *   not in EVALUATED_DEGREE_RULE_KINDS, because the context cannot evidence
 *   them: `language_requirement` (no language-of-instruction data),
 *   `prerequisite_substitute` (no prerequisite graph, substitute
 *   recognition, or category-quota accounting),
 *   `general_requirement_exemption` (no program/cluster membership or
 *   granted-exemption model) and `prerequisite_policy` (no prerequisite
 *   graph, attendance/exam-eligibility, student-status or conditional-
 *   approval model). The evaluator still gives each a structured
 *   needs_review explanation (what the rule states, what evidence is
 *   missing) instead of the generic unsupported message, and a malformed
 *   shape of any of them classifies as `malformed` below.
 *
 * The kind list mirrors `RuleKind` in app/degrees/spec.py; the two must stay
 * in sync until one generates the other. See docs/generalized-rules-engine.md
 * for the full mapping and the remaining steps.
 */
import type { DegreeRule, DegreeRuleStatus } from './degree-rules';
import { parseSelectedTrackAllocation, SELECTED_TRACK_ALLOCATION_PARAMS } from './selected-track-allocation';

/** Every rule kind a DegreeSpec may record (mirrors app/degrees/spec.py). */
export const DEGREE_RULE_KINDS = [
  'equivalent_to',
  'prerequisite_substitute',
  'year_restriction',
  'cohort_restriction',
  'offering_window',
  'annual',
  'same_semester',
  'general_requirement_exemption',
  'distinct_categories',
  'selected_track_allocation',
  'mutually_exclusive',
  'language_requirement',
  'load_limit',
  'study_duration',
  'prerequisite_policy',
] as const;

export type DegreeRuleKind = (typeof DEGREE_RULE_KINDS)[number];

/** Kinds `evaluateDegreeRules` interprets today; every other kind is
 * needs_review until its data model exists. Adding a kind here requires
 * implementing it in the evaluator in the same change. */
export const EVALUATED_DEGREE_RULE_KINDS = [
  'mutually_exclusive',
  'equivalent_to',
  'distinct_categories',
  'selected_track_allocation',
  'year_restriction',
  'offering_window',
  'annual',
  'same_semester',
  'study_duration',
  'load_limit',
  'cohort_restriction',
] as const;

export type EvaluatedDegreeRuleKind = (typeof EVALUATED_DEGREE_RULE_KINDS)[number];

/** Kinds carried onto a Years 1–2 window board. Degree-wide minima
 * (distinct_categories), annual spans, duration and load bounds stay on the
 * main board so an early window never implies completion by year 2.
 * cohort_restriction rides only when its course is placeable in the window
 * and its explicit semester/year window (if any) intersects it, so an
 * early eligibility rule (EE 0512-4013, year 1B/2A) is judged where the
 * course can be placed while a semester-5 cohort rule stays on the main
 * board. Mirrors the filter in scripts/build_early_years_board.py. */
export const EARLY_WINDOW_DEGREE_RULE_KINDS = [
  'mutually_exclusive',
  'year_restriction',
  'offering_window',
  'cohort_restriction',
  'same_semester',
] as const;

/** Evaluated kinds whose failure describes degree completeness (a selection
 * minimum not yet met), not an illegal placement. A draft plan may stay
 * editable while one of these fails; it just cannot be certified complete.
 * Every other evaluated kind (exclusion, timing) is a placement rule: its
 * failure is a hard error in planner validation. This is the single source
 * for that split — consumers read it instead of re-deriving kind checks. */
export const COMPLETENESS_DEGREE_RULE_KINDS = [
  'distinct_categories',
  'selected_track_allocation',
] as const;

export type CompletenessDegreeRuleKind = (typeof COMPLETENESS_DEGREE_RULE_KINDS)[number];

export function isCompletenessDegreeRuleKind(
  value: unknown,
): value is CompletenessDegreeRuleKind {
  return typeof value === 'string' &&
    (COMPLETENESS_DEGREE_RULE_KINDS as readonly string[]).includes(value);
}

/** How planner validation surfaces one evaluated rule: a placement-rule
 * failure is an `error`, a completeness failure or any `needs_review`
 * (unsupported, malformed, unresolved, unmodeled conditions) is a
 * `warning`, and a pass surfaces as neither (`null`). An unknown or missing
 * kind keeps the historical behavior: a failure is an error. */
export type DegreeRulePlannerSeverity = 'error' | 'warning' | null;

export function degreeRulePlannerSeverity(
  kind: string | undefined,
  status: DegreeRuleStatus,
): DegreeRulePlannerSeverity {
  if (status === 'pass') return null;
  if (status === 'fail' && !isCompletenessDegreeRuleKind(kind)) return 'error';
  return 'warning';
}

/** Params the evaluator interprets per evaluated kind. Any other param on a
 * rule of that kind is an unmodeled condition: it blocks pass, never fail. */
export const SUPPORTED_RULE_PARAMS: Readonly<Record<EvaluatedDegreeRuleKind, readonly string[]>> = {
  mutually_exclusive: [],
  // Equivalent courses (same course, different numbers): selecting two
  // together fails; no params are modeled.
  equivalent_to: [],
  selected_track_allocation: SELECTED_TRACK_ALLOCATION_PARAMS,
  distinct_categories: [
    'min_courses',
    'min_distinct_categories',
    'category_members',
    'same_track_requires_third_lab',
    'third_lab_counts_toward_theory_credits',
  ],
  // Timing window (years/from_semester) is checked against placements and
  // can fail; personal eligibility recorded on the rule (min_average,
  // admission_interview) has no evidence in the context, so a selected
  // course inside the window stays needs_review naming it, while an
  // unselected course passes — the cohort_restriction pattern.
  year_restriction: ['years', 'from_semester', 'min_average', 'admission_interview'],
  offering_window: ['semesters', 'max_courses'],
  // Annual span: the consecutive study semesters the course occupies.
  annual: ['semesters'],
  // Courses are taken together in one permitted study-semester. Cohort assignment is not modeled.
  same_semester: ['semesters'],
  // Hard cap (max_semesters, fails) vs nominal duration (semesters/years,
  // exceeding it is advisory — an approved extension may cover it).
  // Extension/approval params stay unmodeled and block pass.
  study_duration: ['max_semesters', 'semesters', 'years'],
  // Course-count caps over the listed courses (degree or per semester).
  // A minimum load fraction is recognized but uncheckable without a
  // full-load baseline and approval state, so it never passes.
  // Registration-overlap bounds (max_timetable_overlap_hours_without_approval,
  // exam_overlap_requires_approval) are validated as a sound shape below but
  // deliberately stay unmodeled params: the context carries no lesson/exam
  // times, so such a rule classifies evaluated_with_unmodeled_params and
  // stays needs_review, never a fabricated pass.
  load_limit: ['max_courses', 'scope', 'max_per_semester', 'min_load_fraction_without_approval'],
  // Recognized eligibility conditions. The time window (semesters/years)
  // is checked against placements and can fail; the personal conditions
  // (cohort/program membership, min_average, completed_recommended_plan,
  // registration) have no evidence in the context, so a selected course
  // stays needs_review naming them, while an unselected course passes.
  cohort_restriction: [
    'cohort', 'semesters', 'years', 'min_average',
    'completed_recommended_plan', 'program', 'registration',
  ],
};

/** Kinds with an explanatory evaluator branch only: they explain their
 * recorded params in needs_review but can never pass or fail, so they stay
 * out of EVALUATED_DEGREE_RULE_KINDS and classify `unsupported_kind` when
 * well-formed (see the header). Every recorded kind is now either evaluated
 * or explanatory; the evaluator's generic unsupported message remains only
 * for unknown kinds. */
export const EXPLANATORY_DEGREE_RULE_KINDS = [
  'language_requirement',
  'prerequisite_substitute',
  'general_requirement_exemption',
  'prerequisite_policy',
] as const;

export type ExplanatoryDegreeRuleKind = (typeof EXPLANATORY_DEGREE_RULE_KINDS)[number];

export function isExplanatoryDegreeRuleKind(
  value: unknown,
): value is ExplanatoryDegreeRuleKind {
  return typeof value === 'string' &&
    (EXPLANATORY_DEGREE_RULE_KINDS as readonly string[]).includes(value);
}

/** Params recognized on an explanatory kind's rule. Not part of
 * SUPPORTED_RULE_PARAMS: these kinds are not evaluated (see the header),
 * the lists only let the schema validate each shape and name unmodeled
 * extras, mirroring the evaluator's explanatory branches. */
export const EXPLANATORY_RULE_PARAMS: Readonly<
  Record<ExplanatoryDegreeRuleKind, readonly string[]>> = {
  language_requirement: ['language', 'min_courses', 'applies_to'],
  // Course form (course + accepted_prerequisite) or one-way category form
  // (from_category → to_category), never both in one rule.
  prerequisite_substitute: [
    'course', 'accepted_prerequisite', 'from_category', 'to_category',
    'one_way', 'reverse_allowed', 'also_completes_total_from',
  ],
  general_requirement_exemption: ['program', 'requirement'],
  // Before-or-concurrent form and/or conditional-study form.
  prerequisite_policy: [
    'prerequisite_may_be_concurrent', 'satisfied_by', 'applies_to', 'rule',
  ],
};

/** Params recognized on a `language_requirement` rule (see
 * EXPLANATORY_RULE_PARAMS). */
export const LANGUAGE_REQUIREMENT_PARAMS = EXPLANATORY_RULE_PARAMS.language_requirement;

export type DegreeRuleClassification =
  | 'evaluated'
  | 'evaluated_with_unmodeled_params'
  | 'malformed'
  | 'unsupported_kind';

export interface DegreeRuleValidation {
  /** Structurally sound as a recorded rule. An unsupported kind can be
   * valid (recorded correctly, not yet evaluated); malformed is not. */
  readonly valid: boolean;
  readonly classification: DegreeRuleClassification;
  /** Params present on the rule that the evaluator does not interpret. */
  readonly unmodeledParams: readonly string[];
  readonly issues: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCourseId = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const isNonnegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isIntegerList = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length > 0 && value.every(isPositiveInteger);
const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every(isCourseId) &&
  new Set(value).size === value.length;

export function isDegreeRuleKind(value: unknown): value is DegreeRuleKind {
  return typeof value === 'string' && (DEGREE_RULE_KINDS as readonly string[]).includes(value);
}

export function isEvaluatedDegreeRuleKind(value: unknown): value is EvaluatedDegreeRuleKind {
  return typeof value === 'string' &&
    (EVALUATED_DEGREE_RULE_KINDS as readonly string[]).includes(value);
}

/** Validate one recorded rule and classify how the evaluator will treat it.
 * Shape checks mirror the evaluator's malformed branches one-for-one; the
 * agreement is pinned by tests against the real EE and ME specs. */
export function validateDegreeRule(rule: unknown): DegreeRuleValidation {
  const issues: string[] = [];
  const done = (
    classification: DegreeRuleClassification,
    unmodeledParams: readonly string[] = [],
  ): DegreeRuleValidation => {
    // Honest enforcement: `evaluator` may only be claimed for a rule the
    // evaluator fully interprets. A rule with unmodeled conditions (can
    // fail on part, never pass), a malformed shape, or an unsupported kind
    // claiming evaluator enforcement is over-enforcement on paper.
    if (isRecord(rule) && rule.enforced_by === 'evaluator' &&
        classification !== 'evaluated') {
      issues.push(
        `enforced_by 'evaluator' requires an evaluated rule, got ${classification}`);
    }
    return {
      valid: classification !== 'malformed' && issues.length === 0,
      classification,
      unmodeledParams,
      issues,
    };
  };

  if (!isRecord(rule)) {
    issues.push('rule is not an object');
    return done('malformed');
  }
  if (!isCourseId(rule.rule_id)) issues.push('rule_id must be a non-empty string');
  if (!Array.isArray(rule.course_ids) || !rule.course_ids.every(id => typeof id === 'string')) {
    issues.push('course_ids must be an array of strings');
  }
  if (rule.params !== undefined && !isRecord(rule.params)) {
    issues.push('params must be an object when present');
  }
  if (rule.enforced_by !== undefined && rule.enforced_by !== 'board' &&
      rule.enforced_by !== 'evaluator' && rule.enforced_by !== 'none') {
    issues.push("enforced_by must be 'board', 'evaluator' or 'none' when present");
  }
  if (rule.source_ids !== undefined &&
      (!Array.isArray(rule.source_ids) || !rule.source_ids.every(id => typeof id === 'string'))) {
    issues.push('source_ids must be an array of strings when present');
  }
  if (rule.note !== undefined && !isCourseId(rule.note)) {
    issues.push('note must be a non-empty string when present');
  }
  if (!isDegreeRuleKind(rule.kind)) {
    issues.push(`unknown rule kind: ${String(rule.kind)}`);
    return done('unsupported_kind');
  }
  if (issues.length > 0) return done('malformed');
  if (isExplanatoryDegreeRuleKind(rule.kind)) {
    // Shape is validated (mirroring the evaluator's explanatory branches)
    // but the kind stays unsupported: it can never pass or fail without
    // its missing data model (see the header).
    const kind = rule.kind;
    const params = isRecord(rule.params) ? rule.params : {};
    const courseIds = rule.course_ids as string[];
    const ids = new Set(courseIds);
    const unmodeled = Object.keys(params)
      .filter(key => !EXPLANATORY_RULE_PARAMS[kind].includes(key));
    const malformedExplanatory = (issue: string): DegreeRuleValidation => {
      issues.push(issue);
      return done('malformed', unmodeled);
    };
    const distinctIds = ids.size === courseIds.length && courseIds.every(isCourseId);
    switch (kind) {
      case 'language_requirement': {
        if (!distinctIds || !isCourseId(params.language) ||
            !isPositiveInteger(params.min_courses) ||
            (params.applies_to !== undefined && !isCourseId(params.applies_to))) {
          return malformedExplanatory(
            'language_requirement needs a language and a positive min_courses');
        }
        break;
      }
      case 'prerequisite_substitute': {
        const { course, accepted_prerequisite: accepted,
          from_category: fromCategory, to_category: toCategory,
          one_way: oneWay, reverse_allowed: reverseAllowed,
          also_completes_total_from: completesTotalFrom } = params;
        const courseForm = course !== undefined || accepted !== undefined;
        const categoryForm = fromCategory !== undefined || toCategory !== undefined ||
          oneWay !== undefined || reverseAllowed !== undefined ||
          completesTotalFrom !== undefined;
        if (!distinctIds || !ids.size || courseForm === categoryForm ||
            (courseForm && (!isCourseId(course) || !isCourseId(accepted) ||
              course === accepted || !ids.has(course) || !ids.has(accepted))) ||
            (categoryForm && (!isCourseId(fromCategory) || !isCourseId(toCategory) ||
              fromCategory === toCategory ||
              (oneWay !== undefined && typeof oneWay !== 'boolean') ||
              (reverseAllowed !== undefined && typeof reverseAllowed !== 'boolean') ||
              (completesTotalFrom !== undefined && !isStringList(completesTotalFrom))))) {
          return malformedExplanatory(
            'prerequisite_substitute needs distinct course_ids and either course + accepted_prerequisite from the list, or a valid from_category/to_category substitution');
        }
        break;
      }
      case 'general_requirement_exemption': {
        if (!distinctIds || !isCourseId(params.program) ||
            !isCourseId(params.requirement)) {
          return malformedExplanatory(
            'general_requirement_exemption needs a program and a requirement');
        }
        break;
      }
      case 'prerequisite_policy': {
        const { prerequisite_may_be_concurrent: mayBeConcurrent,
          satisfied_by: satisfiedBy, applies_to: appliesTo,
          rule: policyRule } = params;
        if (!distinctIds ||
            !EXPLANATORY_RULE_PARAMS.prerequisite_policy
              .some(key => params[key] !== undefined) ||
            (mayBeConcurrent !== undefined && typeof mayBeConcurrent !== 'boolean') ||
            (satisfiedBy !== undefined && !isCourseId(satisfiedBy)) ||
            (appliesTo !== undefined && !isStringList(appliesTo)) ||
            (policyRule !== undefined && !isCourseId(policyRule))) {
          return malformedExplanatory(
            'prerequisite_policy needs a valid concurrency, satisfied_by, or applies_to/rule policy');
        }
        break;
      }
    }
    return done('unsupported_kind', unmodeled);
  }
  if (!isEvaluatedDegreeRuleKind(rule.kind)) return done('unsupported_kind');

  const kind = rule.kind;
  const courseIds = rule.course_ids as string[];
  const ids = new Set(courseIds);
  const params = isRecord(rule.params) ? rule.params : {};
  const unmodeledParams = Object.keys(params)
    .filter(key => !SUPPORTED_RULE_PARAMS[kind].includes(key));
  const classified = (): DegreeRuleValidation =>
    done(unmodeledParams.length ? 'evaluated_with_unmodeled_params' : 'evaluated', unmodeledParams);
  const malformed = (issue: string): DegreeRuleValidation => {
    issues.push(issue);
    return done('malformed', unmodeledParams);
  };

  switch (kind) {
    case 'mutually_exclusive':
    case 'equivalent_to': {
      if (ids.size < 2 || ids.size !== courseIds.length || ![...ids].every(isCourseId)) {
        return malformed(`${kind} needs at least two distinct course_ids`);
      }
      return classified();
    }
    case 'selected_track_allocation': {
      if (!parseSelectedTrackAllocation(courseIds, params)) return malformed('selected_track_allocation needs a canonical elective pool, valid track/core membership, counts and official semester hours');
      return classified();
    }
    case 'distinct_categories': {
      // Mirror of the evaluator: the same-category alternative route is
      // ordinary minimum-plus-matching data; only a non-boolean flag (or
      // theory-credit flag) is malformed.
      const members = params.category_members;
      if (!ids.size || ![...ids].every(isCourseId) ||
          !isNonnegativeInteger(params.min_courses) ||
          !isNonnegativeInteger(params.min_distinct_categories) ||
          !isRecord(members) ||
          (params.same_track_requires_third_lab !== undefined &&
            typeof params.same_track_requires_third_lab !== 'boolean') ||
          (params.third_lab_counts_toward_theory_credits !== undefined &&
            typeof params.third_lab_counts_toward_theory_credits !== 'boolean')) {
        return malformed('distinct_categories needs min_courses, min_distinct_categories, category_members and boolean alternative-route flags');
      }
      const categories: string[][] = [];
      for (const [category, courses] of Object.entries(members)) {
        if (!category.trim() || !Array.isArray(courses) ||
            !courses.every(id => isCourseId(id) && ids.has(id))) {
          return malformed('category_members must map categories to course_ids of the rule');
        }
        categories.push(courses as string[]);
      }
      if (!categories.length || [...ids].some(id => !categories.some(c => c.includes(id)))) {
        return malformed('category_members must cover every course_id of the rule');
      }
      return classified();
    }
    case 'year_restriction': {
      if (!ids.size || ![...ids].every(isCourseId)) {
        return malformed('year_restriction needs a non-empty course_ids list');
      }
      const { years, from_semester: from, min_average: minAverage,
        admission_interview: admissionInterview } = params;
      if ((years === undefined && from === undefined) ||
          (years !== undefined && !isIntegerList(years)) ||
          (from !== undefined && !isPositiveInteger(from)) ||
          (minAverage !== undefined &&
           !(typeof minAverage === 'number' && Number.isFinite(minAverage) && minAverage > 0)) ||
          (admissionInterview !== undefined && admissionInterview !== true)) {
        return malformed('year_restriction needs valid years and/or from_semester, and valid min_average/admission_interview when present');
      }
      return classified();
    }
    case 'offering_window': {
      if (!ids.size || ![...ids].every(isCourseId)) {
        return malformed('offering_window needs a non-empty course_ids list');
      }
      if (!isIntegerList(params.semesters)) {
        return malformed('offering_window needs a non-empty semesters list of positive integers');
      }
      if (params.max_courses !== undefined && !isNonnegativeInteger(params.max_courses)) {
        return malformed('offering_window max_courses must be a nonnegative integer');
      }
      return classified();
    }
    case 'same_semester': {
      if (ids.size < 2 || ids.size !== courseIds.length || ![...ids].every(isCourseId) ||
          !isIntegerList(params.semesters) || new Set(params.semesters).size !== params.semesters.length) {
        return malformed('same_semester needs distinct paired course_ids and a non-empty unique semesters list');
      }
      return classified();
    }
    case 'annual': {
      // Mirror of the evaluator: distinct courses, a consecutive span of at
      // least two study semesters.
      const span = params.semesters;
      const sorted = isIntegerList(span) ? [...span].sort((a, b) => a - b) : [];
      if (!ids.size || ids.size !== courseIds.length || ![...ids].every(isCourseId) ||
          sorted.length < 2 || new Set(sorted).size !== sorted.length ||
          sorted.some((semester, index) => index > 0 && semester !== sorted[index - 1] + 1)) {
        return malformed('annual needs distinct course_ids and a consecutive semesters span of at least two');
      }
      return classified();
    }
    case 'study_duration': {
      const { max_semesters: max, semesters: nominal, years, extension_years: extension } = params;
      if (ids.size !== courseIds.length || ![...ids].every(isCourseId) ||
          (max === undefined && nominal === undefined && years === undefined && extension === undefined) ||
          (max !== undefined && !isPositiveInteger(max)) ||
          (nominal !== undefined && !isPositiveInteger(nominal)) ||
          (years !== undefined && !isPositiveInteger(years)) ||
          (extension !== undefined &&
           !(typeof extension === 'number' && Number.isFinite(extension) && extension > 0)) ||
          (nominal !== undefined && years !== undefined && nominal !== 2 * (years as number))) {
        return malformed('study_duration needs a valid max_semesters, semesters/years, or extension_years');
      }
      return classified();
    }
    case 'load_limit': {
      const {
        max_courses: maxCourses, scope, max_per_semester: maxPerSemester,
        min_load_fraction_without_approval: minFraction,
        max_timetable_overlap_hours_without_approval: maxOverlap,
        exam_overlap_requires_approval: examOverlap,
      } = params;
      if (ids.size !== courseIds.length || ![...ids].every(isCourseId) ||
          (maxCourses === undefined && maxPerSemester === undefined && minFraction === undefined &&
           maxOverlap === undefined && examOverlap === undefined) ||
          (maxOverlap !== undefined &&
           !(typeof maxOverlap === 'number' && Number.isFinite(maxOverlap) && maxOverlap >= 0)) ||
          (examOverlap !== undefined && examOverlap !== true) ||
          (maxCourses !== undefined && !isNonnegativeInteger(maxCourses)) ||
          (maxPerSemester !== undefined && !isNonnegativeInteger(maxPerSemester)) ||
          (minFraction !== undefined &&
           !(typeof minFraction === 'number' && Number.isFinite(minFraction) &&
             minFraction > 0 && minFraction <= 1)) ||
          (scope !== undefined && scope !== 'degree' && scope !== 'semester') ||
          (maxCourses !== undefined && scope === undefined) ||
          (scope !== undefined && maxCourses === undefined) ||
          // A count cap over no listed courses is interpretable only when an
          // unmodeled param names the set it counts (e.g. course_level);
          // otherwise the counted set is undefined, not "every course".
          (!ids.size && (maxCourses !== undefined || maxPerSemester !== undefined) &&
           params.course_level === undefined)) {
        return malformed('load_limit needs a valid bound (max_courses+scope, max_per_semester, min_load_fraction_without_approval, or a registration-overlap bound) over an identified course set');
      }
      return classified();
    }
    case 'cohort_restriction': {
      // Mirror of the evaluator: distinct courses, at least one recognized
      // condition, each present condition well-typed.
      const { cohort, semesters, years, min_average: minAverage,
        completed_recommended_plan: completedPlan, program, registration } = params;
      if (!ids.size || ids.size !== courseIds.length || ![...ids].every(isCourseId) ||
          !SUPPORTED_RULE_PARAMS.cohort_restriction.some(key => params[key] !== undefined) ||
          (cohort !== undefined && !isCourseId(cohort)) ||
          (semesters !== undefined && !isIntegerList(semesters)) ||
          (years !== undefined && !isIntegerList(years)) ||
          (minAverage !== undefined &&
           !(typeof minAverage === 'number' && Number.isFinite(minAverage) && minAverage > 0)) ||
          (completedPlan !== undefined && completedPlan !== true) ||
          (program !== undefined && !isCourseId(program)) ||
          (registration !== undefined && !isCourseId(registration))) {
        return malformed('cohort_restriction needs distinct course_ids and at least one valid eligibility condition');
      }
      return classified();
    }
  }
}

export function classifyDegreeRule(rule: DegreeRule): DegreeRuleClassification {
  return validateDegreeRule(rule).classification;
}

/** Count rules by classification — the one-line health summary of a spec. */
export function summarizeDegreeRules(
  rules: readonly DegreeRule[],
): Record<DegreeRuleClassification, number> {
  const summary: Record<DegreeRuleClassification, number> = {
    evaluated: 0,
    evaluated_with_unmodeled_params: 0,
    malformed: 0,
    unsupported_kind: 0,
  };
  for (const rule of rules) summary[classifyDegreeRule(rule)] += 1;
  return summary;
}
