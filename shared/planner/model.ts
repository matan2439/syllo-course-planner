import type { DegreeAmountReview } from './degree_amount_review';
/**
 * Canonical planner MODELS + primitives — the exact internal representation,
 * shared by api/ (root) and web/ (Next). Runtime-neutral: no React, Next,
 * browser storage, zod, or server modules here (pure TS).
 *
 * Layer boundary (approved): this file is neither the wire schema layer
 * (shared/planner/wire.ts) nor a UI view model. Hours are stored as EXACT
 * integer half-hour units; conversion is lossless and rejects unsupported
 * precision rather than rounding.
 */

/** Client-owned contract version. NOTE: not returned by the server today. */
export const CONTRACT_VERSION = 1 as const;

/** Typed, truthful failure for any contract/precision violation. */
export class ContractError extends Error {
  readonly detail?: unknown;
  constructor(message: string, detail?: unknown) {
    super(message);
    this.name = 'ContractError';
    this.detail = detail;
  }
}

// ── Half-hour units (exact) ──────────────────────────────────────────────────
/** Decimal weekly hours (e.g. 3.5) → integer half-hour units (e.g. 7). */
export function toHalfHours(decimalHours: number): number {
  if (typeof decimalHours !== 'number' || !Number.isFinite(decimalHours)) {
    throw new ContractError(`toHalfHours: not a finite number: ${String(decimalHours)}`);
  }
  const units = decimalHours * 2;
  if (!Number.isInteger(units)) {
    throw new ContractError(
      `toHalfHours: ${decimalHours} is not representable in half-hour units (would round)`,
    );
  }
  return units;
}

/** Integer half-hour units → decimal weekly hours (lossless inverse). */
export function fromHalfHours(units: number): number {
  if (!Number.isInteger(units)) {
    throw new ContractError(`fromHalfHours: ${units} is not an integer half-hour count`);
  }
  return units / 2;
}

/**
 * Canonical course-id normalization — matches the established server policy
 * (api/ai/course_topic_profile.ts:normalizeCourseId): trim strings, empty for
 * non-strings. Applied before indexing courses into the catalog.
 */
export function normalizeCourseId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

// ── Revisions (kept DISTINCT — never collapsed into one baseRevision) ─────────
export type CatalogRevision = string & { readonly __brand: 'CatalogRevision' };
export type ProposalBaseRevision = string & { readonly __brand: 'ProposalBaseRevision' };
export type LocalWorkspaceRevision = string & { readonly __brand: 'LocalWorkspaceRevision' };

/** The catalog revision the server reports (board_json metadata.board_data_version). */
export const catalogRevision = (s: string): CatalogRevision => s as CatalogRevision;
/** The catalog revision captured locally when a proposal was generated. */
export const proposalBaseRevision = (s: string): ProposalBaseRevision => s as ProposalBaseRevision;
/** A client-generated revision id for the locally persisted workspace. */
export const localWorkspaceRevision = (s: string): LocalWorkspaceRevision => s as LocalWorkspaceRevision;

/**
 * A locally-based proposal/workspace is stale iff the catalog revision it was
 * based on differs from the current catalog revision. (Slice 0: this marks
 * local state for revalidation/regeneration; it never produces an HTTP 409 —
 * localStorage has no server write.)
 */
export function isCatalogStale(capturedBase: ProposalBaseRevision, current: CatalogRevision): boolean {
  return (capturedBase as string) !== (current as string);
}

// ── Canonical models ─────────────────────────────────────────────────────────
export interface BoardCourseModel {
  courseId: string;
  nameHe: string;
  /** Exact half-hour units, or null when the catalog has no weekly hours. */
  halfHours: number | null;
  courseType: string;
  isMandatory: boolean;
  /** Catalog-authorized semester ids; absent when the source carries no offering fact. */
  offeredSemesters?: string[];
  /** Elective category id (fluids/solids/systems/advanced_labs/other_specialization/…). Absent for mandatory courses and uncategorized electives. */
  programCategoryId?: string;
  /** Opaque, as shipped: "fixed" | "flexible" | "annual" | "elective" today. */
  placementPolicy?: string;
  /** Explicit annual flag from the source data — independent of placementPolicy; an annual course can have placementPolicy 'elective' while still being annual. */
  isAnnual?: boolean;
  /** The official syllabus page, when the source carries one. */
  syllabusUrl?: string;
}

