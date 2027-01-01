'use client'

import { useLocale } from '../../locale/LocaleProvider'

import ChatText from './ChatText'
import ProposalCard from './ProposalCard'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { AiAccessNotice, AiPaywall, useAiAccess } from '../../billing/ai_access'
import {
  ConversationContextConflictError,
  ConversationRefusedError,
  sendConversation, getPlanningSessionView, resetPlanningSession,
  type ClientDeps,
  type ConversationProgress,
} from '../../../../shared/planner/api-client'
import {
  MAX_TEXT,
  MAX_TRANSCRIPT_TURNS,
  type ConversationProposal,
  type ConversationRequest,
  type ConversationResponse,
  type ConversationTurn,
  type PlanningSessionViewResponse,
} from '../../../../shared/planner/conversation-wire'
import type { PreferenceProfile } from '../../../../api/ai/preference_model'
import { Card } from '../../../components/ui'
import CourseClarificationAnswer, { isCourseQuestion, type CourseQuestionId } from './CourseClarificationAnswer'
import { DEGREE_YEAR_LABELS, DEGREE_YEARS, type DegreeYear } from '../../../lib/planner/semester-window'
import CourseAnswerReview, { reviewCourseText, type CourseScope, type CourseTextReview } from './CourseAnswerReview'
import { highlightElement } from '../../../lib/highlight'

type SendConversation = (
  request: ConversationRequest,
  onProgress?: (progress: ConversationProgress) => void,
) => Promise<ConversationResponse>
type LiveTurn = { steps: Array<{ tool: string; status: string }>; text: string }
type ClarificationAnswer = NonNullable<ConversationRequest['clarification_answers']>[number]
type ActiveClarification = {
  question_id: NonNullable<ClarificationAnswer['question_id']>
  answer_type: 'course_id_list' | 'number' | 'text'
}

/**
 * The model is allowed to cite canonical course ids, but ids alone are not a
 * usable Hebrew answer. Replace only ids that the authoritative board/catalog
 * supplied to this component, and retain the id in parentheses for auditability.
 * Unknown tokens stay untouched rather than being guessed.
 */
