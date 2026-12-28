/**
 * Pure deterministic validation of a plan state against the constraint model —
 * the single source of truth for hard legality (duplicates, completed-course
 * reuse, offering legality, prerequisite strict-timing, per-semester overload,
 * pinned courses). Wraps the reused `validatePlanProposal`. Shared by the worker
 * (validate-after-mutation) and the lookahead rollout so both judge legality the
 * same way.
 */

import { validatePlanProposal, type PlanValidationContext, type PlanProposal } from './plan_validation';
import { getLegalSemesters, type CourseLegalityInfo } from './completion_analysis';
import { type ConstraintModel, type PlanState, placedCourseIds } from './planner_types';
import { assessCompleteness, missingMustIncludeCourseIds } from './planner_goals';
import { evaluateDegreeRules, type DegreeRule, type DegreeRuleResult } from '../../shared/planner/degree-rules';
import {
  classifyDegreeRule,
  degreeRulePlannerSeverity,
  type DegreeRuleClassification,
} from '../../shared/planner/degree-rule-schema';
import { classifyVerifiedPrerequisites } from './prerequisite_enforcement';
import { DEGREE_AMOUNT_REVIEW_WARNING, type DegreeAmountReview } from '../../shared/planner/degree_amount_review';

/** One evaluated degree rule, annotated from the declarative schema
 * (shared/planner/degree-rule-schema.ts): the recorded `kind` and how the
 * schema classifies the rule. Consumers decide severity from the schema
 * (`degreeRulePlannerSeverity`) instead of re-deriving kind checks. */
export interface DegreeRulePlannerResult extends DegreeRuleResult {
  readonly kind: string | undefined;
  readonly classification: DegreeRuleClassification | undefined;
}

// Classification depends only on the recorded rule, and validatePlanState is
// the search's hot path, so memoize per rule object (the model's rules are
// fixed during planning).
const classificationCache = new WeakMap<DegreeRule, DegreeRuleClassification>();
function classifyDegreeRuleCached(rule: DegreeRule): DegreeRuleClassification {
  let cached = classificationCache.get(rule);
  if (!cached) classificationCache.set(rule, cached = classifyDegreeRule(rule));
  return cached;
}

export function degreeRuleResults(state: PlanState, model: ConstraintModel): DegreeRulePlannerResult[] {
  const rules = model.degreeRules ?? [];
  return evaluateDegreeRules(rules, {
    placements: Object.entries(state.semesters).flatMap(([semesterId, ids]) => ids.map(courseId => ({ semesterId, courseId }))),
    completedCourseIds: model.completedCourseIds,
    currentCourseIds: model.currentlyPlannedCourseIds,
    exclusionCourseIds: model.degreeRuleExclusionCourseIds,
    selectedDegreeTrackIds: model.selectedDegreeTrackIds,
  }).map(result => {
    // First definition with this id wins, exactly as the severity lookup
    // behaved before the schema annotation existed.
    const definition = rules.find(r => r.rule_id === result.rule_id);
    return {
      ...result,
      kind: definition?.kind,
      classification: definition ? classifyDegreeRuleCached(definition) : undefined,
    };
  });
}
// Type-only — erased at compile time, so this does NOT create a runtime
// circular import back from planner_policy.ts (which imports validatePlanState
// and buildValidationContext from this file for TauPolicyProvider.validate).
import type { PolicyProvider } from './planner_policy';

