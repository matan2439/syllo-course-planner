/**
 * Shared types for the Planner Worker: the deterministic constraint model and
 * the mutable plan state the Observe→Reason→Act→Validate loop operates on.
 * Kept in their own module so planner_goals / planner_lookahead / planner_worker
 * can share them without a circular import.
 */

import type { CourseProfile } from './course_profile';
import type { AcademicProgress } from './academic_progress';
import type { CourseEvidenceFit } from './course_evidence_scoring';
import type { DegreeRule } from '../../shared/planner/degree-rules';
import type { CategorySubstitution } from './category_substitution';

/**
 * Temporary fail-closed placement hold for TAU CS 2026/27. Official TCID
 * 7583 lists 0368-3569 as one annual research workshop (A workshop, B lab),
 * not independently selectable half-year courses. Until the planner models
 * the annual pair and distinct loads, do not make new placements. This is
 * not an inference of enrollment eligibility or a generic annual rule.
 */
const ANNUAL_REVIEW_PROGRAM = 'computer_science';
const ANNUAL_REVIEW_YEAR = '2027';
const ANNUAL_REVIEW_COURSE = '0368-3569';

export function requiresAnnualPlacementReview(model: Pick<ConstraintModel, 'programId' | 'catalogYear'>, courseId: string): boolean {
  return model.programId === ANNUAL_REVIEW_PROGRAM
    && String(model.catalogYear) === ANNUAL_REVIEW_YEAR
    && courseId === ANNUAL_REVIEW_COURSE;
}

export function annualPlacementReviewMessage(courseId: string, semesterId: string): string {
  return `קורס ${courseId} הוא סדנה שנתית הדורשת בדיקה ידנית לפני שיבוץ (${semesterId}).`;
}

/** Commit-time hold for the same exact program/course. Compare raw homes
 * (before any projection or deduplication) against the committed board.
 * Removing or retaining an old occurrence is allowed; a new home or extra
 * occurrence is not. Other programs/years retain their existing semantics. */
export function newAnnualPlacementReviewErrors(
  programId: string,
  before: readonly { semesterId: string; courseIds: readonly string[] }[],
  next: readonly { semesterId: string; courseIds: readonly string[] }[],
): string[] {
  if (programId !== `${ANNUAL_REVIEW_PROGRAM}_${ANNUAL_REVIEW_YEAR}`) return [];
  const previous = new Map<string, number>();
  for (const semester of before) for (const id of semester.courseIds) {
    if (id === ANNUAL_REVIEW_COURSE) {
      previous.set(semester.semesterId, (previous.get(semester.semesterId) ?? 0) + 1);
    }
  }
  const errors: string[] = [];
  for (const semester of next) for (const id of semester.courseIds) {
    if (id !== ANNUAL_REVIEW_COURSE) continue;
    const count = previous.get(semester.semesterId) ?? 0;
    if (count > 0) previous.set(semester.semesterId, count - 1);
    else errors.push(annualPlacementReviewMessage(id, semester.semesterId));
  }
  return errors;
}

/** An elective/requirement category the plan must satisfy. */
export interface CategoryReq {
  id: string;
  name: string;
  /** Minimum number of courses required from this category. */
  required: number;
  /** Remaining minimum credits (ש"ס) from this category, when the program states one. */
  requiredCredits?: number;
  /** Remaining cap: at most this many MORE courses from this category, when stated. */
  maxCourses?: number;
  /** Remaining cap in credits (ש"ס), when the program states one. */
  maxCredits?: number;
  /** Eligible candidate course_ids for this category (full pool, not truncated). */
  candidateIds: string[];
}

/**
 * The deterministic constraint model — the single source of truth for every
 * hard fact the worker reasons over. Built once in LOAD_CONTEXT /
 * BUILD_CONSTRAINT_MODEL from the program board_json + the user's status.
 */
/**
 * Semester-distribution policy the scorer applies to its OWNED slots (g4a/g4b)
 * only. 'neutral' (default/undefined) is the legacy baseline; 'balanced' keeps
 * the legacy peak-then-spread preference; 'compact' rewards fewer ACTIVE periods
 * (order-invariant consolidation), never an earlier period. It never affects
 * completion, legality, requirements, or any higher-priority objective.
 */
export type DistributionPolicy = 'balanced' | 'compact' | 'neutral';

