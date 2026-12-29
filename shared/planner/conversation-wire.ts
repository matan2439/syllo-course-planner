import { z } from 'zod'
import { boardRequirementsValidationSchema } from './wire'
import { MAX_DEGREE_YEAR } from './window_board'
import { HIGHLIGHT_TARGET_PATTERN } from './ui-highlight'
import type { PreferenceProfile } from '../../api/ai/preference_model'

/** Wire limits shared by the server (which bounds its replies) and the client (which bounds its requests). */
export const MAX_TEXT = 4_000
export const MAX_TRANSCRIPT_TURNS = 40
export const MAX_CONVERSATION_EVENTS = 64

const boundedText = z.string().trim().min(1).max(MAX_TEXT)
const digest = z.string().trim().min(1).max(256)

const preferenceProfileSchema = z.object({
  version: z.number().int().nonnegative(),
  preferences: z.array(z.object({
    id: z.string().trim().min(1).max(128),
    category: z.string().trim().min(1).max(128),
    originalWording: z.string().max(1_000).optional(),
    normalized: z.string().trim().min(1).max(256),
    // `z.unknown()` is inferred as optional by the Zod version used in the
    // remote build; `any` here still validates presence while preserving the
    // preference model's intentionally open value type.
    value: z.any(),
    classification: z.enum(['hard_constraint', 'soft_preference', 'goal', 'indifferent', 'uncertain']),
    confidence: z.number().min(0).max(1),
    source: z.enum(['explicit_answer', 'confirmed_interpretation', 'existing_profile', 'safe_default']),
    confirmationStatus: z.enum(['unconfirmed', 'pending', 'confirmed', 'rejected']),
    affects: z.string().trim().min(1).max(256),
    scope: z.string().max(128).optional(),
    expiry: z.string().max(128).optional(),
    mayAffectPlanningBeforeConfirmation: z.boolean(),
  }).strict()).max(32),
}).strict()

export const conversationTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: boundedText,
}).strict()

export const assistantLocaleSchema = z.enum(['he', 'en'])
export type AssistantLocale = z.infer<typeof assistantLocaleSchema>

export const conversationRequestSchema = z.object({
  /** Presentation only: legacy callers omit this and receive Hebrew. */
  locale: assistantLocaleSchema.optional(),
  program_id: z.string().trim().min(1).max(128),
  session_token: z.string().uuid(),
  board_version: z.string().trim().min(1).max(256).nullable(),
  academic_status_digest: digest,
  preference_digest: digest,
  /** The student's year in the degree (profile, 1–4); null/absent when they have not said. */
  current_degree_year: z.number().int().min(1).max(MAX_DEGREE_YEAR).nullable().optional(),
  /** The typed answers from the unified agent intake, not a UI-only shadow. */
  preference_profile: preferenceProfileSchema.optional(),
  /** Answers to the current server-issued clarification question. */
  clarification_answers: z.array(z.object({
    question_id: z.enum([
      'wanted_courses',
      'gateway_assessment',
      'completed_category_counts',
      'completed_courses',
      'current_courses',
      'excluded_courses',
      'max_weekly_hours',
      'track_or_focus',
    ]),
    value: z.union([
      z.array(z.string().trim().min(1).max(128)).max(64),
      boundedText,
      z.number().finite(),
      // completed_category_counts: category id → courses completed there without naming them.
      z.record(z.string().trim().min(1).max(64), z.number().int().min(0).max(50)),
    ]),
  }).strict()).max(8).optional(),
  transcript: z.array(conversationTurnSchema).min(1).max(MAX_TRANSCRIPT_TURNS),
}).strict()

const assistantMessageEventSchema = z.object({
  type: z.literal('assistant_message'),
  text_he: boundedText,
}).strict()