export function buildValidationContext(
  model: ConstraintModel,
  pinnedHome: Record<string, string> = {},
): PlanValidationContext {
  const courses: PlanValidationContext['courses'] = {};
  for (const [id, p] of model.profiles) {
    const legal = getLegalSemesters(p as CourseLegalityInfo, model.knownSemesterIds);
    courses[id] = {
      hours: p.hours,
      // Availability is a hard rule whenever ANY offering data exists (this year's effective list,
      // the program's list, or the catalog's term letters). Only a course with no offering data at
      // all is left unrestricted.
      effective_allowed_semesters: legal.confident || p.offered_semesters?.length ? legal.semesters : undefined,
      offering_window_semesters: p.offering_window_semesters,
      prerequisites: p.prerequisites,
      missing_prerequisites: [],
      is_mandatory: p.is_mandatory,
      is_annual: p.is_annual,
      spans_semesters: p.spans_semesters,
    };
  }
  return {
    completedCourseIds: model.completedCourseIds,
    currentlyPlannedCourseIds: model.currentlyPlannedCourseIds,
    inProgressHomeSemesters: model.inProgressHomeSemesters,
    courses,
    maxHoursPerSemester: model.maxHoursPerSemester,
    pinnedCourseIds: model.pinnedCourseIds,
    currentSemesterByCourseId: pinnedHome,
    // Same source of truth as assessCompleteness's overload override, so
    // validate() and isGoal/assessCompleteness never disagree.
    overloadAccepted: model.overloadAccepted,
    overloadConfirmedAt: model.overloadConfirmedAt,
    // Phase 1b — same source of truth as assessCompleteness's load-cap
    // thresholds, so validate() and isGoal/assessCompleteness never disagree.
    hardCap: model.hardCap,
    softLoadMax: model.softLoadMax,
    absoluteMaxReasonable: model.absoluteMaxReasonable,
  };
}

export interface StateValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

// validatePlanState is the search's hot path; the enforcement classification
// depends only on the placements (the model is fixed during planning), so
// memoize per model by placement signature, bounded.
const enforcementCache = new WeakMap<ConstraintModel, Map<string, ReturnType<typeof classifyVerifiedPrerequisites>>>();
function classifyVerifiedPrerequisitesCached(state: PlanState, model: ConstraintModel) {
  let bySignature = enforcementCache.get(model);
  if (!bySignature) enforcementCache.set(model, bySignature = new Map());
  const signature = model.knownSemesterIds.map(id => (state.semesters[id] ?? []).join(',')).join('|');
  let cached = bySignature.get(signature);
  if (!cached) {
    if (bySignature.size >= 1024) bySignature.clear();
    cached = classifyVerifiedPrerequisites(state, model);
    bySignature.set(signature, cached);
  }
  return cached;
}

export function validatePlanState(
  state: PlanState,
  model: ConstraintModel,
  pinnedHome: Record<string, string> = {},
  ctx?: PlanValidationContext,
): StateValidation {
  const proposal: PlanProposal = {
    semesters: model.knownSemesterIds
      .filter(id => (state.semesters[id] ?? []).length > 0)
      .map(id => ({ semester_id: id, course_ids: state.semesters[id] })),
    moves: [],
    warnings_he: [],
    rationale_he: '',
    requirements_status: [],
  };
  const res = validatePlanProposal(proposal, ctx ?? buildValidationContext(model, pinnedHome));
  // Verified official prerequisites (AND/OR) block NEW AI proposals only.
  // Manual editing builds models without the flag and is unchanged; a
  // violation inherited from the baseline board / official skeleton, or one
  // no placement in this program could cure, is disclosed as an
  // official-data exception warning instead of blocking (see
  // prerequisite_enforcement.ts for the classification rules).
  if (model.enforceVerifiedPrerequisites) {
    const enforcement = classifyVerifiedPrerequisitesCached(state, model);
    for (const violation of enforcement.blocking) res.errors.push(violation.messageHe);
    for (const violation of enforcement.officialDataExceptions) res.warnings.push(violation.messageHe);
  }
  for (const rule of degreeRuleResults(state, model)) {
    // Severity comes from the declarative schema: degree-wide selection
    // minima describe completeness, not whether a draft may be edited, so
    // their failure warns; timing and exclusion failures are placement
    // errors; anything needing review warns. See degreeRulePlannerSeverity.
    const severity = degreeRulePlannerSeverity(rule.kind, rule.status);
    if (!severity) continue;
    const message = `${rule.rule_id}: ${rule.explanation}`;
    if (severity === 'error') res.errors.push(message);
    else res.warnings.push(message);
  }
  if (model.degreeAmountReview) res.warnings.push(DEGREE_AMOUNT_REVIEW_WARNING);
  return { valid: res.errors.length === 0, errors: res.errors, warnings: res.warnings };
}