export interface ConstraintModel {
  degreeRules?: readonly DegreeRule[];
  degreeRuleExclusionCourseIds?: Set<string>;
  /** CourseProfile for every course in the eligible universe. */
  profiles: Map<string, CourseProfile>;
  /** Canonical semester ids for this plan, in chronological order. */
  knownSemesterIds: string[];
  /** Courses the user already completed (never re-placed). */
  completedCourseIds: Set<string>;
  /**
   * True when the student explicitly provided their completion history (via AI
   * session, transcript import, or authoritative board). False/absent means the
   * history is unknown — the prerequisite gate must NOT enforce in that state,
   * because an empty `completedCourseIds` with no knowledge marker means "never
   * asked", not "nothing completed". Built from `personal_status.completed_knowledge`
   * by `buildModel`; always set to `true` in test fixtures that explicitly supply
   * completion data to verify gate behaviour.
   */
  completedCoursesKnown?: boolean;
  /** Courses the user is currently taking/in-progress (already accounted for as prior progress; must not be re-proposed). Always set by buildConstraintModel (defaults to empty); optional here so hand-built fixtures don't need to supply it. */
  currentlyPlannedCourseIds?: Set<string>;
  /**
   * Where each currently-taking course already sits on the student's board
   * (course_id -> semester_ids), captured from the request's plan_context.
   * The real board legitimately keeps a currently-taking course visible in
   * its placed slot, so that exact placement is NOT a rule-2a re-proposal:
   * validation exempts it, and the search freezes it (never adds/moves/
   * removes/replaces a currently-taking course). A currently-taking course
   * absent here (off-board) must still never be proposed. Optional so
   * hand-built fixtures need not supply it; absent = no exemption.
   */
  inProgressHomeSemesters?: Readonly<Record<string, readonly string[]>>;
  /** Not-completed mandatory course_ids that must appear in the plan. */
  requiredMandatoryCourseIds: string[];
  /**
   * Requirement categories with their REMAINING minimum — already reduced by
   * authoritatively recognized completion (see `academicProgress`).
   */
  categories: CategoryReq[];
  /**
   * One-way category substitutions recorded as program data (e.g. CS core
   * instead of CS elective, never the reverse): surplus placed courses from
   * the from-category, beyond its remaining minimums, count toward the
   * to-category minimums — the same accounting validate/progress use (see
   * category_substitution.ts). Completed surplus is already reflected in
   * `categories[].required` via academicProgress. Absent when the program
   * records none, so such programs plan exactly as before.
   */
  categorySubstitutions?: CategorySubstitution[];
  /**
   * The one authoritative recognition of prior completion this model was built
   * from: which completed courses were recognized, what they credited, which
   * category each satisfied, and what remains. Every stage reads this rather
   * than recomputing totals. Optional so hand-built fixtures need not supply it.
   */
  academicProgress?: AcademicProgress;
  /** Total degree hours required (e.g. 185). */
  degreeRequiredHours: number;
  /** Completed/earned hours already accrued before the mutable board. */
  priorHours: number;
  /**
   * Exact/proven hours outside the mutable board that the search must treat as
   * already committed progress (unplaced currently-taking courses, off-board
   * planned courses, and bounded residual aggregate credit). Optional for old
   * fixtures; Generate computes it once from the typed status/context.
   */
  inProgressHours?: number;
  /** Subset of inProgressHours that is currently being taken, not yet earned. */
  unearnedInProgressHours?: number;
  /** Aggregate-only residual included in inProgressHours (audit/provenance). */
  impliedInProgressHours?: number;
  /** User's per-semester weekly-hour preference cap. */
  maxHoursPerSemester: number;
  /** Absolute per-semester blocking cap (HARD_LOAD_CAP). */
  hardCap: number;
  /** Phase 1b — preferred-range ceiling above which a mild-overload warning fires. Defaults to SOFT_LOAD_MAX. */
  softLoadMax?: number;
  /** Phase 1b — never-overridable blocking ceiling. Defaults to ABSOLUTE_MAX_REASONABLE. */
  absoluteMaxReasonable?: number;
  /** Phase 2C — user explicitly clicked "אפשר חריגה בעומס" (downgrades hardCap-only overload to a warning). */
  overloadAccepted?: boolean;
  /** Phase 2C — timestamp of that confirmation. Required alongside overloadAccepted to actually bypass hardCap. */
  overloadConfirmedAt?: number | null;
  /**
   * HARD exclusion (`must_exclude_course_ids`) — explicit user exclusion /
   * disallowed. What the user-facing "avoided" picker feeds. Never overridable
   * by completion, distribution, interest, difficulty, or candidate diversity.
   */
  disallowedCourseIds: Set<string>;
  /** Pinned course_ids that must stay in their current semester. */
  pinnedCourseIds: Set<string>;
  /**
   * Slice 18A — HARD inclusion (`must_include_course_ids`). Every applicable id
   * here MUST be satisfied (already completed, currently taking, or actually
   * scheduled) for a plan to be valid; `validateCandidate` rejects a proposal
   * missing one, so no score can trade it away. This is what the user-facing
   * "wanted" picker feeds under current product policy. Optional purely so
   * hand-built fixtures predating it don't have to supply it (same precedent as
   * `currentlyPlannedCourseIds`); `buildConstraintModel` always sets it.
   */
  mustIncludeCourseIds?: Set<string>;
  /**
   * SOFT course preferences (`prefer_course_ids`) — best-effort only, scored at
   * the g5 slot and freely tradeable below legality/completion. Retained for
   * backward compatibility and internal use; under current product policy the
   * hard wanted/avoided pickers do NOT feed this set (see
   * `mustIncludeCourseIds` above and `disallowedCourseIds` below).
   */
  wantedCourseIds: Set<string>;
  /**
   * Slice 17A — requested semester-distribution policy. Undefined = 'neutral'
   * (legacy baseline). Only a confirmed active `semester_balance` preference
   * sets 'balanced' or 'compact'; it influences ONLY scorePlan's g4a/g4b slots.
   */
  distributionPolicy?: DistributionPolicy;
  /**
   * Optional per-course general user-fit score (0..1) for the requested focus
   * area(s)/style(s) — a SOFT optimization signal scored below explicit
   * wanted/unwanted preferences (scorePlan's interest_fit goal). Absent/empty
   * => no fit preference expressed, and scoring is byte-identical to before.
   */
  courseFitById?: Map<string, number>;
  /**
   * Deterministic evidence fit (local syllabus interest match + cited
   * external-evidence boost; see course_evidence_scoring.ts). Summed into the
   * same interest_fit slot as courseFitById, below legality/completion/
   * preferences. Absent/empty => scoring byte-identical to before.
   */
  courseEvidenceById?: Map<string, CourseEvidenceFit>;
  /**
   * The student's EXPLICIT שער רוח assessment-type choice, when stated.
   * Absent/empty = no choice stated, so the soft paper-course default
   * (gateway_assessment.ts) applies and card notes say so; a stated choice
   * governs instead and the default bonus is never added.
   */
  gatewayAssessmentTypes?: readonly string[];
  /**
   * True only for models built to produce/validate a NEW AI proposal:
   * verified official prerequisites then block (prerequisite_enforcement.ts).
   * Manual board editing never sets this, so existing student plans keep
   * their current validation.
   */
  enforceVerifiedPrerequisites?: boolean;
  /**
   * The board the AI started from (committed board / official skeleton).
   * A verified-prerequisite violation already present here is an inherited
   * official-data exception, not a blocking AI-introduced violation.
   */
  prerequisiteBaseline?: PlanState;
  /** Phase 0 — institution identity. Left undefined until a real multi-institution source exists. */
  institutionId?: string;
  /** Phase 0 — program identity, derived from the request's program_id where already parsed. */
  programId?: string;
  /** Phase 0 — catalog year, derived from the request's program_id where already parsed. */
  catalogYear?: number | string;
}