/** A year-long course spans both semester halves as one atomic placement — never independently movable, never split. Checks BOTH signals: the source data can mark a course annual via the explicit `is_annual` flag even when its placementPolicy is 'elective' (e.g. an annual elective course). */
export function isAnnualCourse(c: BoardCourseModel): boolean {
  return c.isAnnual === true || c.placementPolicy === 'annual';
}

export interface BoardRequirementCategoryModel {
  categoryId: string;
  nameHe: string;
  minCourses: number;
  /** Core categories feed the core-courses total; absent on older snapshots. */
  isCore?: boolean;
  selectedCount: number;
  satisfied: boolean;
  missingCount: number;
  /** The planned/completed course ids the server counted for this category. */
  selectedCourseIds: string[];
}

/** Pass-through of shipped numbers only — never recomputed client-side. */
export interface BoardRequirementsModel {
  valid: boolean;
  degreeAmountReview?: DegreeAmountReview;
  totalRequiredHours: number;
  plannedHours: number;
  remainingHours: number;
  coreCoursesTotalMin: number;
  coreCoursesSelected: number;
  coreCoursesSatisfied: boolean;
  categories: BoardRequirementCategoryModel[];
  warnings: string[];
}

export interface BoardSemesterModel {
  semesterId: string;
  courses: BoardCourseModel[];
}
export interface BoardModel {
  catalogRevision: CatalogRevision;
  semesters: BoardSemesterModel[];
  /**
   * Full display universe from the SAME /api/board payload: placed courses
   * (semesters[].courses) ∪ metadata.program_repository_courses, keyed by
   * normalized course id. This is the authoritative lookup for interpreting
   * generated course ids; `semesters` remain PLACEMENTS, not the whole universe.
   */
  courseCatalog: Record<string, BoardCourseModel>;
  /** Degree-progress snapshot as of this board load; absent if the source board carried none. Never recomputed client-side. */
  requirementsValidation?: BoardRequirementsModel;
}