/**
 * The full candidate gate every plan must pass before it can be shown as final.
 * Combines hard legality (validatePlanState) with degree-requirement
 * completeness (185-hours / mandatory / categories) and the disallowed-course
 * rule. `valid` requires BOTH legality and completeness — no invalid or
 * incomplete plan is ever valid (so the planner never stops at 183/185).
 */
export interface CandidateReport {
  valid: boolean;
  /** Hard legality: no validator errors (offering, prereqs, overload, duplicates, pinned). */
  legal: boolean;
  /** Degree requirements met: hours target + all mandatory placed + all categories satisfied. */
  complete: boolean;
  errors: string[];
  warnings: string[];
  constraintsChecked: string[];
  degreeHours: number;
  degreeMet: boolean;
  degreeAmountReview?: DegreeAmountReview;
  missingMandatory: string[];
  unsatisfiedCategories: string[];
  /** Subset of unsatisfiedCategories above a stated max_courses/max_credits cap. */
  exceededCategories: string[];
  disallowedPlaced: string[];
  overCapSemesters: string[];
  /**
   * Slice 18A — hard-included (`must_include`) course ids the plan does not
   * satisfy. Non-empty ⇒ `valid` is false, unconditionally: a hard user
   * inclusion is a retention gate, never a score term that a better-looking
   * plan can trade away.
   */
  missingMustInclude: string[];
  /** Hebrew messages for verified-prerequisite violations that BLOCK this AI proposal. */
  prerequisiteBlockingHe: string[];
  /** Hebrew messages for official-data prerequisite exceptions (disclosed, never blocking). */
  prerequisiteOfficialDataExceptionsHe: string[];
}

/**
 * Stable prefix of the disallowed-placed error message, shared by every
 * producer (below, and generate-plan.ts's disallowedGate) and consumer
 * (academic_decision_runtime.ts's buildAcademicDecision, which needs to tell
 * this cause apart from an overload block to explain/suggest the right fix)
 * so detection never drifts from the message text that's actually emitted.
 */
export const DISALLOWED_PLACED_ERROR_PREFIX = 'קורס לא-זמין שובץ בתוכנית:';

/**
 * Stable prefix/sentinel for the other two blockingErrors producers in
 * generate-plan.ts (annualCompletenessGate, and the PLANNER_STEP_LIMIT
 * cutoff) — same sharing reason as DISALLOWED_PLACED_ERROR_PREFIX above:
 * academic_decision_runtime.ts's buildAcademicDecision needs to tell these
 * causes apart from a genuine overload block so it can name the actual cause
 * instead of defaulting to overload guidance (a real bug found via the Agent
 * Diagnosis Loop — see academic_decision_runtime.ts for the fix).
 */
export const ANNUAL_INCOMPLETE_ERROR_PREFIX = 'קורס שנתי (';
export const STEP_LIMIT_ERROR = 'PLANNER_STEP_LIMIT';

/**
 * Stable prefix for generate-plan.ts's legalityGate, covering every
 * validatePlanState legality-violation category that has no dedicated gate
 * of its own (prerequisite strict-timing, duplicate placement, completed/
 * currently-taking course reuse, pinned-course "don't move," illegal
 * offering-semester placement) — same sharing reason as
 * DISALLOWED_PLACED_ERROR_PREFIX/ANNUAL_INCOMPLETE_ERROR_PREFIX above:
 * academic_decision_runtime.ts's buildAcademicDecision needs to tell this
 * cause apart from a genuine overload block so it can name the actual cause
 * instead of defaulting to overload guidance (the exact bug class PR #44
 * fixed for two other causes — see that file's own doc comment on
 * hasOverloadError anticipating a "fifth" cause needing this same treatment).
 */
export const LEGALITY_VIOLATION_ERROR_PREFIX = 'הפרת חוקיות בתוכנית:';