const toolStatusEventSchema = z.object({
  type: z.literal('tool_status'),
  tool: z.enum([
    'get_state',
    'rank_candidates',
    'get_academic_status',
    'get_requirements_gap',
    'get_course_details',
    'get_offerings',
    'check_prerequisites',
    'validate_plan',
    'simulate_move',
    'simulate_changes',
    'compare_candidates',
    'explain_constraint',
    'ask_clarification',
    'add_course',
    'remove_course',
    'move_course',
    'replace_course',
    'finalize_plan',
    // OpenAI Agents SDK co-pilot (api/ai/agent/tools.ts)
    'get_student_context',
    'search_courses',
    'update_preferences',
    'build_plan',
    'ask_student',
    'submit_proposal',
    'check_timetable',
    'record_completed_courses',
    'get_course_syllabus',
    'get_course_grades',
    'highlight_element',
    'unlock_courses',
    'get_course_pathway',
    'decide_on_suggestions',
    'update_planning_profile',
  ]),
  status: z.enum(['started', 'completed', 'rejected']),
}).strict()

/** The co-pilot points at an element on the student's screen (see ui-highlight.ts). */
const uiHighlightEventSchema = z.object({
  type: z.literal('ui_highlight'),
  target: z.string().trim().regex(HIGHLIGHT_TARGET_PATTERN).max(160),
  label_he: z.string().trim().min(1).max(80),
}).strict()

const clarificationEventSchema = z.object({
  type: z.literal('clarification'),
  question_id: z.enum([
    'completed_courses',
    'current_courses',
    'excluded_courses',
    'max_weekly_hours',
    'track_or_focus',
    // Answered on the client (profile year), never sent back as a clarification answer.
    'degree_year',
  ]).optional(),
  answer_type: z.enum(['course_id_list', 'number', 'text']).optional(),
  question_he: boundedText,
  options_he: z.array(boundedText).min(2).max(8).optional(),
}).strict()

const alternativesReadyEventSchema = z.object({
  type: z.literal('alternatives_ready'),
  proposal_id: z.string().trim().min(1).max(256),
  candidate_ids: z.array(z.string().trim().min(1).max(256)).min(1).max(12),
}).strict()

const conversationAlternativeSchema = z.object({
  candidate_id: z.string().trim().min(1).max(256),
  normalized_identity: z.string().trim().min(1).max(4_000),
  recommended: z.boolean(),
  applyable: z.boolean(),
  semesters: z.array(z.object({
    semester_id: z.string().trim().min(1).max(256),
    course_ids: z.array(z.string().trim().min(1).max(256)).max(256),
  }).strict()).max(64),
  constraint_fingerprint: z.string().trim().min(1).max(256),
  profile_version: z.number().int().nonnegative(),
  snapshot_id: z.string().trim().min(1).max(256),
  non_dominated: z.boolean(),
  composed_utility: z.number(),
  objective_scores: z.array(z.object({
    objective_id: z.string().trim().min(1).max(256),
    normalized: z.number(),
  }).strict()).max(32),
  label_he: boundedText,
  differences_he: z.array(boundedText).max(32),
  differences: z.array(z.object({
    kind: z.enum(['adds', 'removes', 'moves', 'peak_hours', 'active_periods', 'grade_average', 'gateway_assessment', 'market_demand']),
    text_he: boundedText,
    course_ids: z.array(z.string().trim().min(1).max(256)).max(64).optional(),
  }).strict()).max(32).optional(),
  workload: z.object({
    peak_hours: z.number().nonnegative(),
    total_hours: z.number().nonnegative(),
    active_periods: z.number().int().nonnegative(),
    /** Present when a counted course has no known hours: peak/total are a floor, not exact. */
    partial: z.boolean().optional(),
    unknown_course_ids: z.array(z.string().trim().min(1).max(256)).max(256).optional(),
  }).strict(),
  /** Per-axis scores: grade average with coverage; directional market estimate (never a precise figure). */
  axis_scores: z.object({
    grade: z.object({
      value: z.number().nullable(),
      graded_hours: z.number().nonnegative(),
      total_hours: z.number().nonnegative(),
      courses_with_data: z.number().int().nonnegative(),
      courses_total: z.number().int().nonnegative(),
    }).strict(),
    market: z.discriminatedUnion('status', [
      z.object({
        status: z.literal('directional_estimate'),
        level: z.enum(['high', 'medium_high', 'medium']),
        areas: z.array(z.string().trim().min(1).max(64)).max(4),
        labelHe: boundedText,
      }).strict(),
      z.object({ status: z.literal('unknown_area'), labelHe: boundedText }).strict(),
    ]),
  }).strict().optional(),
  /** Degree requirements recomputed for THIS alternative (absent when the board ships no base snapshot). */
  requirements_validation: boardRequirementsValidationSchema.optional(),
  /** Weekly hours per semester for this alternative, with the server's cap verdicts. */
  semester_loads: z.array(z.object({
    semester_id: z.string().trim().min(1).max(256),
    hours: z.number().nonnegative(),
    over_user_cap: z.boolean(),
    over_hard_cap: z.boolean(),
    /** Present when a course in this semester has no known hours: `hours` is a floor. */
    partial: z.boolean().optional(),
  }).strict()).max(64).optional(),
  /** Degree total as the engine validated it (prior + in-progress + placed, deduplicated). */
  degree_hours: z.number().nonnegative().optional(),
}).strict()

