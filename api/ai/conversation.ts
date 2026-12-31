import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  MAX_CONVERSATION_EVENTS,
  conversationRequestSchema,
  type AssistantLocale,
  type ConversationEvent,
  type ConversationProposal,
} from '../../shared/planner/conversation-wire';
import type { Model } from '@openai/agents';
import { openMeteredOperation, sendMeterRefusal } from './metering';
import { handleFutureResultDraft, type ResultAccess } from './durable_terminal_result_draft';
import type { OperationUsage } from './credits';
import { PlanningSession } from './agent/session';
import {
  agentModelName,
  runPlannerAgent,
  type PlannerAgentDeps,
  type PlannerAgentInput,
  type PlannerAgentResult,
} from './agent/planner_agent';
import { candidateIdentity } from './postgres/postgres_authoritative_apply_store';
import { storedDistributionPolicy } from './planner_policy_context';
import { selectCandidate } from './candidate_set';
import { alternativesInWindow, buildPlanAlternatives, constraintFingerprint as planConstraintFingerprint, type PlanAlternative } from './plan_alternatives';
import { GATEWAY_CATEGORY_ID, gatewayAssessmentNoteHe } from './gateway_assessment';
import { existingLoadBasis, workloadOf as augmentedWorkloadOf } from './workload';
import { planAxisScores, axisWeightsFromObjectives, type PlanAxisScores } from './plan_axis_scores';
import { axisProfileOf } from './course_evidence_scoring';
import {
  clarifyForAcademicDecision,
  extractClarificationContext,
  hasCriticalMissingInput,
  resolveHardExcludedCourseIds,
} from './academic_decision_runtime';
import {
  runAcademicDecisionAgent as runAcademicDecisionAgentDefault,
  type AcademicDecisionAgentRun,
} from './academic_decision_integration';
import { withCommittedColumns, type BuildModelOptions } from './planner_model';
import { PROPOSAL_TTL_MS, newProposalId, toReceipt, type ProposalRecord, type ProposalStore } from './proposal_store';
import {
  getAcademicContextStore,
  getBoardRepository,
  getPlannerSessionStore,
  sessionDatabaseDiagnostics,
  getProposalStore,
  plannerStorageErrorCode,
  preferenceDigest,
  academicStatusDigest,
} from './apply_runtime';
import { resolveRequestOwner } from './auth_session';
import type { CommittedBoard } from './board_repository';
import type { AcademicContextRecord } from './academic_context_store';
import type { AcademicContextStore } from './academic_context_store';
import { loadLocalBoardJson } from './board_loader';
import { completedCategoryCountsFromContext, completedCourseIdsFromContext, identifiedCourseIdsFromContext, recomputeRequirements } from './requirements_recompute';
import { degreeHours } from './planner_goals';
import type { PreferenceProfile } from './preference_model';
import { applyConversationClarificationAnswers, withCompletedCredit } from './conversation_clarification';
import { DeterministicProposalExplanationCapability } from './proposal_explanation';
import { DeterministicCandidateDecisionCapability } from './candidate_decision';
import { loadBoardWithAddedSemesters } from './student_semesters';
import { agentTranscript, finishSessionTurn, plannerSessionsEnabled, sessionView, startSessionTurn, type TurnStart } from './planning_session_service';
import { recordedContextLinesHe, unknownHistoryNoticeHe, type ContextSnapshot } from './context_transparency';
import type { PlannerSessionStore } from './planner_session_store';

type AgentModelConfig = { model: string | Model; name: string };

/** The OpenAI Agents SDK co-pilot needs an OpenAI key; without one the assistant is unavailable. */
function defaultResolveModel(): AgentModelConfig | null {
  if (!(process.env.OPENAI_API_KEY ?? '').trim()) return null;
  const name = agentModelName();
  return { model: name, name };
}

type ConversationEndpointDeps = {
  resolveModel?: () => AgentModelConfig | null;
  openMeter?: typeof openMeteredOperation;
  /** Review-only read access; never provided by the default deployed handler. */
  futureResultAccess?: ResultAccess;
  loadBoard?: (ownerId: string, programId: string) => Promise<CommittedBoard | null>;
  loadAcademicContext?: (ownerId: string, programId: string) => Promise<AcademicContextRecord | null>;
  loadProgramBoard?: (programId: string) => unknown | null;
  runAgent?: (input: PlannerAgentInput, deps: PlannerAgentDeps) => Promise<PlannerAgentResult>;
  runAcademicDecisionAgent?: (
    input: Parameters<typeof runAcademicDecisionAgentDefault>[0],
  ) => Promise<AcademicDecisionAgentRun>;
  putProposal?: ProposalStore['put'];
  putAcademicContext?: AcademicContextStore['put'];
  /** Persistent planning sessions; defaults to the configured store when AI_PLANNER_SESSIONS=true. */
  sessionStore?: PlannerSessionStore | null;
  /** Who is asking (tests inject an account owner). */
  resolveOwner?: typeof resolveRequestOwner;
};

const unavailable = (locale: AssistantLocale = 'he') => ({
  outcome: 'assistant_unavailable' as const,
  message_he: locale === 'en' ? 'The academic assistant is unavailable right now.' : 'העוזר האקדמי אינו זמין כרגע.',
  // No extra fields: the client's wire schema is strict, and an unknown key turns
  // this typed notice into a generic "send failed" error.
  events: [{ type: 'assistant_unavailable' as const, message_he: locale === 'en' ? 'The academic assistant is unavailable right now.' : 'העוזר האקדמי אינו זמין כרגע.' }],
});