/**
 * Stable prefix for generate-plan.ts's missingMandatoryGate — a mandatory
 * course the search could not (or, on a pre-existing client-supplied state,
 * did not) end up placing. Unlike disallowedGate/annualCompletenessGate/
 * legalityGate above, this can genuinely originate from the search itself
 * (e.g. a permanent prerequisite-ordering deadlock, or a beam-search budget
 * that converges on an incomplete state a different strategy would have
 * avoided — see missingMandatoryGate's own doc comment for the Agent
 * Diagnosis Loop finding that motivated this), not only an inherited
 * violation — but the disclosure requirement is the same: "no successful
 * plan may violate mandatory requirements" (this routine's own product
 * policy), so it must surface as a blocking error, never a silent warning.
 * Same sharing reason as the other *_ERROR_PREFIX constants above:
 * academic_decision_runtime.ts's buildAcademicDecision needs to tell this
 * cause apart from a genuine overload block so it can name the actual cause
 * instead of defaulting to overload guidance.
 */
export const MISSING_MANDATORY_ERROR_PREFIX = 'קורס חובה לא שובץ בתוכנית:';

/**
 * Stable prefix for generate-plan.ts's degreeHoursGate — a genuinely
 * unrecoverable degree-hours shortfall: every mandatory course and category
 * requirement is satisfied, the plan is otherwise legal, yet total credited
 * hours still fall short of model.degreeRequiredHours and no further legal
 * action (ADD, REPLACE, or MOVE-then-ADD — see canRecoverViaUnwantedElective/
 * canRecoverMoreHours in generate-plan.ts) can close the gap, because the
 * visible planning window's catalog is genuinely exhausted.
 *
 * Agent Diagnosis Loop finding (2026-07-22): toProposal already computed this
 * exact condition (see its own "מיצית את כל הקורסים הזמינים" warnings_he
 * message) but only ever pushed it as a soft warning, never a blockingErrors
 * entry — so a plan could report blocked:false and (on the
 * use_academic_decision_agent path) academicDecision.validation.valid:true
 * while academicDecision.explanation.whyThisPlan admitted, in the same
 * response, that the plan does not complete degree hours. Same
 * "computed-but-discarded validation signal" bug class as
 * disallowedGate/annualCompletenessGate/legalityGate/missingMandatoryGate
 * above — this routine's own product policy is explicit that "no incomplete
 * plan may be presented as complete," and a structural, unrecoverable hours
 * shortfall is exactly that. Same sharing reason as the other
 * *_ERROR_PREFIX constants above: academic_decision_runtime.ts's
 * buildAcademicDecision needs to tell this cause apart from a genuine
 * overload block (its hasOverloadError catch-all) so it can name the actual
 * cause and suggest a fix a rebuild can't provide (the catalog itself is the
 * constraint, not the search), instead of defaulting to overload guidance.
 */
export const DEGREE_HOURS_SHORTFALL_ERROR_PREFIX = 'פער שעות תואר שאינו ניתן להשלמה מתוך הקטלוג הזמין:';

/**
 * Slice 18A — stable prefix for a HARD user inclusion (`must_include`) the plan
 * does not satisfy. Same sharing reason as the other *_ERROR_PREFIX constants
 * above: academic_decision_runtime.ts's buildAcademicDecision must be able to
 * name this exact cause rather than falling through to generic overload
 * guidance. Product policy is explicit that a missing hard-wanted course can
 * never be silently accepted, so this is a blocking error, never a warning.
 */
export const MUST_INCLUDE_ERROR_PREFIX = 'קורס שביקשת במפורש לא שובץ בתוכנית:';

/**
 * Which of the given placed course ids are hard-excluded by the model (either
 * an explicit disallowed/strongly-avoided id, or a catalog-level exclusion).
 * Shared by validateCandidate below and by generate-plan.ts's post-planning
 * hard-avoid gate, so both agree on exactly what counts as "disallowed".
 */
export function disallowedPlacedCourseIds(placedIds: Iterable<string>, model: ConstraintModel): string[] {
  return [...placedIds].filter(
    id => model.disallowedCourseIds.has(id) || model.profiles.get(id)?.excluded === true,
  );
}