export interface PlanSemesterModel {
  semesterId: string;
  courseIds: string[];
}
export interface PlanMoveModel {
  courseId: string;
  from: string | null;
  to: string;
}
/** Truthful record of how a free-text request fared against the ACTUAL plan. */
export interface IntentOutcomeModel {
  honored: string[];
  partiallyHonored: string[];
  unmet: string[];
  notesHe: string[];
}
export interface GeneratedPlanModel {
  semesters: PlanSemesterModel[];
  moves: PlanMoveModel[];
  warningsHe: string[];
  /** A partial plan: committed courses that still break an availability rule. Never shown as valid. */
  unresolvedConflictsHe?: string[];
  /** Placements resting on a projected or unknown offering: shown as estimates, never as facts. */
  projectedPlacements?: Array<{ courseId: string; semesterId: string; status: 'projected' | 'unknown' }>;
  errors: string[];
  blocked: boolean;
  /** Present only when the server interpreted a free-text request (opt-in). */
  intentOutcome?: IntentOutcomeModel;
  /**
   * Structured agent outcome — present only on the opt-in AcademicDecisionAgent
   * path (default-off flag). Absent on the legacy/default response.
   */
  agentOutcome?: 'proposal' | 'clarification_required' | 'validation_failed' | 'infeasible' | 'blocked' | 'error';
  /**
   * Server-side Apply-eligibility floor for the agent path (true only for a
   * clean 'proposal'). Absent on the legacy/default response — apply gating
   * then falls back to blocked/errors/stale alone (backward-compatible).
   */
  applyEligible?: boolean;
  /** The preference-profile version this proposal was built from (agent path only). */
  profileVersion?: number
  /**
   * S1 — the authoritative proposal receipt. Apply names `proposalId` +
   * a candidate id from `candidateIds`; it never sends a plan, because the
   * server holds the validated ones and resolves them itself.
   */
  proposal?: {
    proposalId: string
    candidateIds: string[]
    recommendedCandidateId: string | null
    /** The committed board version this was planned on top of; null ⇒ none. */
    baseBoardVersion: string | null
    profileVersion: number
    academicStatusDigest: string
    expiresAt: number
  }
  /**
   * True when the flagged candidate orchestration found materially-distinct
   * balanced vs compact plans — i.e. asking the semester_balance question could
   * change the selected plan. Drives impact-driven elicitation. Absent/undefined
   * on the legacy path (no candidate analysis).
   */
  balanceAlternativesMaterial?: boolean
  /**
   * K9C — whether asking the grounded course-feature question could actually
   * change the selected plan, computed server-side from the ONE prepared
   * evidence snapshot. The conversation gates the question on this, so it is
   * never asked merely because it exists in the catalog.
   */
  groundedQuestionImpact?: {
    feature: string
    distinguishesCandidates: boolean
    coverageSufficient: boolean
    hasConflicts: boolean
  }
  /**
   * C1 — the bounded set of validated, non-dominated plans the student may
   * choose between. Each carries its COMPLETE plan, so the client never
   * reconstructs one from difference text. Empty unless a real choice exists.
   */
  alternatives?: Array<{
    candidateId: string
    normalizedIdentity: string
    recommended: boolean
    applyable: boolean
    semesters: Array<{ semesterId: string; courseIds: string[] }>
    constraintFingerprint: string
    profileVersion: number
    snapshotId: string
    nonDominated: boolean
    composedUtility: number
    objectiveScores: Array<{ objectiveId: string; normalized: number }>
    labelHe: string
    differencesHe: string[]
    differences?: Array<{ kind: 'adds' | 'removes' | 'moves' | 'peak_hours' | 'active_periods' | 'grade_average' | 'gateway_assessment' | 'market_demand'; textHe: string; courseIds?: string[] }>
    workload: {
      peakHours: number; totalHours: number; activePeriods: number
      /** True when a counted course has no known hours: peak/total are a floor, not exact. */
      partial?: boolean
      unknownCourseIds?: string[]
    }
    /** Per-axis scores: grade average + coverage; directional market estimate. */
    axisScores?: {
      grade: { value: number | null; gradedHours: number; totalHours: number; coursesWithData: number; coursesTotal: number }
      market:
        | { status: 'directional_estimate'; level: 'high' | 'medium_high' | 'medium'; areas: string[]; labelHe: string }
        | { status: 'unknown_area'; labelHe: string }
    }
    /** Degree requirements recomputed by the server for this alternative's plan. */
    requirementsValidation?: BoardRequirementsModel
    /** Weekly hours per semester with the server's cap verdicts. */
    semesterLoads?: Array<{
      semesterId: string; hours: number; overUserCap: boolean; overHardCap: boolean
      /** True when a course in this semester has no known hours: `hours` is a floor. */
      partial?: boolean
    }>
    /** Degree total as the engine validated it; the preview badge shows this verbatim. */
    degreeHours?: number
  }>
  /**
   * M7 — how several confirmed grounded objectives were combined for this
   * proposal. Lean and typed: what was active, the truthful selection reason,
   * and whether a real trade-off was retained. Absent when no objective applied.
   * Raw evidence ids and score internals are deliberately NOT here.
   */
  groundedComposition?: {
    objectiveIds: string[]
    reason: string
    nonDominatedCount: number
    dominatedCount: number
    /** True when no candidate was best on every confirmed preference. */
    unresolvedTradeoff: boolean
    /** Present only when the student genuinely supplied relative importance. */
    prioritySource?: string
  }
  /**
   * W1 — whether asking the course CONTENT/TOPIC question could actually change
   * the selected plan, computed server-side over the retained candidates from
   * the ONE prepared evidence snapshot.
   *
   * `distinguishingTopics` is both the gate and the only options worth
   * offering: a topic present in official evidence but shared by every
   * candidate cannot separate anything and is absent here. The UI must NOT
   * decide impact for itself, and must not recompute candidate differences.
   */
  topicQuestionImpact?: {
    category: string
    distinguishesCandidates: boolean
    /** Normalized topic ids that genuinely separate retained candidates. */
    distinguishingTopics: string[]
    /** Localized labels for exactly those ids — internal ids never surface. */
    topicLabels: Record<string, string>
    coverageSufficient: boolean
    hasConflicts: boolean
    /** Courses with no usable official content statement — disclosure only. */
    unknownTopicCourseCount: number
    /** The evidence snapshot the differences were computed from. */
    snapshotId: string
    /** The profile version this signal describes. */
    profileVersion: number
  }
  /**
   * C5 — whether asking WHICH confirmed objective matters more could change the
   * recommendation, and what each possible answer would recommend.
   *
   * The UI gates the question on `eligible` and nothing else. It must never
   * infer impact from two alternatives existing, from `unresolvedTradeoff`,
   * from the objective vectors, or from card order — the server owns that
   * judgment because only the server can replay the ranking.
   */
  priorityQuestionImpact?: {
    category: 'objective_priority'
    /** Stable ids of the objectives genuinely in the trade-off. */
    impactedObjectiveIds: string[]
    /** Localized name per impacted id — an internal id is never a label. */
    objectiveLabels: Record<string, string>
    currentRecommendedCandidateId: string
    /** Every answer, with the recommendation it would produce. */
    options: Array<{ value: string; labelHe: string; recommendedCandidateId: string }>
    /** At least two options recommend different candidates. */
    changesRecommendation: boolean
    /** The student already answered (a primary objective, or equal importance). */
    alreadyAnswered: boolean
    /** All eligibility conditions hold — the only thing the UI gates on. */
    eligible: boolean
    profileVersion: number
    snapshotId: string
    tradeoffExplanationHe: string
    equalImportanceLabelHe: string
  }
  /**
   * K9C — the factual explanation of a confirmed grounded course-feature
   * preference's effect on selection, plus the official sources it rests on.
   * Absent when no grounded objective applied, so nothing is ever claimed
   * without evidence behind it.
   */
  groundedExplanationHe?: string
  groundedSources?: Array<{ courseId: string; sourceRef: string; academicYear: number | string }>
  /** Truthful coverage disclosure — what the evidence did NOT cover. */
  groundedCoverage?: { coveredCourseCount: number; requestedCourseCount: number; unknownCourseIds: string[] }
  /** W3 — the grounded objective that actually applied, if any. */
  groundedObjective?: string
  /** Structured clarification items (agent path only). Lean VMs — no secrets. */
  agentClarificationItems?: AgentClarificationItemVM[];
  /** Typed grounding-validation findings (agent path only). */
  agentValidationFindings?: AgentValidationFindingVM[];
}

/** Lean view-model of a structured clarification item (subset the UI renders). */
export interface AgentClarificationItemVM {
  reasonCode: string;
  kind: 'answerable_preference' | 'authoritative_conflict';
  messageHe: string;
  answerable: boolean;
  applyBlocked: boolean;
  courseIds?: string[];
  answerType?: string;
  provenance?: { source: string | null; dataQuality: string | null; confidence: number } | null;
  detail?: string;
}

/** Lean view-model of a grounding-validation finding. */
export interface AgentValidationFindingVM {
  code: string;
  courseId: string;
  messageHe: string;
  detail: string;
  provenance: { source: string | null; dataQuality: string | null; confidence: number } | null;
}