/** The mutable plan: semester_id → ordered course_ids placed there. */
export interface PlanState {
  semesters: Record<string, string[]>;
}

/** A candidate next action the worker may take. */
export type PlannerMutation =
  | {
      type: 'ADD_COURSE';
      courseId: string;
      semesterId: string;
      /**
       * Other semesters this same course must land in atomically, alongside
       * `semesterId` — used for `is_annual` (year-long) courses that span
       * multiple semesters together and must never be split into a
       * single-semester choice. Absent for every ordinary course.
       */
      alsoSemesterIds?: string[];
    }
  | { type: 'REMOVE_COURSE'; courseId: string }
  | { type: 'MOVE_COURSE'; courseId: string; toSemester: string }
  | { type: 'REPLACE_COURSE'; outId: string; inId: string; semesterId: string }
  | { type: 'STOP' };

// ── small pure state helpers (shared) ─────────────────────────────────────────

export function emptyState(knownSemesterIds: string[]): PlanState {
  const semesters: Record<string, string[]> = {};
  for (const id of knownSemesterIds) semesters[id] = [];
  return { semesters };
}

export function cloneState(state: PlanState): PlanState {
  const semesters: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(state.semesters)) semesters[id] = [...list];
  return { semesters };
}

export function placedCourseIds(state: PlanState): string[] {
  return Object.values(state.semesters).flat();
}

export function semesterOf(state: PlanState, courseId: string): string | null {
  for (const [id, list] of Object.entries(state.semesters)) {
    if (list.includes(courseId)) return id;
  }
  return null;
}