const CLARIFICATION_QUESTIONS_HE: Record<string, string> = {
  completed_courses: 'אילו קורסים כבר השלמת? אפשר לציין שמות או מספרי קורסים.',
  excluded_courses: 'האם יש קורסים שתרצה או תרצי להימנע מהם בתכנון?',
  current_courses: 'אילו קורסים את או אתה לומד/ת עכשיו?',
  max_weekly_hours: 'מהי מגבלת השעות השבועית שנוח לך ללמוד?',
  track_or_focus: 'באיזה מסלול או תחום מיקוד את או אתה מתכנן/ת להתמקד?',
};

/** The question for the first CRITICAL missing input (questions align 1:1 with missingInputs). */
function firstCriticalQuestion<Q>(clarification: { missingInputs: Array<{ critical: boolean }>; questions: Q[] }): Q | undefined {
  const index = clarification.missingInputs.findIndex((input) => input.critical);
  return index >= 0 ? clarification.questions[index] : clarification.questions[0];
}

function clarificationEvent(question: { id: string; question: string; options?: Array<{ label: string }> }, locale: AssistantLocale = 'he') {
  return {
    type: 'clarification' as const,
    question_id: question.id as 'completed_courses' | 'current_courses' | 'excluded_courses' | 'max_weekly_hours' | 'track_or_focus',
    answer_type: question.id === 'max_weekly_hours' ? 'number' as const
      : question.id === 'track_or_focus' ? 'text' as const : 'course_id_list' as const,
    question_he: locale === 'en' ? question.question : CLARIFICATION_QUESTIONS_HE[question.id] ?? question.question,
    ...(question.options?.length
      ? { options_he: question.options.map((option) => option.label) }
      : {}),
  };
}

function completedIdsOf(personalStatus: Record<string, unknown>): string[] {
  const completed = Array.isArray(personalStatus.completed) ? personalStatus.completed : [];
  return completed
    .map((course) => typeof course === 'string' ? course : (course as { course_id?: unknown })?.course_id)
    .filter((id): id is string => typeof id === 'string');
}

/**
 * Fits a turn's events into the wire limit. A long run makes dozens of tool calls,
 * each reporting started + finished; the live stream already showed the "started"
 * lines, so the final body keeps finished steps, and if still too many, every
 * non-tool event plus the latest steps.
 */
export function boundEvents<E extends ConversationEvent>(events: readonly E[]): E[] {
  const finished = events.filter((event) => !(event.type === 'tool_status' && event.status === 'started'));
  if (finished.length <= MAX_CONVERSATION_EVENTS) return finished;
  const otherCount = finished.filter((event) => event.type !== 'tool_status').length;
  let toolBudget = Math.max(0, MAX_CONVERSATION_EVENTS - otherCount);
  const kept: E[] = [];
  for (let i = finished.length - 1; i >= 0; i -= 1) {
    const event = finished[i];
    if (event.type !== 'tool_status') kept.push(event);
    else if (toolBudget > 0) { kept.push(event); toolBudget -= 1; }
  }
  return kept.reverse().slice(-MAX_CONVERSATION_EVENTS);
}

/** A status/json pair that writes the final NDJSON line of a streamed turn. */
function ndjsonResult(res: VercelResponse): Pick<VercelResponse, 'status' | 'json'> {
  let status = 200;
  const result = {
    status(code: number) { status = code; return result; },
    json(body: unknown) {
      res.write(`${JSON.stringify({ type: 'result', status, body })}\n`);
      res.end();
      return result;
    },
  };
  return result as unknown as Pick<VercelResponse, 'status' | 'json'>;
}