const conversationProposalSchema = z.object({
  proposal_id: z.string().trim().min(1).max(256),
  candidate_ids: z.array(z.string().trim().min(1).max(256)).min(1).max(12),
  recommended_candidate_id: z.string().trim().min(1).max(256).nullable(),
  base_board_version: z.string().trim().min(1).max(256).nullable(),
  profile_version: z.number().int().nonnegative(),
  academic_status_digest: digest,
  expires_at: z.number().int().nonnegative(),
  /** Read-only server materialization for the draft UI; Apply still names ids. */
  alternatives: z.array(conversationAlternativeSchema).min(1).max(12),
  /**
   * Present on a PARTIAL plan: a committed course still breaks an availability rule. The plan
   * is not fully valid and the UI must say so wherever the proposal is shown.
   */
  unresolved_conflicts_he: z.array(boundedText).min(1).max(12).optional(),
  /** Placements that rest on a projected or unknown offering; the UI labels them as estimates. */
  projected_placements: z.array(z.object({
    course_id: z.string().trim().min(1).max(128),
    semester_id: z.string().trim().min(1).max(128),
    status: z.enum(['projected', 'unknown']),
  }).strict()).min(1).max(80).optional(),
  /** Structured Hebrew summary from the agent (markdown: headings, bullets, bold). Rendered in the proposal card. */
  summary_he: boundedText.optional(),
  /** Requests the agent could not fully honor. Each is a short Hebrew bullet line. */
  tradeoffs_he: z.array(boundedText).max(8).optional(),
}).strict()

const academicDecisionSummarySchema = z.object({
  engine: z.enum(['AcademicDecisionAgent', 'runtime-adapter-fallback']),
  ready_to_plan: z.boolean(),
  planned: z.boolean(),
  clarification_required: z.boolean(),
  explanation: z.object({
    summary_he: boundedText,
    facts_he: z.array(boundedText).max(16),
    risks_he: z.array(boundedText).max(16),
    next_actions_he: z.array(boundedText).max(16),
  }).strict().optional(),
  decision: z.discriminatedUnion('outcome', [
    z.object({
      outcome: z.literal('selected'),
      selected_candidate_id: z.string().trim().min(1).max(256),
      evaluated_candidate_ids: z.array(z.string().trim().min(1).max(256)).min(1).max(12),
      alternatives_not_selected_ids: z.array(z.string().trim().min(1).max(256)).max(11),
      selection_basis: z.literal('existing_deterministic_ranking'),
    }).strict(),
    z.object({
      outcome: z.literal('infeasible'),
      evaluated_candidate_ids: z.array(z.string()).length(0),
      selection_basis: z.literal('no_eligible_candidate'),
    }).strict(),
  ]).optional(),
}).strict()

const conversationContextUpdateSchema = z.object({
  academic_status_digest: digest,
  preference_digest: digest,
}).strict()

export const assistantUnavailableEventSchema = z.object({
  type: z.literal('assistant_unavailable'),
  message_he: boundedText,
}).strict()