export function formatAssistantMessage(
  message: string,
  courseNameById: Readonly<Record<string, string | null | undefined>> = {},
): string {
  const entries = Object.entries(courseNameById)
    .filter(([, name]) => typeof name === 'string' && name.trim().length > 0)
    .sort(([a], [b]) => b.length - a.length)
  return entries.reduce((formatted, [courseId, name]) => {
    const escaped = courseId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`(^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'g')
    return formatted.replace(pattern, (_match, prefix: string) => `${prefix}${name} (${courseId})`)
  }, message)
}

/**
 * The transcript the server accepts: the latest turns (opening on a student turn)
 * with each text within the wire limit. Replies grow when course ids are expanded to
 * names, and long chats grow past the turn cap; the screen keeps the full history.
 */
export function wireTranscript(transcript: readonly ConversationTurn[]): ConversationTurn[] {
  let recent = transcript.slice(-MAX_TRANSCRIPT_TURNS)
  const firstUser = recent.findIndex((turn) => turn.role === 'user')
  if (firstUser > 0) recent = recent.slice(firstUser)
  return recent.map((turn) => ({ ...turn, text: turn.text.trim().slice(0, MAX_TEXT) }))
}

const browserFetch =((url: string, init?: unknown) => fetch(url, init as RequestInit)) as ClientDeps['fetchImpl']
const defaultSendConversation: SendConversation = (request, onProgress) => sendConversation(
  { fetchImpl: browserFetch, baseUrl: '' },
  request,
  onProgress,
)

const defaultLoadSession = (programId: string) => getPlanningSessionView({ fetchImpl: browserFetch, baseUrl: '' }, programId)
const defaultResetSession = (programId: string) => resetPlanningSession({ fetchImpl: browserFetch, baseUrl: '' }, programId)

const TOOL_LABELS: Record<string, { he: string; en: string }> = {
  get_state: { he: 'בדיקת מצב הלוח', en: 'Checking the board' },
  rank_candidates: { he: 'דירוג חלופות', en: 'Ranking alternatives' },
  get_academic_status: { he: 'בדיקת סטטוס אקדמי', en: 'Checking academic status' },
  get_requirements_gap: { he: 'בדיקת פערי דרישות', en: 'Checking requirement gaps' },
  get_course_details: { he: 'בדיקת פרטי קורס', en: 'Checking course details' },
  get_offerings: { he: 'בדיקת היצע וסמסטרים', en: 'Checking offerings and semesters' },
  check_prerequisites: { he: 'בדיקת תנאי קדם', en: 'Checking prerequisites' },
  validate_plan: { he: 'אימות הטיוטה הנוכחית', en: 'Validating the current draft' },
  simulate_move: { he: 'סימולציית העברת קורס', en: 'Simulating a course move' },
  simulate_changes: { he: 'בדיקת שינויים בתוכנית', en: 'Checking plan changes' },
  compare_candidates: { he: 'השוואת מועמדים', en: 'Comparing candidates' },
  explain_constraint: { he: 'הסבר אילוץ אקדמי', en: 'Explaining an academic constraint' },
  ask_clarification: { he: 'שאלת המשך', en: 'Follow-up question' },
  add_course: { he: 'בדיקת הוספת קורס', en: 'Checking adding a course' },
  remove_course: { he: 'בדיקת הסרת קורס', en: 'Checking removing a course' },
  move_course: { he: 'בדיקת העברת קורס', en: 'Checking moving a course' },
  replace_course: { he: 'בדיקת החלפת קורס', en: 'Checking replacing a course' },
  finalize_plan: { he: 'אימות התוכנית', en: 'Validating the plan' },
  get_student_context: { he: 'קריאת הסטטוס וההעדפות שלך', en: 'Reading your status and preferences' },
  search_courses: { he: 'חיפוש קורסים בקטלוג', en: 'Searching the course catalog' },
  update_preferences: { he: 'עדכון העדפות התכנון', en: 'Updating planning preferences' },
  build_plan: { he: 'בניית טיוטה לפי כללי התואר', en: 'Building a draft per degree rules' },
  ask_student: { he: 'שאלת המשך', en: 'Follow-up question' },
  submit_proposal: { he: 'אימות והגשת ההצעה', en: 'Validating and submitting the proposal' },
  check_timetable: { he: 'בדיקת מערכת שעות וימים פנויים', en: 'Checking timetable and free days' },
  highlight_element: { he: 'סימון על המסך', en: 'Highlighting on screen' },
  unlock_courses: { he: 'שחרור קורס נעול לפי בקשתך', en: 'Unlocking a course at your request' },
  get_course_pathway: { he: 'בדיקת רצף הקורסים והקדמים', en: 'Checking course sequence and prerequisites' },
  decide_on_suggestions: { he: 'רישום החלטתך על ההצעות', en: 'Recording your decision on the suggestions' },
  update_planning_profile: { he: 'עדכון סדרי העדיפויות שלך', en: 'Updating your priorities' },
  record_completed_courses: { he: 'רישום הקורסים שהשלמת', en: 'Recording your completed courses' },
  get_course_syllabus: { he: 'קריאת הסילבוס', en: 'Reading the syllabus' },
  get_course_grades: { he: 'בדיקת ציונים היסטוריים', en: 'Checking historical grades' },
}

export default function AcademicAgentConversation({
  programId,
  sessionToken,
  boardVersion,
  academicStatusDigest,
  preferenceDigest,
  preferenceProfile,
  conversationReady = true,
  sendConversationFn = defaultSendConversation,
  loadSessionFn = defaultLoadSession,
  resetSessionFn = defaultResetSession,
  onProposalReady,
  onAcademicContextUpdated,
  preferenceContent,
  courseNameById,
  localContextVersion = 0,
  courseScopes = [],
  onShowProposal,
  currentDegreeYear = null,
  onCurrentDegreeYearChange,
  onAcademicContextMissing,
}: {
  programId: string
  sessionToken: string
  boardVersion: string | null
  academicStatusDigest: string
  preferenceDigest: string
  preferenceProfile?: PreferenceProfile
  /** The durable academic context must be loaded before sending to the agent. */
  conversationReady?: boolean
  sendConversationFn?: SendConversation
  /** Restores the saved conversation after a reload or on another device (null = nothing saved). */
  loadSessionFn?: (programId: string) => Promise<PlanningSessionViewResponse | null>
  resetSessionFn?: (programId: string) => Promise<void>
  /** The server-owned, read-only materialization used to show the draft. */
  onProposalReady?: (proposal: ConversationProposal) => void
  /** Refreshes the parent's academic-context digests after a stored answer. */
  onAcademicContextUpdated?: (
    update: { academic_status_digest: string; preference_digest: string },
    /** Whether the same reply delivered a proposal (built with the updated context). */
    info?: { withProposal: boolean },
  ) => void
  /** Optional preference questions rendered inside this same conversation card. */
  preferenceContent?: ReactNode
  /** Names come only from the authoritative board/catalog view model. */
  courseNameById?: Readonly<Record<string, string | null | undefined>>
  localContextVersion?: number
  courseScopes?: readonly CourseScope[]
  /** Brings the previewed proposal on the board into view. */
  onShowProposal?: () => void
  /** The student's year in the degree (profile); sent with every turn. */
  currentDegreeYear?: DegreeYear | null
  /** Answering the co-pilot's degree-year question updates the profile (and may switch boards). */
  onCurrentDegreeYearChange?: (year: DegreeYear) => void
  /** 409 ACADEMIC_CONTEXT_MISSING (e.g. the owner changed): the parent reloads the planning context. */
  onAcademicContextMissing?: () => void
}) {
  const { t, locale, dir } = useLocale()
  const aiAccess = useAiAccess()
  const { refreshCreditBalance } = useAuth()
  const [transcript, setTranscript] = useState<ConversationTurn[]>([])
  const [draft, setDraft] = useState('')
  const [lastResponse, setLastResponse] = useState<ConversationResponse | null>(null)
  const [pending, setPending] = useState(false)
  // What the co-pilot is doing right now (streamed), cleared when the turn ends.
  const [live, setLive] = useState<LiveTurn | null>(null)
  // Keyed by the assistant turn's index in the transcript.
  const [turnMeta, setTurnMeta] = useState<Record<number, { steps: string[]; proposal?: ConversationProposal; highlights?: Array<{ target: string; label_he: string }>; recorded?: string[]; historyNotice?: string }>>({})
  const logEndRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    logEndRef.current?.scrollIntoView?.({ block: 'end' })
  }, [transcript.length, live?.text, live?.steps.length])
  useEffect(() => {
    // Auto-grow the composer up to ~6 lines, like a chat app.
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [draft])
  const [error, setError] = useState<string | null>(null)
  const [contextConflict, setContextConflict] = useState(false)
  const [activeClarification, setActiveClarification] = useState<ActiveClarification | null>(null)
  const [responseContextVersion, setResponseContextVersion] = useState<number | null>(null)
  const contextVersionRef = useRef(localContextVersion)
  contextVersionRef.current = localContextVersion
  const [courseReview, setCourseReview] = useState<CourseTextReview | null>(null)
  // The conversation continues where it was left, on this device or another.
  const [resumed, setResumed] = useState<{ decisions: string[]; directions: string[] } | null>(null)
  const restoredFor = useRef<string | null>(null)
  useEffect(() => {
    if (!conversationReady || restoredFor.current === programId) return
    restoredFor.current = programId
    let live = true
    void loadSessionFn(programId).then((view) => {
      if (!live || !view?.enabled || !view.session?.turns.length) return
      // Never overwrite what the student already typed in this tab.
      setTranscript((current) => current.length ? current : view.session!.turns.map((turn) => ({ role: turn.role, text: turn.text })))
      setResumed({ decisions: view.session.decisions_he, directions: view.session.directions_he })
    }).catch(() => undefined)
    return () => { live = false }
  }, [conversationReady, programId, loadSessionFn])

  const clarificationAnswerFromText = (text: string): ClarificationAnswer | undefined => {
    if (!activeClarification || responseContextVersion !== localContextVersion) return undefined
    if (activeClarification.answer_type === 'number') {
      const value = Number(text.replace(',', '.'))
      return Number.isFinite(value) ? { question_id: activeClarification.question_id, value } : undefined
    }
    if (activeClarification.answer_type === 'text') {
      return { question_id: activeClarification.question_id, value: text }
    }
    // Only an explicit complete statement means "none". Phrases such as
    // "לא יודע" or "לא השלמתי <course>" must remain conversational context.
    if (/^(?:אין קורסים(?: להחרגה)?|לא השלמתי (?:אף )?קורסים|אף קורס)[.!]?$/u.test(text)) {
      return { question_id: activeClarification.question_id, value: [] }
    }
    if (!/^\d{4}-\d{4}(?:[\s,;]+\d{4}-\d{4})*$/.test(text)) return undefined
    const ids = [...new Set(text.match(/\b\d{4}-\d{4}\b/g) ?? [])]
    return ids.length > 0
      ? { question_id: activeClarification.question_id, value: ids }
      : undefined
  }

  const submit = async (text: string, explicitAnswer?: ClarificationAnswer, opts?: { skipReview?: boolean; degreeYear?: DegreeYear }) => {
    const trimmed = text.trim()
    if (!trimmed || pending || contextConflict || !conversationReady) return
    const answer = explicitAnswer ?? clarificationAnswerFromText(trimmed)
    if (!opts?.skipReview && !answer && responseContextVersion === localContextVersion && activeClarification?.question_id === 'completed_courses') {
      const review = reviewCourseText(trimmed, courseNameById ?? {})
      if (review) { setCourseReview(review); setDraft(''); return }
    }
    const nextTranscript: ConversationTurn[] = [...transcript, { role: 'user', text: trimmed }]
    setTranscript(nextTranscript)
    setDraft('')
    setPending(true)
    setLive({ steps: [], text: '' })
    setError(null)
    setContextConflict(false)

    try {
      const response = await sendConversationFn({
        program_id: programId,
        ...(locale === 'en' ? { locale } : {}),
        session_token: sessionToken,
        board_version: boardVersion,
        academic_status_digest: academicStatusDigest,
        preference_digest: preferenceDigest,
        current_degree_year: opts?.degreeYear ?? currentDegreeYear,
        ...(preferenceProfile ? { preference_profile: preferenceProfile } : {}),
        ...(answer
          ? { clarification_answers: [answer] }
          : {}),
        transcript: wireTranscript(nextTranscript),
      }, (progress) => setLive((current) => {
        const turn = current ?? { steps: [], text: '' }
        if (progress.type === 'text_delta') return { ...turn, text: turn.text + progress.text }
        if (progress.event.type !== 'tool_status') return turn
        const { tool, status } = progress.event
        // A finished step replaces its own "started" line.
        const steps = status === 'started' ? [...turn.steps, { tool, status }]
          : [...turn.steps.filter((step) => !(step.tool === tool && step.status === 'started')), { tool, status }]
        return { ...turn, steps }
      }))
      setLastResponse(response)
      setCourseReview(null)
      setResponseContextVersion(localContextVersion)
      const nextClarification = [...response.events]
        .reverse()
        .find((event): event is Extract<typeof event, { type: 'clarification' }> =>
          event.type === 'clarification' && Boolean(event.question_id && event.answer_type))
      // The degree year is answered into the profile (its buttons), not as a stored clarification.
      setActiveClarification(nextClarification && nextClarification.question_id !== 'degree_year'
        ? { question_id: nextClarification.question_id!, answer_type: nextClarification.answer_type! }
        : null)
      if (response.outcome !== 'assistant_unavailable' && response.context_update) {
        onAcademicContextUpdated?.(response.context_update, { withProposal: Boolean(response.proposal) })
      }
      if (response.outcome !== 'assistant_unavailable') {
        const steps = [...new Set(response.events.flatMap((event) =>
          event.type === 'tool_status' && event.status !== 'started' ? [TOOL_LABELS[event.tool]?.[locale] ?? t('בדיקה אקדמית', 'Academic check')] : []))]
        // Elements the co-pilot pointed at: a "show me" chip each; the first one that is reachable
        // without leaving this chat (not in the catalog tab, not on a phone) is shown right away.
        const highlights = response.events.flatMap((event) => event.type === 'ui_highlight' ? [{ target: event.target, label_he: event.label_he }] : [])
          .filter((item, index, all) => all.findIndex((other) => other.target === item.target) === index).slice(0, 4)
        const inPlace = highlights.find((item) => !/^(catalog-course:|filter:|panel:courses$)/.test(item.target))
        if (inPlace && !window.matchMedia?.('(max-width: 1023px)').matches) void highlightElement(inPlace.target)
        setTurnMeta((current) => ({
          ...current,
          [nextTranscript.length]: { steps, ...(response.proposal ? { proposal: response.proposal } : {}), ...(highlights.length ? { highlights } : {}), ...(response.recorded_he?.length ? { recorded: response.recorded_he } : {}), ...(response.history_notice_he ? { historyNotice: response.history_notice_he } : {}) },
        }))
        setTranscript((current) => [...current, {
          role: 'assistant',
          text: formatAssistantMessage(response.message_he, courseNameById),
        }])
        if (response.proposal && contextVersionRef.current === localContextVersion) onProposalReady?.(response.proposal)
      }
    } catch (caught) {
      if (caught instanceof ConversationContextConflictError) {
        setError(caught.messageHe)
        setContextConflict(true)
        if (caught.code === 'ACADEMIC_CONTEXT_MISSING') onAcademicContextMissing?.()
      } else if (caught instanceof ConversationRefusedError) {
        setError(locale === 'en' ? `Request failed. Your current board hasn't changed. (Original error: ${caught.messageHe})` : `${caught.messageHe} הלוח הנוכחי לא השתנה.`)
      } else {
        setError(t('שליחת ההודעה נכשלה. הלוח הנוכחי לא השתנה.', "Sending the message failed. Your current board hasn't changed."))
      }
    } finally {
      setPending(false)
      setLive(null)
      refreshCreditBalance()
    }
  }

  const restartConversation = () => {
    void resetSessionFn(programId)
    setResumed(null)
    setTranscript([])
    setTurnMeta({})
    setDraft('')
    setLastResponse(null)
    setError(null)
    setContextConflict(false)
    setActiveClarification(null)
    setCourseReview(null)
  }

  const unavailable = lastResponse?.outcome === 'assistant_unavailable'
  const responseCurrent = responseContextVersion === localContextVersion
  const clarificationEvents = responseCurrent ? lastResponse?.events.filter((event) => event.type === 'clarification') ?? [] : []
  const canOfferBuild = responseCurrent && lastResponse?.outcome === 'conversation' && lastResponse.next_action === 'offer_build'
  const readiness = responseCurrent && lastResponse && lastResponse.outcome !== 'assistant_unavailable'
    ? lastResponse.academic_decision
    : undefined
  const blocked = !conversationReady || pending || contextConflict || aiAccess !== 'ok'
  const currentStep = live ? [...live.steps].reverse().find((step) => step.status === 'started') : undefined
  const doneSteps = live ? live.steps.filter((step) => step.status !== 'started').length : 0

  return (
    <AiPaywall access={aiAccess}>
    {/* flex-1 + min-h-0 (not just h-full): the proposal panel is a flex sibling
        below the chat, so the chat must share the bounded panel height with it
        instead of demanding 100% and pushing the composer out of view. */}
    <div dir={dir} data-testid="academic-agent-conversation" className="flex h-full min-h-0 flex-1 flex-col">
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden p-0">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full bg-[var(--purple-strong)] text-white">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" className="shrink-0">
              <path d="M12 2l2.2 6.3L20.5 10.5l-6.3 2.2L12 19l-2.2-6.3L3.5 10.5l6.3-2.2z" />
              <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
            </svg>
          </span>
          <div>
            <h2 className="text-sm font-bold tracking-tight">{t('עוזר התכנון', 'Planning assistant')}</h2>
            <p className="text-[11px] text-[var(--text-muted)]">{t('בודק כל שינוי מול כללי התואר · רק אתם מחילים', 'Checks every change against degree rules · only you apply')}</p>
          </div>
        </div>
        {transcript.length > 0 && (
          <button type="button" onClick={restartConversation} disabled={pending}
            className="inline-flex min-h-11 items-center rounded-full px-3 py-1 text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--purple)]/10 hover:text-[var(--purple)] disabled:opacity-50">
            {t('＋ שיחה חדשה', '＋ New conversation')}
          </button>
        )}
      </header>
      <div
        data-testid="academic-agent-board-context"
        aria-label={t('הקשר הלוח של העוזר', 'Assistant board context')}
        className="sr-only"
      >
        <span>{t('לוח התוכנית הנוכחי', 'Current plan board')}</span>
        <span>• {boardVersion ? t('גרסה שמורה', 'Saved version') : t('לפני שמירה אישית', 'Before personal save')}</span>
        <span>• {t('הצעה לא משנה את הלוח', "A proposal doesn't change the board")}</span>
      </div>

      {preferenceContent && (
        <section
          aria-label={t('מידע שהעוזר צריך לדעת', 'Information the assistant needs')}
          data-testid="academic-agent-context"
          className="border-b border-[var(--border)] px-4 py-2"
        >
          {preferenceContent}
        </section>
      )}

      <div
        role="log"
        aria-label={t('תמליל שיחה עם עוזר התכנון', 'Conversation with the planning assistant')}
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {resumed && transcript.length > 0 && (
          <details data-testid="academic-agent-resumed" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
            <summary className="cursor-pointer select-none font-medium">{t('ממשיכים מהשיחה הקודמת', 'Continuing from the previous conversation')}{resumed.directions.length ? ` · ${resumed.directions.join(', ')}` : ''}</summary>
            {resumed.decisions.length > 0 && (
              <ul className="mt-1.5 flex flex-col gap-0.5 text-[var(--text-muted)]">
                {resumed.decisions.map((decision) => <li key={decision}>• {decision}</li>)}
              </ul>
            )}
          </details>
        )}
        {transcript.length === 0 && !pending ? (
          <div className="m-auto flex max-w-sm flex-col items-center gap-3 text-center">
            <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-full bg-[var(--purple-strong)] text-white">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" className="shrink-0">
                <path d="M12 2l2.2 6.3L20.5 10.5l-6.3 2.2L12 19l-2.2-6.3L3.5 10.5l6.3-2.2z" />
                <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
              </svg>
            </span>
            <p className="text-sm font-semibold">{t('איך אפשר לעזור בתכנון התואר?', 'How can I help plan your degree?')}</p>
            <p className="text-xs text-[var(--text-muted)]">{t('אפשר להתחיל מיד. ההעדפות למעלה אופציונליות.', 'You can start right away. The preferences above are optional.')}</p>
            {/* Light intake by default: one prominent skip straight to building.
                The exact phrase is what the server instructions map to intake_skip. */}
            <button type="button" disabled={blocked} onClick={() => void submit(t('רק תבנה לי תוכנית', 'Just build the plan'))}
              className="inline-flex min-h-11 items-center rounded-full bg-[var(--purple-strong)] px-5 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
              {t('רק תבנה לי תוכנית', 'Just build me a plan')}
            </button>
            <div className="flex flex-wrap justify-center gap-2">
              {[
                { he: 'סיימתי את שנים א׳–ב׳. תבנה לי תוכנית', en: "I've finished years 1–2. Build me a plan" },
                { he: 'מה עוד חסר לי כדי לסיים את התואר?', en: 'What else do I need to finish the degree?' },
                { he: 'אני רוצה עד 20 שעות שבועיות בכל סמסטר', en: 'I want up to 20 weekly hours per semester' },
                { he: 'אילו קורסי בחירה בבקרה ורובוטיקה יש?', en: 'What electives are there in control and robotics?' },
              ].map((prompt) => (
                <button key={prompt.he} type="button" disabled={blocked} onClick={() => void submit(t(prompt.he, prompt.en))}
                  className="inline-flex min-h-11 items-center rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:border-[var(--purple)]/50 hover:text-[var(--purple)] disabled:opacity-50">
                  {t(prompt.he, prompt.en)}
                </button>
              ))}
            </div>
          </div>
        ) : transcript.map((turn, index) => turn.role === 'user' ? (
          <div key={`user-${index}`} className="flex justify-end">
            <p className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-bl-md bg-[var(--purple)]/15 px-3.5 py-2 text-sm">
              <span className="sr-only">{t('אתם: ', 'You: ')}</span>{turn.text}
            </p>
          </div>
        ) : (
          <div key={`assistant-${index}`} className="flex gap-2.5">
            <span aria-hidden="true" className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--purple-strong)] text-white">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" className="shrink-0">
                <path d="M12 2l2.2 6.3L20.5 10.5l-6.3 2.2L12 19l-2.2-6.3L3.5 10.5l6.3-2.2z" />
                <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
              </svg>
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {(turnMeta[index]?.steps.length ?? 0) > 0 && (
                <details className="group text-xs text-[var(--text-muted)]">
                  <summary className="cursor-pointer select-none list-none hover:text-[var(--text)]">
                    {t(`✓ ${turnMeta[index].steps.length} בדיקות מול כללי התואר`, `✓ ${turnMeta[index].steps.length} checks against degree rules`)} <span className="group-open:hidden">▾</span><span className="hidden group-open:inline">▴</span>
                  </summary>
                  <ul aria-label={t('שלבי כלי הסוכן', 'Agent tool steps')} className="mt-1.5 flex flex-col gap-0.5 border-r-2 border-[var(--border)] pr-3">
                    {turnMeta[index].steps.map((step) => <li key={step}>{step}</li>)}
                  </ul>
                </details>
              )}
              <div><span className="sr-only">{t('העוזר: ', 'Assistant: ')}</span><div dir="auto">{locale === 'en' && /[\u0590-\u05ff]/.test(turn.text) && <span lang="en" dir="ltr" className="block text-xs text-[var(--text-muted)]">Original assistant response (Hebrew)</span>}<ChatText text={turn.text} /></div></div>
              {(turnMeta[index]?.recorded?.length ?? 0) > 0 && (
                <ul data-testid="academic-agent-recorded" aria-label={t('מה נרשם מהשיחה', 'Recorded from the conversation')} className="flex flex-col gap-0.5 text-xs text-[var(--text-muted)]">
                  {turnMeta[index].recorded!.map((line) => (
                    <li key={line}><span aria-hidden="true">✓ </span>{formatAssistantMessage(line, courseNameById)}</li>
                  ))}
                </ul>
              )}
              {turnMeta[index]?.historyNotice && (
                <p data-testid="academic-agent-history-notice" role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs">
                  {turnMeta[index].historyNotice}
                </p>
              )}
              {(turnMeta[index]?.highlights?.length ?? 0) > 0 && (
                <div role="group" aria-label={t('הצגה על המסך', 'Show on screen')} className="flex flex-wrap gap-1.5">
                  {turnMeta[index].highlights!.map((item) => (
                    <button key={item.target} type="button" onClick={() => void highlightElement(item.target)}
                      className="min-h-11 max-w-full truncate rounded-full border border-[var(--purple)]/50 px-3 py-1 text-xs text-[var(--purple-strong)] transition-colors hover:bg-[var(--purple)]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
                      <span aria-hidden="true">◎ </span>{t(`הצג במסך: ${item.label_he}`, `Show on screen: ${item.label_he}`)}
                    </button>
                  ))}
                </div>
              )}
              {turnMeta[index]?.proposal && (
                <ProposalCard
                  proposal={turnMeta[index].proposal!}
                  onShowProposal={onShowProposal}
                />
              )}
            </div>
          </div>
        ))}

        {pending && (
          <div role="status" aria-live="polite" data-testid="academic-agent-live" className="flex gap-2.5">
            <span aria-hidden="true" className="mt-0.5 grid h-6 w-6 shrink-0 animate-pulse place-items-center rounded-full bg-[var(--purple-strong)] text-white">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" className="shrink-0">
                <path d="M12 2l2.2 6.3L20.5 10.5l-6.3 2.2L12 19l-2.2-6.3L3.5 10.5l6.3-2.2z" />
                <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
              </svg>
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="text-xs text-[var(--text-muted)]">
                {currentStep ? `${TOOL_LABELS[currentStep.tool]?.[locale] ?? t('בדיקה אקדמית', 'Academic check')}…` : t('בודק את התוכנית…', 'Checking the plan…')}
                {doneSteps > 0 && <span className="mr-1 opacity-70">{t(`(${doneSteps} בדיקות הושלמו)`, `(${doneSteps} checks completed)`)}</span>}
              </p>
              {live?.text && (
                <div>
                  <ChatText text={formatAssistantMessage(live.text, courseNameById)} />
                  <span aria-hidden="true" className="mr-0.5 inline-block h-4 w-1.5 animate-pulse bg-[var(--text-muted)] align-middle" />
                </div>
              )}
            </div>
          </div>
        )}

        {readiness && (readiness.clarification_required || readiness.ready_to_plan) && readiness.clarification_required && (
          <p data-testid="academic-agent-readiness" role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs">
            <strong>{t('עדיין לא ניתן לבנות חלופות', "Can't build alternatives yet")}</strong> — {t('נדרש מידע אקדמי נוסף לפני בניית מערכת.', 'more academic information is needed before building a schedule.')}
          </p>
        )}

        {clarificationEvents.map((event, index) => event.type === 'clarification' ? (
          <section key={`${event.question_he}-${index}`} role="group" aria-label={t('שאלת המשך מהעוזר האקדמי', 'Follow-up question from the academic assistant')} className="mr-8 flex flex-col gap-2">
            {!transcript.some((turn) => turn.role === 'assistant' && turn.text.includes(event.question_he)) && (
              <p className="text-sm">{locale === 'en' && /[\u0590-\u05ff]/.test(event.question_he) && <span className="block text-xs text-[var(--text-muted)]">Original follow-up (Hebrew)</span>}<bdi dir="auto">{event.question_he}</bdi></p>
            )}
            {courseReview && event.question_id === 'completed_courses' ? (
              <CourseAnswerReview key={courseReview.text} review={courseReview} names={courseNameById ?? {}} scopes={courseScopes}
                disabled={blocked}
                onConfirm={(ids, text) => void submit(text, { question_id: 'completed_courses', value: ids })}
                onCancel={() => { setDraft(courseReview.text); setCourseReview(null) }}
                onSendRaw={() => { const text = courseReview.text; setCourseReview(null); void submit(text, undefined, { skipReview: true }) }} />
            ) : event.answer_type === 'course_id_list' && isCourseQuestion(event.question_id) && (
              <CourseClarificationAnswer
                questionId={event.question_id}
                courseNameById={courseNameById}
                scopes={courseScopes}
                disabled={blocked}
                onConfirm={(ids, text) => void submit(text, { question_id: event.question_id as CourseQuestionId, value: ids })}
              />
            )}
            {event.question_id === 'degree_year' && (
              <div className="flex flex-wrap gap-2">
                {DEGREE_YEARS.map((year) => (
                  <button
                    key={year}
                    type="button"
                    disabled={blocked}
                    aria-pressed={currentDegreeYear === year}
                    onClick={() => {
                      onCurrentDegreeYearChange?.(year)
                      void submit(DEGREE_YEAR_LABELS[year], undefined, { degreeYear: year })
                    }}
                    className="inline-flex min-h-11 items-center rounded-full border border-[var(--purple)]/50 px-3.5 py-1.5 text-sm transition-colors hover:bg-[var(--purple)]/10 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t(DEGREE_YEAR_LABELS[year], `Year ${year}`)}
                  </button>
                ))}
              </div>
            )}
            {event.options_he && event.question_id !== 'degree_year' && !(event.answer_type === 'course_id_list' && isCourseQuestion(event.question_id)) && (
              <div className="flex flex-wrap gap-2">
                {event.options_he.map((option) => (
                  <button
                    key={option}
                    type="button"
                    disabled={blocked}
                    onClick={() => void submit(option, event.question_id && event.question_id !== 'degree_year' && event.answer_type
                      ? {
                          question_id: event.question_id,
                          value: event.answer_type === 'course_id_list' ? [option]
                            : event.answer_type === 'number' ? Number(option) : option,
                        }
                      : undefined)}
                    className="inline-flex min-h-11 items-center rounded-full border border-[var(--purple)]/50 px-3.5 py-1.5 text-sm transition-colors hover:bg-[var(--purple)]/10 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <bdi dir="auto">{option}</bdi>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : null)}

        {canOfferBuild && (
          <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">
            {t('יש לסוכן מספיק מידע כדי להכין חלופות חוקיות. אפשר לבקש ממנו לבנות עכשיו.', 'The agent has enough information to prepare valid alternatives. You can ask it to build now.')}
          </p>
        )}
        {!conversationReady && (
          <p role="status" aria-live="polite" className="text-xs text-[var(--text-muted)]">
            {t('טוען את ההקשר האקדמי המאובטח לפני פתיחת השיחה…', 'Loading your secure academic context before opening the conversation…')}
          </p>
        )}
        {unavailable && <p role="alert" className="rounded-lg border border-amber-500/40 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">{lastResponse.message_he}</p>}
        {error && <p role="alert" className="rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div ref={logEndRef} />
      </div>

      <form onSubmit={(event) => { event.preventDefault(); void submit(draft) }} className="shrink-0 space-y-2 border-t border-[var(--border)] p-3">
        <AiAccessNotice access={aiAccess} />
        <label htmlFor="academic-agent-message" className="sr-only">{t('הודעה לעוזר האקדמי', 'Message to the academic assistant')}</label>
        <div className="flex items-end gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 focus-within:border-[var(--purple)]/60">
          <textarea
            ref={composerRef}
            id="academic-agent-message"
            name="academic-agent-message"
            aria-label={t('הודעה לעוזר האקדמי', 'Message to the academic assistant')}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void submit(draft)
              }
            }}
            disabled={blocked}
            placeholder={pending ? t('העוזר עובד…', 'Assistant is working…') : t('כתבו הודעה… (Shift+Enter לשורה חדשה)', 'Write a message… (Shift+Enter for a new line)')}
            className="max-h-40 min-h-[1.5rem] flex-1 resize-none bg-transparent text-sm leading-6 outline-none placeholder:text-[var(--text-muted)]"
          />
          <button type="submit" aria-label={t('שלח לעוזר', 'Send to assistant')} disabled={blocked || !draft.trim()}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--purple-strong)] text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40">
            <span aria-hidden="true" className="text-base leading-none">↑</span>
          </button>
        </div>
        {(canOfferBuild || contextConflict) && (
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            {canOfferBuild && (
              <button type="button" disabled={blocked} onClick={() => void submit('בנה לי חלופות חוקיות')}
                className="inline-flex min-h-11 items-center rounded-full border border-[var(--purple)]/60 px-4 py-1.5 text-xs font-semibold text-[var(--purple)] hover:bg-[var(--purple)]/10 disabled:opacity-50">
                {t('בנה חלופות', 'Build alternatives')}
              </button>
            )}
            {contextConflict && (
              <button type="button" onClick={restartConversation}
                className="inline-flex min-h-11 items-center rounded-full border border-red-500/40 px-4 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300">
                {t('התחל שיחה חדשה', 'Start a new conversation')}
              </button>
            )}
          </div>
        )}
      </form>
      </Card>
    </div>
    </AiPaywall>
  )
}
