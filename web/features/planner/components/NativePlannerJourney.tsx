'use client'
import DegreeRulesPanel, { currentCourseIdsFromStatus } from './DegreeRulesPanel'
import BmeTrackChoicePanel from './BmeTrackChoicePanel'
import { useBmeTrackChoice } from '../hooks/use-bme-track-choice'
import { isBmeDegreePreview } from '../../../../shared/planner/bme-track-choice'
import type { DegreeRule } from '../../../../shared/planner/degree-rules'

/**
 * The planner journey: the one owner of planning state, composed over the shared client
 * (shared/planner) with every rule enforced server-side.
 *
 *   load the base board + the session's committed board
 *   → the student edits by hand (add / move / remove, each validated and committed by the server)
 *     and/or talks to the Academic Decision Agent (conversation, preferences, completed courses)
 *   → a proposal is previewed ON the board with added/moved markers and the progress it would leave
 *   → reject, or Apply: the SERVER commits the exact candidate (blocked / stale / errored proposals
 *     cannot apply) and its committed board, with recomputed requirements, becomes the current one.
 *
 * The assistant and profile panels can render into slots owned by the workspace rail (agentPortalTarget /
 * profilePortalTarget) while their state stays here. Transport is injected so the journey is fully
 * testable without a backend; browser defaults hit the real routes.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { BoardModel, GeneratedPlanModel } from '../../../../shared/planner/model'
import {
  applyPlan, editBoard,
  type ApplyPlanResult, type CommittedBoardState, type GeneratePlanRequest, type LoadedPlanningContext,
  type ManualBoardEditResult,
} from '../../../../shared/planner/api-client'
import type { CourseVM } from '../../../lib/board'
import { buildCourseDetails, type CourseDetailsVM } from '../../../lib/course-details'
import CourseDetailsPanel from '../../courses/components/CourseDetailsPanel'
import { buildDraftVM } from '../../../lib/planner/draft-vm'
import { overlayProposalOnBoard, removedCourseIds } from '../../../lib/planner/apply-plan'
import type { PreferenceProfile } from '../../../../api/ai/preference_model'
import { earlyYearCoursesFor, earlyYearHoursById } from '../../../../shared/planner/early_year_courses'
import { completedCourseIdsOf } from '../../courses/components/CompletedCoursesPanel'
import AcademicAgentConversation from '../../agent/components/AcademicAgentConversation'
import ProposalView from './ProposalView'
import AgentContextStatus from './AgentContextStatus'
import CurrentPlanSection from './CurrentPlanSection'
import { BoardError, BoardLoading } from './BoardStatus'
import ManualAddPrompt from './ManualAddPrompt'
import PrerequisiteWarningPrompt from './PrerequisiteWarningPrompt'
import type { CoursePrerequisiteInfo } from '../lib/prerequisite-warning'
import AgentPreferencePanel from './AgentPreferencePanel'
import { adaptRequirementsFromModel, type RequirementsVM } from '../../../lib/requirements'
import { GATEWAY_CATEGORY_ID } from '../../courses/components/course-category'
import { buildGeneratePlanRequest } from '../lib/build-plan-request'
import { useCommittedBoard } from '../hooks/use-committed-board'
import { useDropHighlights } from '../hooks/use-drop-highlights'
import { useManualBoardEdits } from '../hooks/use-manual-board-edits'
import { useAcademicContext } from '../hooks/use-academic-context'
import { useCatalogLookups } from '../hooks/use-catalog-lookups'
import { useConversationProfile } from '../hooks/use-conversation-profile'
import { useInitialPlanningContext } from '../hooks/use-initial-planning-context'
import { usePlanProposal } from '../hooks/use-plan-proposal'
import { usePlannerInputs } from '../hooks/use-planner-inputs'
import {
  defaultApply, defaultCommittedBoard, defaultEditBoard, defaultEstablishPlanningContext,
  defaultGetBoard, defaultPlanningContext, defaultSendConversation,
} from '../lib/api-defaults'
import type { ManualAddIntent } from '../types'
import type { PlannerDragPayload } from '../../../lib/planner/drag-payload'
import { degreeYearsForBoard, nextSemesterId, type DegreeYear } from '../../../lib/planner/semester-window'
import { programIdOfBoard } from '../../../../shared/planner/window_board'
import { projectedSemesterIds as projectedSemesterIdsOf } from '../../../../shared/planner/offering-status'
import { getAiSessionToken } from '../../../lib/ai-session-token'
import type { BoardSnapshot } from '../lib/saved-plans'
import { useLocale } from '../../locale/LocaleProvider'
import type { CompletedStudiesStore } from './StudentWorkspaceTools'

export type { ManualAddIntent } from '../types'

export default function NativePlannerJourney({
  programId,
  getBoardFn = defaultGetBoard,
  applyFn = defaultApply,
  committedBoardFn = defaultCommittedBoard,
  manualAddIntent = null,
  editBoardFn = defaultEditBoard,
  establishPlanningContextFn = defaultEstablishPlanningContext,
  planningContextFn = defaultPlanningContext,
  sendConversationFn = defaultSendConversation,
  initializePlanningContext = false,
  onManualAddSettled,
  onManualAddCancelled = () => undefined,
  onManualAddAttention,
  onCommittedCourseIdsChange,
  onSemestersChange,
  onCloseAgent,
  agentCloseRef,
  agentOpen,
  agentPortalTarget,
  profilePortalTarget,
  completedStudies = null,
  currentDegreeYear = null,
  onCurrentDegreeYearChange,
  activeDrag,
  onDragStateChange,
  onAcademicContextMissing,
  onBoardSnapshot,
  degreeRules = [],
  degreeRequirements,
  onPrepareRestore,
  companion,
  degreeSemesterIds,
  onRequestAddCourse,
  prerequisiteInfoByCourseId,
}: {
  programId: string
  getBoardFn?: (programId: string) => Promise<BoardModel>
  /** S5 — the authoritative server Apply. Injected so tests need no backend. */
  applyFn?: (req: Parameters<typeof applyPlan>[1]) => Promise<ApplyPlanResult>
  /** S5 — the session's committed board, read on mount and after Apply. */
  committedBoardFn?: (programId: string) => Promise<CommittedBoardState | null>
  manualAddIntent?: ManualAddIntent | null
  editBoardFn?: (req: Parameters<typeof editBoard>[1]) => Promise<ManualBoardEditResult>
  establishPlanningContextFn?: typeof defaultEstablishPlanningContext
  planningContextFn?: (programId: string) => Promise<LoadedPlanningContext | null>
  sendConversationFn?: typeof defaultSendConversation
  /** The production workspace may establish an explicitly-unknown context on first load. */
  initializePlanningContext?: boolean
  onManualAddSettled?: () => void
  onManualAddCancelled?: () => void
  /** A prerequisite warning or manual-edit error appeared on the board and needs the student's eyes. */
  onManualAddAttention?: () => void
  onCommittedCourseIdsChange?: (courseIds: string[]) => void
  onSemestersChange?: (semesters: Array<{ semesterId: string; courseIds: string[] }>) => void
  onCloseAgent?: () => void
  agentCloseRef?: RefObject<HTMLButtonElement | null>
  agentOpen?: boolean
  /** When set, the assistant panel renders into this element (the workspace rail) instead of beside the board. */
  agentPortalTarget?: HTMLElement | null
  /** When set, the profile/preferences panel renders into this element (the workspace profile tab), always open. */
  profilePortalTarget?: HTMLElement | null
  /** Saved "my studies" facts (prior hours, unnamed category courses); loaded once, then autosaved. */
  completedStudies?: CompletedStudiesStore | null
  /** The student's year in the degree (profile data owned by the workspace). */
  currentDegreeYear?: DegreeYear | null
  onCurrentDegreeYearChange?: (year: DegreeYear) => void
  activeDrag?: PlannerDragPayload | null
  onDragStateChange?: (drag: PlannerDragPayload | null) => void
  /** The server has no academic context for the current owner: the parent re-reads everything. */
  onAcademicContextMissing?: () => void
  onBoardSnapshot?: (snapshot: BoardSnapshot) => void
  degreeRules?: readonly DegreeRule[]
  degreeRequirements?: RequirementsVM | null
  onPrepareRestore?: (prepare: (() => Promise<void>) | null) => void
  /** Another window's read-only columns shown beside this board ("whole degree" view). */
  companion?: { placement: 'before' | 'after'; node: ReactNode }
  /** Semesters of every published board of the degree (year picker span); defaults to this board's own. */
  degreeSemesterIds?: readonly string[]
  /** Opens the course catalog from an empty semester's add-course CTA. */
  onRequestAddCourse?: (semesterId: string) => void
  /** Verified prerequisite facts per repository course, for the manual-add warning. */
  prerequisiteInfoByCourseId?: Readonly<Record<string, CoursePrerequisiteInfo>>
}) {
  const { t } = useLocale()
  // ── the board ─────────────────────────────────────────────────────────────
  const { boardPhase, current, setCurrent, boardVersion, setBoardVersion, resyncCommittedBoard, catalogSemesterIds } = useCommittedBoard({
    programId, getBoardFn, committedBoardFn, onCommittedCourseIdsChange, onSemestersChange,
  })
  useEffect(() => {
    if (!current) return
    onBoardSnapshot?.({
      version: boardVersion, catalogVersion: current.catalogRevision,
      semesters: current.semesters.map((s) => ({ semesterId: s.semesterId, courseIds: s.courses.map((c) => c.courseId) })),
      courseNames: Object.fromEntries(Object.entries(current.courseCatalog).map(([id, c]) => [id, c.nameHe ?? id])),
      courseHours: Object.fromEntries(Object.entries(current.courseCatalog).filter(([, c]) => c.halfHours != null).map(([id, c]) => [id, Number(c.halfHours) / 2])),
    })
  }, [current, boardVersion, onBoardSnapshot])
  const { rejectedDrop, justPlaced, showRejectedDrop, showJustPlaced } = useDropHighlights()
  // Read-only details panel (with the per-course AI chat) for a course already on the board.
  const [selectedBoardCourse, setSelectedBoardCourse] = useState<CourseDetailsVM | null>(null)
  const selectBoardCourse = (course: CourseVM) =>
    setSelectedBoardCourse(buildCourseDetails({ ...course, offered: course.offeredSemesters ?? [] }))

  // ── what the student entered (recorded; never auto-generate) ───────────────
  const {
    messages, setMessages, maxHours, setMaxHours, priorHours, setPriorHours,
    completedCategoryCounts, setCompletedCategoryCounts,
    wantIds, setWantIds, excludeIds, setExcludeIds, exclusionsNoneConfirmed, setExclusionsNoneConfirmed,
    gatewayAssessments, setGatewayAssessments,
    preferenceVersion, updatePreferenceVersion,
  } = usePlannerInputs()
  const trackChoice = useBmeTrackChoice(programId, degreeRules.some(r => r.kind === 'selected_track_allocation'), updatePreferenceVersion)
  const bmeReview = isBmeDegreePreview(programId)
  // Seed the profile fields from the saved document once, then save every later edit.
  const studiesSeeded = useRef<'no' | 'this-render' | 'yes'>('no')
  useEffect(() => {
    if (studiesSeeded.current !== 'no' || !completedStudies?.ready) return
    studiesSeeded.current = 'this-render' // the save effect below still sees pre-seed values in this pass
    const saved = completedStudies.value
    if (!saved) return
    setPriorHours(saved.priorHours === null ? '' : String(saved.priorHours))
    setCompletedCategoryCounts(saved.categoryCounts)
  }, [completedStudies, setPriorHours, setCompletedCategoryCounts])
  useEffect(() => {
    if (studiesSeeded.current === 'no' || !completedStudies?.ready) return
    if (studiesSeeded.current === 'this-render') { studiesSeeded.current = 'yes'; return }
    const hours = Number(priorHours)
    const next = { priorHours: priorHours.trim() && Number.isFinite(hours) ? Math.min(400, Math.max(0, hours)) : null, categoryCounts: completedCategoryCounts }
    const saved = completedStudies.value ?? { priorHours: null, categoryCounts: {} }
    if (JSON.stringify(next) !== JSON.stringify(saved)) completedStudies.save(next)
  }, [priorHours, completedCategoryCounts, completedStudies])
  const { pickerCourses, catalogHoursById } = useCatalogLookups(current)

  // ── the student's academic status and the assistant's preference profile ───
  const {
    academicStatus, updateAcademicStatus, academicContextPhase, loadedAcademicContext, statusVersion,
    applyAcademicStatus, refreshAcademicContext, handleAcademicContextUpdated, sendConversationWithPanelStatus,
    markAcademicStatusChangedByAssistant,
  } = useAcademicContext({ programId, planningContextFn, sendConversationFn })
  const { convProfileVersion, convProfileRef, onProfileChange } = useConversationProfile()

  // ── one source of truth for the profile panel and the assistant ───────────
  // Panel edits reach the assistant as answers on the next turn (so it never asks
  // again), and what the assistant stored is shown back in the panel.
  const acceptedPreferenceVersionRef = useRef(0)
  const sendConversationWithPanel: typeof defaultSendConversation = async (request, onProgress) => {
    const changed = preferenceVersion > acceptedPreferenceVersionRef.current
    const answers = new Map((request.clarification_answers ?? []).map((answer) => [answer.question_id, answer]))
    if (changed) {
      const hours = Number(maxHours)
      if (maxHours.trim() && Number.isFinite(hours) && !answers.has('max_weekly_hours')) {
        answers.set('max_weekly_hours', { question_id: 'max_weekly_hours', value: hours })
      }
      if ((excludeIds.length > 0 || exclusionsNoneConfirmed) && !answers.has('excluded_courses')) {
        answers.set('excluded_courses', { question_id: 'excluded_courses', value: excludeIds })
      }
      if (!answers.has('wanted_courses')) answers.set('wanted_courses', { question_id: 'wanted_courses', value: wantIds })
      if (!answers.has('gateway_assessment')) {
        answers.set('gateway_assessment', { question_id: 'gateway_assessment', value: gatewayAssessments })
      }
      if (!answers.has('completed_category_counts')) {
        answers.set('completed_category_counts', { question_id: 'completed_category_counts', value: completedCategoryCounts })
      }
    }
    const response = await sendConversationWithPanelStatus({
      ...request,
      ...(answers.size ? { clarification_answers: [...answers.values()] } : {}),
    }, onProgress)
    if (changed && response.outcome !== 'assistant_unavailable') acceptedPreferenceVersionRef.current = preferenceVersion
    return response
  }
  const storedPreferences = loadedAcademicContext?.preferences
  useEffect(() => {
    // Never overwrite panel edits the assistant has not received yet.
    if (!storedPreferences || preferenceVersion !== acceptedPreferenceVersionRef.current) return
    const ids = (value: unknown) => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
    if (typeof storedPreferences.max_weekly_hours === 'number') setMaxHours(String(storedPreferences.max_weekly_hours))
    if (Array.isArray(storedPreferences.wanted_course_ids)) setWantIds(ids(storedPreferences.wanted_course_ids))
    if (Array.isArray(storedPreferences.gateway_assessment_types)) setGatewayAssessments(ids(storedPreferences.gateway_assessment_types))
    if (Array.isArray(storedPreferences.disallowed_course_ids)) {
      const excluded = ids(storedPreferences.disallowed_course_ids)
      setExcludeIds(excluded)
      setExclusionsNoneConfirmed(excluded.length === 0)
    }
  }, [storedPreferences]) // eslint-disable-line react-hooks/exhaustive-deps -- hydrate only when the stored copy changes

  const buildRequest = useCallback((base: BoardModel, profile?: PreferenceProfile): GeneratePlanRequest =>
    buildGeneratePlanRequest(base, profile, {
      maxHours, priorHours, wantIds, excludeIds, exclusionsNoneConfirmed, programId,
      academicStatus, catalogHoursById, applyAcademicStatus, completedCategoryCounts, gatewayAssessments,
    }),
  [maxHours, priorHours, wantIds, excludeIds, gatewayAssessments, programId, academicStatus, catalogHoursById,
    applyAcademicStatus, exclusionsNoneConfirmed, completedCategoryCounts])

  useEffect(() => {
    if (!current) return
    onPrepareRestore?.(async () => {
      const request = buildRequest(current, convProfileRef.current ?? undefined)
      await establishPlanningContextFn({
        program_id: programId,
        plan_context: request.plan_context as Parameters<typeof establishPlanningContextFn>[0]['plan_context'],
        preferences: request.preferences as Parameters<typeof establishPlanningContextFn>[0]['preferences'],
      })
    })
    return () => onPrepareRestore?.(null)
  }, [buildRequest, current, establishPlanningContextFn, onPrepareRestore, programId, convProfileRef])

  // The course panel's co-pilot sees the same student context the planning co-pilot does.
  const courseChatContext = useCallback(() => {
    if (!current) return undefined
    const request = buildRequest(current, convProfileRef.current ?? undefined)
    return {
      plan_context: request.plan_context as Record<string, unknown>,
      preferences: request.preferences as Record<string, unknown>,
    }
  }, [current, buildRequest])

  // ── proposals, and manual edits that make them stale ──────────────────────
  // The revision counter lives here because both hooks need it: a manual edit moves it,
  // and a proposal built before that move is stale.
  const [manualRevision, setManualRevision] = useState(0)
  const {
    genPhase, proposal, selectedAlternativeId, setSelectedAlternativeId, applyPhase, applyError,
    staleReason, stale, clearProposal, acceptConversationProposal, canApply, apply,
  } = usePlanProposal({
    programId, current, setCurrent, boardVersion, setBoardVersion, resyncBoard: resyncCommittedBoard, applyFn,
    statusVersion, preferenceVersion, manualRevision, convProfileVersion,
    applyAcademicStatus, setMessages,
  })
  const {
    manualEditPhase, manualEditError, commitManualAdd, commitManualRemove, commitManualMove, commitSemesterChange,
    prerequisiteWarning, confirmPrerequisiteWarning, cancelPrerequisiteWarning,
    cohortMoveIntent, confirmCohortMove, cancelCohortMove,
  } = useManualBoardEdits({
    programId, current, setCurrent, boardVersion, setBoardVersion, manualAddIntent,
    loadedAcademicContext, proposal, buildRequest, convProfileRef, establishPlanningContextFn, editBoardFn,
    contextVersion: `${statusVersion}:${preferenceVersion}`, contextReady: academicContextPhase !== 'loading',
    showRejectedDrop, showJustPlaced, setMessages, onCommittedCourseIdsChange, onManualAddSettled,
    onEditCommitted: () => setManualRevision((value) => value + 1),
    prerequisiteInfoByCourseId,
    // Explicitly reported completions count even before the whole status is
    // confirmed: they are evidence the prerequisite is met, and a false
    // warning is worse than none here.
    completedCourseIds: completedCourseIdsOf(academicStatus),
    currentlyTakingCourseIds: currentCourseIdsFromStatus(loadedAcademicContext?.personalStatus),
    onManualAddCancelled, degreeRules,
  })
  // Surface board prompts to a workspace that may be covering the board
  // (phone catalog stay-open add): fire once per new warning/error. The
  // callback lives in a ref so a fresh closure never re-fires the same prompt.
  const onManualAddAttentionRef = useRef(onManualAddAttention)
  onManualAddAttentionRef.current = onManualAddAttention
  const manualAddAttentionKey = prerequisiteWarning
    ? `prerequisite:${prerequisiteWarning.courseId}:${prerequisiteWarning.semesterId}`
    : manualEditError ? `error:${manualEditError}` : null
  useEffect(() => {
    if (manualAddAttentionKey) onManualAddAttentionRef.current?.()
  }, [manualAddAttentionKey])
  // Degrees that run long: only the program's own board grows past its columns — a two-year
  // window board is followed by the next window's board instead.
  const addableSemesterId = current && programIdOfBoard(programId) === programId
    ? nextSemesterId([...catalogSemesterIds, ...current.semesters.map((semester) => semester.semesterId)])
    : null
  // Semesters of an academic year whose official timetable is not published yet: labelled as estimates.
  const projectedSemesterIds = current
    ? projectedSemesterIdsOf(current.semesters.map((semester) => semester.semesterId), currentDegreeYear, new Date())
    : undefined
  useInitialPlanningContext({
    enabled: initializePlanningContext, current, academicContextPhase,
    loadedAcademicContext, buildRequest, convProfileRef, establishPlanningContextFn, programId,
    refreshAcademicContext,
  })

  if (boardPhase === 'loading') return <BoardLoading />
  if (boardPhase === 'error' || !current) return <BoardError />

  /**
   * C3/C4 — the draft actually shown and applied. Selecting an alternative does
   * NOT regenerate: it swaps in the exact plan the handler returned for that
   * candidate. The candidate must belong to the CURRENT response, so a stale or
   * fabricated id can never become the Apply target.
   */
  const selectedAlternative =
    proposal?.alternatives?.find((a) => a.candidateId === selectedAlternativeId) ?? null
  const effectiveProposal: GeneratedPlanModel | null = proposal
    ? (selectedAlternative
        ? { ...proposal, semesters: selectedAlternative.semesters.map((sem) => ({
            semesterId: sem.semesterId, courseIds: sem.courseIds,
          })) }
        : proposal)
    : null

  const removed = effectiveProposal ? removedCourseIds(current, effectiveProposal) : []
  const draft = effectiveProposal ? buildDraftVM(effectiveProposal, current) : null
  // A manual edit always targets the committed board. Reveal that board while
  // saving or dragging from the repository, and after any edit stales a proposal.
  // The preview is an OVERLAY: everything the student placed stays visible where it is, and the
  // proposal's additions and moves are drawn around it. Only an explicit Apply changes the board.
  const overlay = stale || manualEditPhase === 'saving' || activeDrag?.kind === 'repository' ? null : selectedAlternative
    ? overlayProposalOnBoard({ semesters: selectedAlternative.semesters }, current)
    : effectiveProposal && draft && !stale && !draft.blocked
        && effectiveProposal.semesters.some((semester) => semester.courseIds.length > 0)
      ? overlayProposalOnBoard(effectiveProposal, current)
      : null
  const previewBoard = overlay ? {
    ...overlay.board,
    // Progress the student would have AFTER applying this alternative (server-recomputed).
    ...(selectedAlternative?.requirementsValidation ? { requirementsValidation: selectedAlternative.requirementsValidation } : {}),
  } : null
  const diffMarkers: Record<string, 'new' | 'moved' | 'moving' | 'removed'> = { ...overlay?.leaving }
  for (const semester of draft?.semesters ?? []) {
    for (const course of semester.courses) {
      if (course.marker !== 'unchanged') diffMarkers[`${semester.id}|${course.id}`] = course.marker
    }
  }

  const preferenceContent = (part: 'all' | 'studies' | 'planning') => (
    <AgentPreferencePanel
      part={part}
      programId={programId}
      pickerCourses={pickerCourses}
      catalogHoursById={catalogHoursById}
      academicStatus={academicStatus}
      updateAcademicStatus={updateAcademicStatus}
      maxHours={maxHours} setMaxHours={setMaxHours}
      priorHours={priorHours} setPriorHours={setPriorHours}
      gatewayCategory={adaptRequirementsFromModel(current)?.categories.find((c) => c.id === GATEWAY_CATEGORY_ID) ?? null}
      completedCategoryCounts={completedCategoryCounts} setCompletedCategoryCounts={setCompletedCategoryCounts}
      wantIds={wantIds} setWantIds={setWantIds}
      excludeIds={excludeIds} setExcludeIds={setExcludeIds}
      gatewayAssessments={gatewayAssessments} setGatewayAssessments={setGatewayAssessments}
      exclusionsNoneConfirmed={exclusionsNoneConfirmed} setExclusionsNoneConfirmed={setExclusionsNoneConfirmed}
      updatePreferenceVersion={updatePreferenceVersion}
      onProfileChange={onProfileChange}
      proposal={proposal}
      stale={stale}
      alwaysOpen={part === 'studies'}
      currentDegreeYear={currentDegreeYear}
      onCurrentDegreeYearChange={onCurrentDegreeYearChange}
      degreeYears={degreeYearsForBoard(current?.semesters.map((s) => s.semesterId) ?? [], currentDegreeYear, degreeSemesterIds)}
    />
  )

  const wrapAgent = (aside: ReactElement) =>
    agentPortalTarget === undefined ? aside : agentPortalTarget ? createPortal(aside, agentPortalTarget) : null

  return (
    <div className="planner-journey grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      {/* ── board / proposal ──────────────────────────────────────────────── */}
      <div className="planner-board-region order-2 flex flex-col gap-4 lg:order-1">
        {manualEditError && (
          <p
            role="alert"
            aria-live="assertive"
            className="planner-board-feedback rounded-xl border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-300"
          >
            {manualEditError}
          </p>
        )}
        {cohortMoveIntent && (
          <section role="alertdialog" aria-label={t('אישור שיוך מחזור', 'Confirm assigned cohort')} className="flex min-w-0 flex-col gap-3 rounded-xl border border-amber-400/60 bg-amber-50 p-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <h2 className="text-sm font-bold">{t('העברת שני הקורסים יחד', 'Move both courses together')}</h2>
            <p className="text-sm">{cohortMoveIntent.semesterId === 'year_3_semester_a'
              ? t('הפקולטה קבעה שחצי מהמחזור ילמד בסמסטר 5 וחצי בסמסטר 6. האם הוקצית אישית לסמסטר 5?', 'The faculty assigns half the cohort to semester 5 and half to semester 6. Were you personally assigned semester 5?')
              : t('הפקולטה קבעה שחצי מהמחזור ילמד בסמסטר 5 וחצי בסמסטר 6. האם הוקצית אישית לסמסטר 6?', 'The faculty assigns half the cohort to semester 5 and half to semester 6. Were you personally assigned semester 6?')}</p>
            <p className="text-sm">{t('אם תאשר, מערכות ייצור ממוחשבות ומעבדת CIM יועברו יחד. הדיווח שלך אינו אישור רשמי מהפקולטה.', 'If confirmed, Computerized Manufacturing Systems and the CIM lab move together. Your report is not official faculty verification.')}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={confirmCohortMove} disabled={manualEditPhase === 'saving'} className="rounded-full border border-amber-600/60 px-4 py-2 text-sm font-semibold">{t('כן, זה הסמסטר שהוקצה לי', 'Yes, this is my assigned semester')}</button>
              <button type="button" onClick={cancelCohortMove} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm">{t('לא יודע / ביטול', 'Not sure / Cancel')}</button>
            </div>
          </section>
        )}
        {prerequisiteWarning && (
          <PrerequisiteWarningPrompt
            warning={prerequisiteWarning}
            courseName={current.courseCatalog[prerequisiteWarning.courseId]?.nameHe ?? prerequisiteWarning.courseId}
            saving={manualEditPhase === 'saving'}
            onConfirm={confirmPrerequisiteWarning}
            onCancel={cancelPrerequisiteWarning}
          />
        )}
        {!prerequisiteWarning && manualAddIntent && manualAddIntent.semesterIds.length !== 1 && (
          <ManualAddPrompt
            intent={manualAddIntent}
            courseName={current.courseCatalog[manualAddIntent.courseId]?.nameHe ?? manualAddIntent.courseId}
            saving={manualEditPhase === 'saving'}
            onCancel={onManualAddCancelled}
            onPick={commitManualAdd}
          />
        )}
        <CurrentPlanSection
          current={current}
          previewBoard={previewBoard}
          previewDegreeHours={previewBoard ? selectedAlternative?.degreeHours ?? null : null}
          diffMarkers={diffMarkers}
          alternatives={undefined /* the switcher lives with the proposal, in the assistant panel */}
          selectedAlternativeId={selectedAlternativeId}
          onSelectAlternative={setSelectedAlternativeId}
          stale={stale}
          commitManualRemove={commitManualRemove}
          commitManualAdd={commitManualAdd}
          commitManualMove={commitManualMove}
          selectBoardCourse={selectBoardCourse}
          manualEditPhase={manualEditPhase}
          activeDrag={activeDrag}
          rejectedDrop={rejectedDrop}
          justPlaced={justPlaced}
          onDragStateChange={onDragStateChange}
          completedCategoryCounts={completedCategoryCounts}
          priorHours={priorHours.trim() && Number.isFinite(Number(priorHours)) ? Number(priorHours) : null}
          onAddSemester={addableSemesterId ? () => void commitSemesterChange('add_semester', addableSemesterId) : undefined}
          removableSemesterIds={new Set(current.semesters
            .filter((semester) => semester.courses.length === 0 && !catalogSemesterIds.includes(semester.semesterId))
            .map((semester) => semester.semesterId))}
          onRemoveSemester={(semesterId) => void commitSemesterChange('remove_semester', semesterId)}
          companion={companion}
          onRequestAddCourse={onRequestAddCourse}
          projectedSemesterIds={projectedSemesterIds}
          legendCategories={degreeRequirements?.categories}
          completedCredit={academicStatus.confirmed ? Object.fromEntries(completedCourseIdsOf(academicStatus).flatMap((id) => {
            // Same credit rule as the profile panel and the server: Years 1–2 table, else catalog hours.
            const hours = earlyYearHoursById(programId)[id] ?? catalogHoursById[id]
            return typeof hours === 'number' && Number.isFinite(hours) ? [[id, hours]] : []
          })) : undefined}
        />
        <CourseDetailsPanel
          course={selectedBoardCourse}
          onClose={() => setSelectedBoardCourse(null)}
          programId={programId}
          getStudentContext={courseChatContext}
        />
        {trackChoice && <BmeTrackChoicePanel choice={trackChoice} />}
        {bmeReview && <p className="text-sm" role="note">{t('תצוגת בדיקה: החלת תוכנית עדיין חסומה עד לאימות אטומי של הבחירה במסלולים.', 'Review preview: applying a plan is blocked until track selection can be verified atomically.')}</p>}
        <DegreeRulesPanel rules={degreeRules} requirements={degreeRequirements ?? (current ? adaptRequirementsFromModel(current) : null)} semesters={current?.semesters.map(s => ({ semesterId: s.semesterId, courseIds: s.courses.map(c => c.courseId) })) ?? []}
          completedCourseIds={academicStatus.confirmed ? completedCourseIdsOf(academicStatus) : []}
          currentCourseIds={currentCourseIdsFromStatus(loadedAcademicContext?.personalStatus)}
          selectedDegreeTrackIds={trackChoice?.snapshot?.data?.track_ids} />
        {manualEditPhase === 'saving' && <p role="status" aria-live="polite" className="text-sm text-[var(--text-muted)]">{t('שומר ומאמת…', 'Saving and validating…')}</p>}
      </div>

      {/* Profile = facts about the student; the planning answers live with the assistant that asks for them. */}
      {profilePortalTarget ? createPortal(preferenceContent('studies'), profilePortalTarget) : null}

      {/* ── assistant + preferences + build ───────────────────────────────── */}
      {wrapAgent(<aside
        id="workspace-agent-drawer"
        aria-label={t('עוזר אקדמי', 'Academic assistant')}
        aria-hidden={agentOpen === false}
        inert={agentOpen === false}
        data-open={agentOpen ?? true}
        className="planner-agent-region order-1 flex min-h-0 flex-1 flex-col gap-4 overflow-hidden lg:order-2"
      >
        {onCloseAgent && (
          <button
            ref={agentCloseRef}
            type="button"
            aria-label={t('סגור סרגל עוזר AI', 'Close AI assistant panel')}
            onClick={onCloseAgent}
            className="planner-drawer-close self-start"
          >
            × <span>{t('סגור עוזר', 'Close assistant')}</span>
          </button>
        )}
        <AcademicAgentConversation
          programId={programId}
          sessionToken={getAiSessionToken()}
          boardVersion={boardVersion}
          academicStatusDigest={loadedAcademicContext?.academicStatusDigest ?? 'academic_context_loading'}
          preferenceDigest={loadedAcademicContext?.preferenceDigest ?? 'preference_context_loading'}
          preferenceProfile={convProfileRef.current}
          conversationReady={academicContextPhase === 'ready' && Boolean(loadedAcademicContext || !initializePlanningContext)}
          sendConversationFn={sendConversationWithPanel}
          localContextVersion={statusVersion + preferenceVersion}
          currentDegreeYear={currentDegreeYear}
          onCurrentDegreeYearChange={onCurrentDegreeYearChange}
          onAcademicContextMissing={onAcademicContextMissing}
          courseScopes={[
            { id: 'early-years', label: 'קורסי שנים א׳–ב׳', courseIds: earlyYearCoursesFor(programId).map((course) => course.courseId) },
            { id: 'board', label: 'הקורסים בלוח הנוכחי', courseIds: [...new Set(current.semesters.flatMap((semester) => semester.courses.map((course) => course.courseId)))] },
          ].filter((scope) => scope.courseIds.length > 0)}
          onAcademicContextUpdated={(update, info) => {
            // The assistant changed stored preferences or status without delivering a new
            // proposal: a proposal already on the board was built with the old ones.
            if (!info?.withProposal && proposal) {
              // Stale for the right reason: preferences and academic status are separate revisions.
              if (update.preference_digest !== loadedAcademicContext?.preferenceDigest) {
                const panelClean = preferenceVersion === acceptedPreferenceVersionRef.current
                updatePreferenceVersion()
                // Not a panel edit: keep hydration from the stored copy working.
                if (panelClean) acceptedPreferenceVersionRef.current += 1
              }
              if (update.academic_status_digest !== loadedAcademicContext?.academicStatusDigest) {
                markAcademicStatusChangedByAssistant()
              }
            }
            handleAcademicContextUpdated(update)
          }}
          onProposalReady={acceptConversationProposal}
          onShowProposal={() => {
            // The proposal sits right under the conversation, in this same panel.
            // block:'nearest' — the proposal is already in this panel; scrolling
            // overflow-hidden ancestors to 'start' shoved the chat/composer out of view.
            document.getElementById('plan-proposal')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
          }}
          courseNameById={Object.fromEntries([
            ...earlyYearCoursesFor(programId).map((course) => [course.courseId, course.nameHe]),
            ...Object.entries(current?.courseCatalog ?? {}).map(([id, course]) => [id, course.nameHe ?? null]),
          ])}
          preferenceContent={preferenceContent(profilePortalTarget === undefined ? 'all' : 'planning')}
        />
        {genPhase === 'done' && proposal && (
          <ProposalView
            draft={draft ?? buildDraftVM(proposal, current)}
            intentOutcome={proposal.intentOutcome}
            semesterLoads={selectedAlternative?.semesterLoads}
            degreeHours={selectedAlternative?.degreeHours ?? null}
            degreeRequiredHours={degreeRequirements?.totalRequiredHours ?? adaptRequirementsFromModel(current)?.totalRequiredHours ?? null}
            removed={removed}
            stale={stale}
            staleReason={staleReason}
            canApply={canApply && applyPhase === 'idle' && !bmeReview}
            applying={applyPhase === 'applying'}
            applyError={applyError}
            onApply={apply}
            onReject={clearProposal}
            alternatives={proposal.alternatives}
            unresolvedConflictsHe={proposal.unresolvedConflictsHe}
            projectedPlacements={proposal.projectedPlacements}
            selectedAlternativeId={selectedAlternativeId}
            onSelectAlternative={setSelectedAlternativeId}
            courseNameById={Object.fromEntries(Object.entries(current.courseCatalog).map(([id, course]) => [id, course.nameHe || null]))}
          />
        )}

        <AgentContextStatus messages={messages} academicContextPhase={academicContextPhase} />
      </aside>)}
    </div>
  )
}