export const conversationEventSchema = z.discriminatedUnion('type', [
  assistantMessageEventSchema,
  toolStatusEventSchema,
  clarificationEventSchema,
  alternativesReadyEventSchema,
  assistantUnavailableEventSchema,
  uiHighlightEventSchema,
])

const availableResponseSchema = z.object({
  outcome: z.enum(['conversation', 'clarification_required', 'proposal']),
  message_he: boundedText,
  events: z.array(conversationEventSchema).max(MAX_CONVERSATION_EVENTS),
  /** The agent, not the client, decides whether to ask or offer planning. */
  next_action: z.enum(['ask', 'offer_build']).optional(),
  /**
   * Receipts for what this turn saved (preferences, academic status, profile),
   * one short Hebrew line each — a save is never silent. Optional and
   * additive: payloads from before this field still parse.
   */
  recorded_he: z.array(z.string().trim().min(1).max(300)).min(1).max(8).optional(),
  /**
   * Present when the completed-course history is unknown or only partly
   * known: the explicit assumption the answer/proposal rests on, and what
   * completing the information could change.
   */
  history_notice_he: boundedText.optional(),
  academic_decision: academicDecisionSummarySchema.optional(),
  context_update: conversationContextUpdateSchema.optional(),
  proposal_id: z.string().trim().min(1).max(256).optional(),
  proposal: conversationProposalSchema.optional(),
}).strict()

const unavailableResponseSchema = z.object({
  outcome: z.literal('assistant_unavailable'),
  message_he: boundedText,
  events: z.array(assistantUnavailableEventSchema).min(1).max(1),
}).strict()

export const conversationResponseSchema = z.discriminatedUnion('outcome', [
  availableResponseSchema,
  unavailableResponseSchema,
])

/**
 * A conversation is pinned to the board, academic status, and preferences
 * captured when it starts. These are normal server refusals, not malformed
 * assistant responses, so the client can explain the stale context and offer
 * a clean restart.
 */
export const conversationContextConflictResponseSchema = z.object({
  ok: z.literal(false),
  code: z.enum([
    'BOARD_VERSION_CONFLICT',
    'ACADEMIC_CONTEXT_CONFLICT',
    'ACADEMIC_CONTEXT_MISSING',
    'PREFERENCE_CONTEXT_CONFLICT',
  ]),
  message_he: boundedText,
  currentBoardVersion: z.string().trim().min(1).max(256).nullable().optional(),
}).strict()

/** What the page restores after a reload or on another device (GET /api/ai/conversation?program_id=…). */
export const planningSessionViewResponseSchema = z.object({
  ok: z.literal(true),
  /** false = persistent sessions are off: the page keeps its own transcript as before. */
  enabled: z.boolean(),
  /** Why sessions are off, for diagnostics only (never a secret): the flag, the store, or a read error. */
  reason: z.enum(['flag_off', 'store_unavailable', 'read_error']).optional(),
  /** With `reason`: the public Supabase project ref of this deployment's database, or null when its URL does not name one. */
  db_ref: z.string().max(40).nullable().optional(),
  /** With `reason`: which variable the planner storage reads (a name, never a value). */
  db_source: z.enum(['SYLLO_PLANNER_DATABASE_URL', 'DATABASE_URL']).nullable().optional(),
  session: z.object({
    turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(MAX_TEXT) }).strict()).max(MAX_TRANSCRIPT_TURNS),
    pending_question_he: z.string().max(400).nullable(),
    directions_he: z.array(z.string().max(80)).max(5),
    decisions_he: z.array(z.string().max(300)).max(8),
  }).strict().nullable(),
}).strict()
export type PlanningSessionViewResponse = z.infer<typeof planningSessionViewResponseSchema>

export type ConversationTurn = z.infer<typeof conversationTurnSchema>
export type ConversationRequest = z.infer<typeof conversationRequestSchema>
export type ConversationPreferenceProfile = PreferenceProfile
export type ConversationEvent = z.infer<typeof conversationEventSchema>
export type ConversationProposal = z.infer<typeof conversationProposalSchema>
export type ConversationResponse = z.infer<typeof conversationResponseSchema>
export type ConversationContextConflictResponse = z.infer<typeof conversationContextConflictResponseSchema>