export function validateCandidate(
  state: PlanState,
  model: ConstraintModel,
  pinnedHome: Record<string, string> = {},
  /**
   * Only the assessCompleteness method is needed here, so the parameter is
   * duck-typed against that one capability rather than the full PolicyProvider —
   * a real PolicyProvider instance (e.g. TauPolicyProvider) satisfies this too.
   * Defaults to the standalone assessCompleteness function directly, matching
   * TauPolicyProvider's own delegation — not a `new TauPolicyProvider()` default,
   * which would require a value import from planner_policy.ts and reintroduce
   * the cycle the type-only import above avoids.
   */
  policy: Pick<PolicyProvider, 'assessCompleteness'> = { assessCompleteness },
): CandidateReport {
  const legality = validatePlanState(state, model, pinnedHome);
  const placed = new Set(placedCourseIds(state));

  const { degreeHours, degreeMet, missingMandatory, unsatisfiedCategories, exceededCategories, overCapSemesters } =
    policy.assessCompleteness(state, model);

  const disallowedPlaced = disallowedPlacedCourseIds(placed, model);

  const errors = [...legality.errors];
  const unresolvedDegreeRules = degreeRuleResults(state, model).filter(rule => rule.status !== 'pass');
  errors.push(...unresolvedDegreeRules.map(rule => `${rule.rule_id}: ${rule.explanation}`));
  if (model.degreeAmountReview) errors.push(DEGREE_AMOUNT_REVIEW_WARNING);
  else if (!degreeMet) {
    errors.push(`התוכנית אינה משלימה את שעות התואר: ${degreeHours}/${model.degreeRequiredHours} ש"ש.`);
  }
  for (const id of missingMandatory) errors.push(`קורס חובה חסר: ${model.profiles.get(id)?.name_he ?? id}.`);
  for (const cid of unsatisfiedCategories) {
    const cat = model.categories.find(c => c.id === cid);
    errors.push(exceededCategories.includes(cid)
      ? `קטגוריה חרגה מהמקסימום המותר: ${cat?.name ?? cid}.`
      : `דרישת קטגוריה לא מולאה: ${cat?.name ?? cid}.`);
  }
  for (const id of disallowedPlaced) errors.push(`${DISALLOWED_PLACED_ERROR_PREFIX} ${model.profiles.get(id)?.name_he ?? id}.`);

  // Slice 18A — the HARD-inclusion retention gate. Computed from the model
  // directly (not via the injected policy) so it holds for every caller,
  // including a custom PolicyProvider: a proposal missing a must_include course
  // is invalid regardless of how well it scores.
  const missingMustInclude = missingMustIncludeCourseIds(state, model);
  for (const id of missingMustInclude) {
    errors.push(`${MUST_INCLUDE_ERROR_PREFIX} ${model.profiles.get(id)?.name_he ?? id}.`);
  }

  const legal = legality.valid;
  const complete = !model.degreeAmountReview && degreeMet && missingMandatory.length === 0 && unsatisfiedCategories.length === 0 && unresolvedDegreeRules.length === 0;
  const valid = legal && complete && disallowedPlaced.length === 0 && missingMustInclude.length === 0;
  const enforcement = model.enforceVerifiedPrerequisites
    ? classifyVerifiedPrerequisitesCached(state, model)
    : { blocking: [], officialDataExceptions: [] };

  return {
    valid, legal, complete,
    errors, warnings: legality.warnings,
    constraintsChecked: ['degree_hours', 'mandatory', 'category', 'prerequisites', 'verified_prerequisites', 'semester_load', 'offering', 'disallowed', 'must_include', 'duplicates'],
    degreeHours, degreeMet: !model.degreeAmountReview && degreeMet,
    ...(model.degreeAmountReview ? { degreeAmountReview: model.degreeAmountReview } : {}),
    missingMandatory, unsatisfiedCategories, exceededCategories, disallowedPlaced, overCapSemesters, missingMustInclude,
    prerequisiteBlockingHe: enforcement.blocking.map(v => v.messageHe),
    prerequisiteOfficialDataExceptionsHe: enforcement.officialDataExceptions.map(v => v.messageHe),
  };
}