export function createConversationHandler(deps: ConversationEndpointDeps = {}) {
  const resolveModel = deps.resolveModel ?? defaultResolveModel;
  const loadBoard = deps.loadBoard ?? ((ownerId, programId) => loadBoardWithAddedSemesters(getBoardRepository(), ownerId, programId));
  const loadAcademicContext = deps.loadAcademicContext
    ?? ((ownerId, programId) => getAcademicContextStore().load(ownerId, programId));
  const loadProgramBoard = deps.loadProgramBoard ?? loadLocalBoardJson;
  const runAgent = deps.runAgent ?? runPlannerAgent;
  const openMeter = deps.openMeter ?? openMeteredOperation;
  const runAcademicDecisionAgent = deps.runAcademicDecisionAgent ?? runAcademicDecisionAgentDefault;
  const putProposal = deps.putProposal ?? ((record: ProposalRecord) => getProposalStore().put(record));
  const putAcademicContext = deps.putAcademicContext ?? ((input: Parameters<AcademicContextStore['put']>[0]) => getAcademicContextStore().put(input));
  const resolveOwner = deps.resolveOwner ?? resolveRequestOwner;
  const sessionStoreFor = (): PlannerSessionStore | null => {
    if (deps.sessionStore !== undefined) return deps.sessionStore;
    if (!plannerSessionsEnabled()) return null;
    try { return getPlannerSessionStore(); } catch { return null; }
  };
  return async function conversationHandler(req: VercelRequest, res: VercelResponse): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    // Continuing a conversation: the page asks for its session on load, and clears it on "new conversation".
    // Neither runs a model, so neither costs credits.
    if (req.method === 'GET' && await handleFutureResultDraft(req,res,'conversation',deps.futureResultAccess)) return;
    if (req.method === 'GET' || req.method === 'DELETE') {
      const programId = String(((req.query as Record<string, unknown> | undefined)?.program_id) ?? '').trim();
      if (!programId || programId.length > 128) {
        res.status(400).json({ ok: false, code: 'INVALID_REQUEST', message_he: 'בקשת השיחה אינה תקינה.' });
        return;
      }
      const store = sessionStoreFor();
      try {
        const owner = await resolveOwner(req as unknown as { headers?: Record<string, string | string[] | undefined> }, res);
        if (req.method === 'DELETE') {
          if (store) await store.delete(owner.ownerId, programId);
          res.status(200).json({ ok: true });
          return;
        }
        const stored = store ? await store.load(owner.ownerId, programId) : null;
        // When off, say why (diagnostics only): a switched-off flag and an unreachable store look the same to a student.
        const reason = store ? undefined : deps.sessionStore === null || (deps.sessionStore === undefined && !plannerSessionsEnabled()) ? 'flag_off' : 'store_unavailable';
        res.status(200).json({ ok: true, enabled: store !== null, ...(reason ? { reason, db_ref: sessionDatabaseDiagnostics().ref, db_source: sessionDatabaseDiagnostics().source } : {}), session: stored ? sessionView(stored.state) : null });
      } catch (error) {
        console.error('[ai/conversation] session view failed:', error instanceof Error ? error.message : String(error));
        // Memory is a convenience: an unavailable store reads as "no session", never as an error.
        res.status(200).json({ ok: true, enabled: false, reason: 'read_error', db_ref: sessionDatabaseDiagnostics().ref, db_source: sessionDatabaseDiagnostics().source, session: null });
      }
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', message_he: 'שיטה לא נתמכת.' });
      return;
    }

    const parsed = conversationRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, code: 'INVALID_REQUEST', message_he: 'בקשת השיחה אינה תקינה.' });
      return;
    }

    if (await handleFutureResultDraft(req,res,'conversation',deps.futureResultAccess,parsed.data)) return;
    const locale = parsed.data.locale ?? 'he';
    const t = (he: string, en: string) => locale === 'en' ? en : he;
    const modelConfig = resolveModel();
    if (!modelConfig) {
      res.status(503).json(unavailable(locale));
      return;
    }

    // Every reply is metered: sign-in required, 1 purchased credit per delivered reply.
    const meter = await openMeter(req as unknown as { headers?: Record<string, string | string[] | undefined> }, res, {
      endpoint: 'conversation', model: modelConfig.name,
    });
    if ('refused' in meter) {
      sendMeterRefusal(res, meter.refused);
      return;
    }

    // NDJSON streaming (opt-in via Accept): tool events are buffered until the
    // first reply text is charged, and the usual JSON body arrives as the final
    // {"type":"result","status","body"} line. Earlier errors stay plain JSON.
    const streaming = String(req.headers?.accept ?? '').includes('application/x-ndjson');
    const writeLine = (line: unknown) => res.write(`${JSON.stringify(line)}\n`);
    const pendingEvents: unknown[] = [];
    let out: Pick<VercelResponse, 'status' | 'json'> = res;
    // Charged only when a real agent reply reached the student (answered, or streamed).
    let billable: OperationUsage | null = null;
    let replied = false;
    let streamedText = false;
    let meteringFailed = false;
    // A reply is charged BEFORE it is written: the student never holds an unbilled answer.
    const reply = async (body: unknown) => {
      if (billable && !streamedText) {
        try { await meter.deliver(billable); }
        catch (error) { meteringFailed = true; throw error; }
      }
      replied = true;
      out.status(200).json(body);
    };
    try {
      const owner = await resolveOwner(req as unknown as { headers?: Record<string, string | string[] | undefined> }, res);
      // The co-pilot always reads the LIVE committed board: board edits mid-conversation are
      // context, not a conflict. Safety lives at apply time — every proposal records the
      // version it was built on (baseBoardVersion) and apply-plan rejects it if the board moved.
      const board = await loadBoard(owner.ownerId, parsed.data.program_id);
      const currentBoardVersion = board?.version ?? null;
      const academicContext = await loadAcademicContext(owner.ownerId, parsed.data.program_id);
      if (!academicContext || academicContext.digest !== parsed.data.academic_status_digest) {
        res.status(409).json({
          ok: false,
          code: academicContext ? 'ACADEMIC_CONTEXT_CONFLICT' : 'ACADEMIC_CONTEXT_MISSING',
          message_he: t('הסטטוס האקדמי השתנה או אינו זמין. יש לרענן אותו לפני המשך השיחה.', 'Academic status changed or is unavailable. Refresh it before continuing.'),
        });
        return;
      }
      if (preferenceDigest(academicContext.preferences) !== parsed.data.preference_digest) {
        res.status(409).json({
          ok: false,
          code: 'PREFERENCE_CONTEXT_CONFLICT',
          message_he: t('העדפות התכנון השתנו. יש לרענן אותן לפני המשך השיחה.', 'Planning preferences changed. Refresh them before continuing.'),
        });
        return;
      }
      const programBoard = loadProgramBoard(parsed.data.program_id);
      if (!programBoard) {
        res.status(503).json({
          ok: false,
          code: 'NO_PROGRAM_UNIVERSE',
          message_he: t('נתוני התוכנית הסמכותיים אינם זמינים כרגע.', 'Authoritative program data is currently unavailable.'),
        });
        return;
      }

      let context = (academicContext.planContext ?? {}) as Record<string, unknown>;
      let preferences = (academicContext.preferences ?? {}) as Record<string, unknown>;
      let personalStatus = (context.personal_status ?? academicContext.personalStatus ?? {}) as Record<string, unknown>;
      let contextUpdate: {
        academic_status_digest: string;
        preference_digest: string;
      } | undefined;
      // What the student had saved before this turn: the baseline for the
      // "נרשם: …" receipts, so a save during the turn is never silent.
      const cloneSnapshot = (value: unknown) => JSON.parse(JSON.stringify(value ?? {})) as Record<string, unknown>;
      const contextBeforeTurn: ContextSnapshot = {
        personalStatus: cloneSnapshot(personalStatus),
        preferences: cloneSnapshot(preferences),
        planContext: cloneSnapshot(context),
      };

      if (parsed.data.clarification_answers?.length) {
        const merged = applyConversationClarificationAnswers({
          programId: parsed.data.program_id,
          planContext: context,
          personalStatus,
          preferences,
          answers: parsed.data.clarification_answers.map((answer) => ({
            questionId: answer.question_id,
            value: answer.value,
          })),
        });
        if (merged.invalidAnswers.length > 0) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_CLARIFICATION_ANSWER',
            message_he: t('תשובת ההבהרה אינה תואמת לשאלה שנשאלה.', 'The clarification answer does not match the question.'),
          });
          return;
        }
        if (merged.changed) {
          // Completed courses carry their degree credit (Years 1–2 are not on the board).
          const answeredCompleted = parsed.data.clarification_answers.some((answer) => answer.question_id === 'completed_courses');
          const mergedPlanContext = answeredCompleted
            ? withCompletedCredit(merged.planContext, parsed.data.program_id, programBoard, completedIdsOf(personalStatus))
            : merged.planContext;
          await putAcademicContext({
            ownerId: owner.ownerId,
            programId: parsed.data.program_id,
            digest: merged.academicStatusDigest,
            personalStatus: merged.personalStatus,
            planContext: mergedPlanContext,
            preferences: merged.preferences,
          });
          context = mergedPlanContext;
          personalStatus = merged.personalStatus;
          preferences = merged.preferences;
          contextUpdate = {
            academic_status_digest: merged.academicStatusDigest,
            preference_digest: merged.preferenceDigest,
          };
        }
      }

      let effectiveAcademicStatusDigest = contextUpdate?.academic_status_digest ?? academicContext.digest;
      const contextWithStatus = context.personal_status ? context : { ...context, personal_status: personalStatus };
      const completedCourseIds = Array.isArray(personalStatus.completed)
        ? personalStatus.completed
          .map((course) => typeof course === 'string' ? course : (course as { course_id?: unknown })?.course_id)
          .filter((courseId): courseId is string => typeof courseId === 'string' && courseId.trim().length > 0)
        : [];
      const currentCourseIds = Array.isArray(personalStatus.currently_taking)
        ? personalStatus.currently_taking
          .map((course) => typeof course === 'string' ? course : (course as { course_id?: unknown })?.course_id)
          .filter((courseId): courseId is string => typeof courseId === 'string' && courseId.trim().length > 0)
        : [];
      const clarificationContext = extractClarificationContext(contextWithStatus, preferences, undefined);
      let clarification = await clarifyForAcademicDecision(clarificationContext);
      const committedContext = board
        ? {
            ...context,
            semesters: board.semesters.map((semester) => ({
              id: semester.semesterId,
              courses: semester.courseIds.map((course_id) => ({ course_id })),
            })),
          }
        : context;
      const sessionStore = sessionStoreFor();
      const boardSnapshot = {
        version: board?.version ?? null,
        semesters: (board?.semesters ?? []).map((semester) => ({ semesterId: semester.semesterId, courseIds: semester.courseIds })),
      };
      const sessionStart: TurnStart = await startSessionTurn({ store: sessionStore, ownerId: owner.ownerId, programId: parsed.data.program_id, board: boardSnapshot });
      const session = new PlanningSession({
        ...(sessionStart.state ? { restoredSession: sessionStart.state, droppedDraftChanges: sessionStart.dropped } : {}),
        programId: parsed.data.program_id,
        programBoard,
        currentDegreeYear: parsed.data.current_degree_year ?? null,
        // The model must see the student's completed courses even when the stored
        // plan context keeps them only in personal status.
        planContext: withCommittedColumns(programBoard, contextWithStatus, board?.semesters.map((semester) => semester.semesterId)),
        committedContext,
        preferences,
        clarification,
      });
      const latestUserText = [...parsed.data.transcript].reverse().find((turn) => turn.role === 'user')?.text ?? '';
      /** Keep the conversation's memory before the reply goes out; never fails the reply. */
      const remember = (assistantText: string) => finishSessionTurn({
        store: sessionStore, ownerId: owner.ownerId, programId: parsed.data.program_id, start: sessionStart,
        session, userText: latestUserText, assistantText, board: boardSnapshot,
      });
      const profileBeforeTurn = cloneSnapshot(session.planning.profile);
      /**
       * Transparency fields for the final reply body (streaming is untouched:
       * they ride the same result line as context_update). Receipts name what
       * this turn saved; the history notice states the assumption a plan
       * rests on while the completed-course history is unknown/partial.
       */
      const transparencyFields = () => {
        const effectivePersonal = session.academicStatusChanged
          ? ((session.input.planContext.personal_status ?? {}) as Record<string, unknown>)
          : personalStatus;
        const recorded = recordedContextLinesHe(
          { ...contextBeforeTurn, profile: profileBeforeTurn },
          {
            personalStatus: effectivePersonal,
            preferences: session.preferences,
            planContext: session.academicStatusChanged ? session.input.planContext : context,
            profile: session.planning.profile as unknown as Record<string, unknown>,
          },
          locale,
        );
        const historyNotice = unknownHistoryNoticeHe(effectivePersonal, locale);
        return {
          ...(recorded.length ? { recorded_he: recorded } : {}),
          ...(historyNotice ? { history_notice_he: historyNotice } : {}),
        };
      };

      if (streaming) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.status(200);
        out = ndjsonResult(res);
        session.onEvent = (event) => {
          if (streamedText) writeLine({ type: 'event', event });
          else pendingEvents.push(event);
        };
      }
      const agent = await runAgent(
        {
          transcript: agentTranscript(sessionStart.state, parsed.data.transcript),
          locale,
          session,
          // The HTTP schema has already validated this exact shape. Keep the
          // domain boundary explicit because the remote Zod version infers
          // `z.any()` object properties more narrowly than the local build.
          preferenceProfile: parsed.data.preference_profile as PreferenceProfile | undefined,
        },
        {
          model: modelConfig.model,
          ...(streaming ? { onTextDelta: async (text: string) => {
            if (!streamedText) {
              try { await meter.deliver(); }
              catch (error) { meteringFailed = true; throw error; }
              streamedText = true;
              for (const event of pendingEvents) writeLine({ type: 'event', event });
              pendingEvents.length = 0;
            }
            writeLine({ type: 'text_delta', text });
          } } : {}),
        },
      );

      if (agent.outcome === 'assistant_unavailable') {
        out.status(503).json(unavailable(locale));
        return;
      }
      billable = agent.usage ?? null;
      if (streamedText && billable && meter.recordUsage) await meter.recordUsage(billable).catch((error) => {
        console.error('[ai/conversation] usage recording failed:', error instanceof Error ? error.message : String(error));
      });

      // Preferences the agent recorded are persisted, so apply-time validation
      // (and the next turn) builds the same constraint model.
      const persistSessionPreferences = async () => {
        preferences = session.preferences;
        if (session.academicStatusChanged) {
          context = session.input.planContext;
          personalStatus = (context.personal_status ?? {}) as Record<string, unknown>;
          effectiveAcademicStatusDigest = academicStatusDigest(personalStatus);
        }
        await putAcademicContext({
          ownerId: owner.ownerId,
          programId: parsed.data.program_id,
          digest: effectiveAcademicStatusDigest,
          personalStatus,
          planContext: context,
          preferences,
        });
        contextUpdate = {
          academic_status_digest: effectiveAcademicStatusDigest,
          preference_digest: preferenceDigest(preferences),
        };
      };
      // A fallback question asked by the gates below counts toward the
      // leave-out limit exactly like the agent's own ask_student.
      const askedByGate = async (question: { id: string } | undefined) => {
        if (question?.id !== 'excluded_courses') return;
        session.recordAsked('excluded_courses');
        await persistSessionPreferences();
      };
      if (session.preferencesChanged || session.academicStatusChanged) {
        await persistSessionPreferences();
        // Answers recorded this turn (e.g. no courses to leave out) count for the gate below.
        clarification = await clarifyForAcademicDecision(extractClarificationContext(
          session.input.planContext, preferences, undefined));
      }
      const model = session.model;
      const buildModelOptions: BuildModelOptions = {
        completedCourseIds,
        currentlyPlannedCourseIds: currentCourseIds,
        disallowedCourseIds: resolveHardExcludedCourseIds(preferences as { disallowed_course_ids?: string[]; strongly_avoided_course_ids?: string[] }),
        maxHoursPerSemester: typeof preferences.max_weekly_hours === 'number' ? preferences.max_weekly_hours : undefined,
      };
      if (agent.outcome === 'proposal' && hasCriticalMissingInput(clarification)) {
        const question = firstCriticalQuestion(clarification);
        await askedByGate(question);
        const events = boundEvents(question
          ? [...agent.events, clarificationEvent(question, locale)]
          : agent.events);
        await remember(agent.messageHe);
        await reply({
          outcome: 'clarification_required',
          message_he: t('לפני בניית חלופות אני צריך להשלים כמה פרטים אקדמיים חשובים.', 'Before building alternatives, I need a few important academic details.'),
          events,
          next_action: 'ask',
          ...(contextUpdate ? { context_update: contextUpdate } : {}),
          ...transparencyFields(),
          academic_decision: {
            engine: 'AcademicDecisionAgent',
            ready_to_plan: false,
            planned: false,
            clarification_required: true,
          },
        });
        return;
      }

      let academicDecision: AcademicDecisionAgentRun | null = null;
      if (agent.outcome === 'proposal') {
        academicDecision = await runAcademicDecisionAgent({
          programId: parsed.data.program_id,
          board: programBoard as Record<string, unknown>,
          // A partial plan is judged apart from the committed course it could not touch.
          model: agent.unresolvedConflictsHe?.length ? session.searchModel() : model,
          finalState: agent.draftPlan,
          clarification,
          buildModelOptions,
          currentCourseIds,
        });
        const readyToPlan = academicDecision.orchestration.engine === 'AcademicDecisionAgent'
          && academicDecision.orchestration.planned
          && !academicDecision.structuredClarification.applyBlocked;
        if (!readyToPlan) {
          const question = firstCriticalQuestion(academicDecision.clarification);
          await askedByGate(question);
          const events = boundEvents(question
            ? [...agent.events, clarificationEvent(question, locale)]
            : agent.events);
          await remember(agent.messageHe);
          await reply({
            outcome: 'clarification_required',
            message_he: t('הטיוטה מוכנה לבדיקה, אבל חסר עדיין מידע שמונע הצעה סופית.', 'The draft is ready to review, but some missing information still prevents a final proposal.'),
            events,
            next_action: 'ask',
            ...(contextUpdate ? { context_update: contextUpdate } : {}),
            ...transparencyFields(),
            academic_decision: {
              engine: academicDecision.orchestration.engine,
              ready_to_plan: false,
              planned: academicDecision.orchestration.planned,
              clarification_required: true,
            },
          });
          return;
        }
      }

      const messageHe = agent.messageHe.trim().slice(0, 4_000);
      const partialPlan = agent.outcome === 'proposal' && Boolean(agent.unresolvedConflictsHe?.length);
      if (agent.outcome !== 'proposal' || (!agent.validation.valid && !partialPlan)) {
        await remember(messageHe);
        await reply({
          outcome: 'conversation',
          message_he: messageHe,
          events: boundEvents(agent.events),
          next_action: agent.outcome === 'conversation' ? agent.nextAction : undefined,
          ...(contextUpdate ? { context_update: contextUpdate } : {}),
          ...transparencyFields(),
        });
        return;
      }

      const explanation = new DeterministicProposalExplanationCapability().explain({
        validation: agent.validation,
      });

      const proposalId = newProposalId();
      const profileVersion = parsed.data.preference_profile?.version
        ?? Number(preferences.profile_version ?? preferences.version ?? 0);
      const snapshotId = `conversation_${currentBoardVersion ?? 'empty'}`;
      // Same fingerprint the apply path recomputes (authoritative_candidate_validation.ts),
      // so a stored candidate passes the apply-time constraint check.
      const distributionPolicy = storedDistributionPolicy(preferences);
      const fingerprint = planConstraintFingerprint({
        model,
        completedCourseIds: [...model.completedCourseIds],
        ...(distributionPolicy ? { distributionPolicy } : {}),
        profileVersion,
      });
      const agentSemesters = Object.entries(agent.draftPlan.semesters)
        .map(([semesterId, courseIds]) => ({ semesterId, courseIds: [...courseIds] }));
      const agentIdentity = candidateIdentity(agentSemesters);
      // Build a lookup of committed courses by semester so we can add back unmanaged
      // (completed + unknown) courses that planContextToState() excluded from the plan
      // state. Without this, those courses appear falsely as "removed" in the proposal UI
      // and would be genuinely deleted from the board on apply.
      const committedBySemester = new Map<string, string[]>();
      const committedSems = (committedContext.semesters ?? []) as Array<{ id?: unknown; courses?: Array<{ course_id?: unknown }> }>;
      for (const sem of committedSems) {
        if (typeof sem?.id === 'string') {
          committedBySemester.set(
            sem.id,
            (sem.courses ?? []).map((c) => c.course_id).filter((id): id is string => typeof id === 'string'),
          );
        }
      }
      const isUnmanaged = (id: string) => model.completedCourseIds.has(id) || !model.profiles.has(id);
      // Augment plan semesters with any unmanaged committed courses so the proposal semesters
      // fully cover the committed board. Workload and identity still use agentSemesters (plan-only).
      const augmentSemesters = (
        sems: Array<{ semester_id: string; course_ids: string[] }>,
      ): Array<{ semester_id: string; course_ids: string[] }> =>
        sems.map(({ semester_id, course_ids }) => {
          const inPlan = new Set(course_ids);
          const unmanaged = (committedBySemester.get(semester_id) ?? [])
            .filter((id) => !inPlan.has(id) && isUnmanaged(id));
          return { semester_id, course_ids: unmanaged.length ? [...course_ids, ...unmanaged] : course_ids };
        });
      // Plan-only semesters per candidate (before augmentSemesters re-adds unmanaged
      // committed courses for board preservation). Preview numbers — semester loads
      // and degree hours — are computed from these, on the same basis the planner
      // engine validates (worker semesterLoads / degreeHours): a completed course
      // re-added to the wire board must not inflate a future semester's load, and
      // its hours already sit in priorHours, so counting it again in the preview
      // total double-counts it against the degree quota.
      const planOnlyByCandidate = new Map<string, Array<{ semester_id: string; course_ids: string[] }>>();
      const hoursFor = (courseId: string) => model.profiles.get(courseId)?.hours ?? 0;
      // One augmented-board basis for every displayed load (workload.ts): existing
      // placements that survive the proposal still load their semester, and a
      // course without known hours marks the load partial instead of counting 0.
      const existingBasisFor = (semesters: Array<{ semesterId: string; courseIds: string[] }>) =>
        existingLoadBasis(committedBySemester, new Set(semesters.map((semester) => semester.semesterId)), {
          isCompleted: (courseId) => model.completedCourseIds.has(courseId),
          isManaged: (courseId) => model.profiles.has(courseId),
        });
      const workloadWire = (semesters: Array<{ semesterId: string; courseIds: string[] }>) => {
        const workload = augmentedWorkloadOf(semesters, (id) => model.profiles.get(id)?.hours ?? null, existingBasisFor(semesters));
        return {
          peak_hours: workload.peakHours,
          total_hours: workload.totalHours,
          active_periods: workload.activePeriods,
          ...(workload.partial ? { partial: true, unknown_course_ids: workload.unknownCourseIds } : {}),
        };
      };
      const axisWire = (axis: PlanAxisScores) => ({
        grade: {
          value: axis.grade.value,
          graded_hours: axis.grade.gradedHours,
          total_hours: axis.grade.totalHours,
          courses_with_data: axis.grade.coursesWithData,
          courses_total: axis.grade.coursesTotal,
        },
        market: axis.market,
      });
      // The plan the student discussed with the agent is the recommendation.
      const agentAlternative: ConversationProposal['alternatives'][number] = {
        candidate_id: `${proposalId}_candidate_1`,
        normalized_identity: agentIdentity,
        recommended: true,
        applyable: true,
        semesters: augmentSemesters(agentSemesters.map((semester) => ({
          semester_id: semester.semesterId,
          course_ids: [...semester.courseIds],
        }))),
        constraint_fingerprint: fingerprint,
        profile_version: profileVersion,
        snapshot_id: snapshotId,
        non_dominated: true,
        composed_utility: 0,
        objective_scores: [],
        label_he: t('הצעת העוזר', 'Assistant recommendation'),
        // Truthful grade-emphasis note: only when the stated weight actually
        // changed the candidate order in the agent's last build_plan search.
        differences_he: [
          ...(session.candidateSet?.axisRanking?.orderChangedByGrade
            ? [t('דורגה ראשונה גם כי ביקשת דגש על ממוצע הציונים', 'Ranked first partly because you emphasized grade average')]
            : []),
          ...(session.candidateSet?.axisRanking?.orderChangedByMarket
            ? [t('דורגה ראשונה גם כי ביקשת דגש על ביקוש בשוק העבודה (הערכה כיוונית — לא נתון שכר/משרות מדויק)', 'Ranked first partly because you emphasized labor-market demand (directional estimate, not exact salary/job data)')]
            : []),
          // שער רוח assessment note on the recommended card: verified paper
          // preference explained; unknown = "אין נתון הערכה", never guessed.
          ...(() => {
            const gatewayText = gatewayAssessmentNoteHe(
              [...new Set(agentSemesters.flatMap((s) => s.courseIds))]
                .map((id) => model.profiles.get(id))
                .filter((p) => p?.category_id === GATEWAY_CATEGORY_ID)
                .map((p) => ({ nameHe: p!.name_he ?? p!.course_id, courseId: p!.course_id, type: p!.gateway_assessment_type })),
              model.gatewayAssessmentTypes, locale,
            );
            return gatewayText ? [gatewayText] : [];
          })(),
        ],
        workload: workloadWire(agentSemesters),
        axis_scores: axisWire(planAxisScores(agentSemesters, (id) => axisProfileOf(model.profiles.get(id)))),
      };
      planOnlyByCandidate.set(agentAlternative.candidate_id, agentSemesters.map((semester) => ({
        semester_id: semester.semesterId, course_ids: [...semester.courseIds],
      })));
      let wireAlternatives: ConversationProposal['alternatives'] = [agentAlternative];
      try {
        // Planner alternatives from the agent's last build_plan search, offered
        // as extra (never recommended) options.
        const candidateSet = session.candidateSet;
        const selected = candidateSet && selectCandidate(candidateSet);
        if (candidateSet && selected) {
          // Hard window filter on EVERY alternative before exposure: one that
          // places a new course in the current/past semester or outside the
          // requested years is dropped, never shown as-is (ב׳/ג׳ included).
          const exposed = alternativesInWindow(buildPlanAlternatives({
            candidates: candidateSet.candidates,
            selectedId: selected.id,
            model,
            constraintFingerprint: fingerprint,
            snapshotId,
            profileVersion,
            objectiveIds: [],
            existingBySemester: existingBasisFor(agentSemesters),
            axisWeights: axisWeightsFromObjectives(session.planning.profile.objectives),
            locale,
          }), session.alternativeWindow());
          const extras = exposed
            .map((alternative: PlanAlternative) => {
              const semesters = alternative.semesters.map((semester) => ({
                semesterId: semester.semesterId, courseIds: [...semester.courseIds],
              }));
              planOnlyByCandidate.set(alternative.candidateId, semesters.map((semester) => ({
                semester_id: semester.semesterId, course_ids: [...semester.courseIds],
              })));
              return {
                candidate_id: alternative.candidateId,
                normalized_identity: candidateIdentity(semesters),
                recommended: false,
                applyable: alternative.applyable,
                semesters: augmentSemesters(semesters.map((semester) => ({
                  semester_id: semester.semesterId,
                  course_ids: semester.courseIds,
                }))),
                constraint_fingerprint: alternative.constraintFingerprint,
                profile_version: alternative.profileVersion,
                snapshot_id: alternative.snapshotId,
                non_dominated: alternative.nonDominated,
                composed_utility: alternative.composedUtility,
                objective_scores: alternative.objectiveScores.map((score) => ({
                  objective_id: score.objectiveId,
                  normalized: score.normalized,
                })),
                label_he: alternative.labelHe,
                differences_he: [...alternative.differencesHe],
                differences: alternative.differences.map((d) => ({
                  kind: d.kind,
                  text_he: d.textHe,
                  ...(d.courseIds ? { course_ids: [...d.courseIds] } : {}),
                })),
                workload: {
                  peak_hours: alternative.workload.peakHours,
                  total_hours: alternative.workload.totalHours,
                  active_periods: alternative.workload.activePeriods,
                  ...(alternative.workload.partial
                    ? { partial: true, unknown_course_ids: alternative.workload.unknownCourseIds }
                    : {}),
                },
                axis_scores: axisWire(alternative.axisScores),
              };
            })
            .filter((alternative) => alternative.normalized_identity !== agentIdentity)
            .slice(0, 2);
          wireAlternatives = [agentAlternative, ...extras];
        }
      } catch {
        // Planner alternatives are optional; the agent's validated draft stands alone.
      }
      // Each alternative carries the degree requirements it would leave the student with, so the board
      // preview shows real progress instead of the base board's numbers.
      wireAlternatives = wireAlternatives.map((alternative) => {
        const requirements = recomputeRequirements(programBoard, alternative.semesters.map((semester) => ({
          semesterId: semester.semester_id, courseIds: semester.course_ids,
        })), completedCategoryCountsFromContext(context), identifiedCourseIdsFromContext(context), completedCourseIdsFromContext(context));
        // Per-semester load and the server's cap verdicts (the student's own cap and the hard
        // cap), from the plan-only semesters — the same basis validate_plan reports. The
        // augmented wire semesters also carry unmanaged committed courses (completed /
        // unknown) that are not taken in that semester and must not inflate its load.
        const planOnly = planOnlyByCandidate.get(alternative.candidate_id) ?? alternative.semesters;
        const semesterLoads = planOnly.map((semester) => {
          const hours = [...new Set(semester.course_ids)].reduce((sum, courseId) => sum + hoursFor(courseId), 0);
          return {
            semester_id: semester.semester_id, hours,
            over_user_cap: hours > model.maxHoursPerSemester, over_hard_cap: hours > model.hardCap,
          };
        });
        // The degree total exactly as the engine validated it (prior + in-progress +
        // placed, annual/count-once deduplicated). The preview badge shows THIS number
        // instead of re-deriving a total from the augmented board plus entered prior
        // hours, which double-counted completed/unnamed credit already inside prior.
        const degree_hours = Math.round(degreeHours(
          { semesters: Object.fromEntries(planOnly.map((semester) => [semester.semester_id, [...semester.course_ids]])) },
          model,
        ) * 10) / 10;
        return { ...alternative, semester_loads: semesterLoads, degree_hours, ...(requirements ? { requirements_validation: requirements } : {}) };
      });
      const recommended = wireAlternatives.find((alternative) => alternative.recommended) ?? wireAlternatives[0];
      const decision = new DeterministicCandidateDecisionCapability().decide({
        candidates: wireAlternatives.map((alternative) => ({
          candidateId: alternative.candidate_id,
          recommended: alternative.recommended,
        })),
      });
      const candidateId = decision.outcome === 'selected'
        ? decision.selectedCandidateId
        : recommended.candidate_id;
      const now = Date.now();
      const record: ProposalRecord = {
        proposalId,
        ownerId: owner.ownerId,
        programId: parsed.data.program_id,
        createdAt: now,
        expiresAt: now + PROPOSAL_TTL_MS,
        baseBoardVersion: currentBoardVersion,
        profileVersion,
        academicStatusDigest: effectiveAcademicStatusDigest,
        constraintFingerprint: recommended.constraint_fingerprint,
        snapshotId,
        candidates: wireAlternatives.map((alternative) => ({
          candidateId: alternative.candidate_id,
          semesters: alternative.semesters.map((semester) => ({
            semesterId: semester.semester_id,
            courseIds: [...semester.course_ids],
          })),
          normalizedIdentity: alternative.normalized_identity,
          valid: true,
          applyable: alternative.applyable,
          recommended: alternative.recommended,
        })),
        recommendedCandidateId: candidateId,
        outcome: 'proposal',
        applyEligible: true,
      };
      await putProposal(record);
      await remember(messageHe);
      const receipt = toReceipt(record);
      const events = boundEvents([
        ...agent.events,
        { type: 'alternatives_ready' as const, proposal_id: proposalId, candidate_ids: [candidateId] },
      ]);
      await reply({
        outcome: 'proposal',
        message_he: messageHe,
        events,
        academic_decision: academicDecision ? {
          engine: academicDecision.orchestration.engine,
          ready_to_plan: true,
          planned: academicDecision.orchestration.planned,
          clarification_required: hasCriticalMissingInput(academicDecision.clarification),
          explanation: {
            summary_he: explanation.summaryHe,
            facts_he: explanation.factsHe,
            risks_he: explanation.risksHe,
            next_actions_he: explanation.nextActionsHe,
          },
          decision: decision.outcome === 'selected' ? {
            outcome: decision.outcome,
            selected_candidate_id: decision.selectedCandidateId,
            evaluated_candidate_ids: decision.evaluatedCandidateIds,
            alternatives_not_selected_ids: decision.alternativesNotSelectedIds,
            selection_basis: decision.selectionBasis,
          } : {
            outcome: decision.outcome,
            evaluated_candidate_ids: decision.evaluatedCandidateIds,
            selection_basis: decision.selectionBasis,
          },
        } : undefined,
        ...(contextUpdate ? { context_update: contextUpdate } : {}),
        ...transparencyFields(),
        proposal_id: proposalId,
        proposal: {
          proposal_id: receipt.proposalId,
          candidate_ids: receipt.candidateIds,
          recommended_candidate_id: receipt.recommendedCandidateId,
          base_board_version: receipt.baseBoardVersion,
          profile_version: receipt.profileVersion,
          academic_status_digest: receipt.academicStatusDigest,
          expires_at: receipt.expiresAt,
          alternatives: wireAlternatives,
          ...(agent.outcome === 'proposal' && agent.projectedPlacements?.length ? { projected_placements: agent.projectedPlacements.slice(0, 80) } : {}),
          ...(partialPlan ? { unresolved_conflicts_he: agent.unresolvedConflictsHe!.map((line) => line.slice(0, 4_000)).slice(0, 12) } : {}),
          ...(agent.outcome === 'proposal' && agent.summaryHe ? { summary_he: agent.summaryHe.slice(0, 1_500) } : {}),
          ...(agent.outcome === 'proposal' && agent.tradeoffsHe?.length ? { tradeoffs_he: agent.tradeoffsHe.map((line) => line.slice(0, 300)).slice(0, 8) } : {}),
        },
      });
    } catch (error) {
      const code = plannerStorageErrorCode(error);
      if (code) {
        out.status(503).json({
          ok: false,
          code,
          message_he: t('אחסון התכנון אינו זמין כרגע. נא לנסות שוב מאוחר יותר.', 'Planning storage is unavailable. Try again later.'),
        });
        return;
      }
      console.error('[ai/conversation] unexpected error');
      if (meteringFailed) out.status(503).json({ ok: false, code: 'BILLING_UNAVAILABLE', message_he: t('לא ניתן לאמת קרדיטים כרגע. נא לנסות שוב.', 'Could not verify credits right now. Try again.') });
      else out.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message_he: t('אירעה שגיאה פנימית.', 'An internal error occurred.') });
    } finally {
      // A reply was charged before it was written; empty and failed runs release.
      if (!streamedText && (!replied || !billable)) await meter.release(billable ? 'reply_not_sent' : 'no_reply');
    }
  };
}

export default createConversationHandler();
