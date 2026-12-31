'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RepositoryVM } from '../../../lib/repository'
import type { DegreeRule } from '../../../../shared/planner/degree-rules'
import type { RequirementsVM } from '../../../lib/requirements'
import NativePlannerJourney, { type ManualAddIntent } from './NativePlannerJourney'
import CompanionWindowBoard from './CompanionWindowBoard'
import { MOBILE_OVERVIEW_EVENT } from './NativePlannerBoard'
import { useCompactPlanner } from '../hooks/use-compact-planner'
import { CLOSE_PANELS_EVENT } from '../../billing/ai_access'
import { AccountPanel, OPEN_PROFILE_EVENT } from '../../auth/AccountButton'
import ProfileIdentityCard from '../../auth/ProfileIdentityCard'
import { getProgram } from '../../../lib/programs'
import { CourseNotesContext, type CourseNotesLibrary } from '../../courses/components/CourseNotesSection'
import SiteTour, { startTour, type TourStep } from '../../tour/SiteTour'
import UnifiedCourseRepository, { type SemesterDestination } from '../../courses/components/UnifiedCourseRepository'
import WeeklyScheduleDrawer from '../../schedule/components/WeeklyScheduleDrawer'
import type { OfficialExamView } from '../../schedule/components/OfficialExamsPanel'
import type { BiddingTimetable } from '../../bidding/timetable-import'
import type { PlannerDragPayload } from '../../../lib/planner/drag-payload'
import { LAST_PROGRAM_KEY } from '../../shell/last-program'
import { scheduleSlotsForBoard, semesterWindowForDegreeYear, semesterWindowSlots, withAddedSemesters, type SemesterWindow } from '../../../lib/planner/semester-window'
import { fetchRepository } from '../../../lib/planner/repository-client'
import { allowedRepositoryDestinations, mergeDegreeRepositories } from '../../../lib/planner/degree-repository'
import { programIdOfBoard } from '../../../../shared/planner/window_board'
import { useCurrentDegreeYear } from '../hooks/use-current-degree-year'
import { useCompletedStudies } from '../hooks/use-completed-studies'
import { useAuth } from '../../auth/AuthProvider'
import { useLocale } from '../../locale/LocaleProvider'
import StudentWorkspaceTools, { type CompletedStudiesStore, type CourseSearchLibrary } from './StudentWorkspaceTools'
import type { BoardSnapshot } from '../lib/saved-plans'
import { EMPTY_WEEKLY_SCHEDULE, weeklyScheduleSchema, type SavedWeeklySchedule } from '../../../../shared/planner/student-workspace'
import type { WeeklyScheduleState } from '../../../lib/planner/schedule-storage'
import { semesterLabel } from '../../locale/semester-label'
import { HIGHLIGHT_EVENT } from '../../../../shared/planner/ui-highlight'

type RailTab = 'courses' | 'agent'
type MainTab = 'board' | 'schedule' | 'bidding'

const MAIN_TABS: ReadonlyArray<{ id: MainTab; label: string }> = [
  { id: 'board', label: 'לוח סמסטרים' },
  { id: 'schedule', label: 'מערכת שעות' },
  { id: 'bidding', label: 'תכנון בידינג' },
]

// The profile is a popover under the header's profile button (OPEN_PROFILE_EVENT), never a rail tab.
// The course catalog and the AI assistant are separate panels with separate
// toolbar buttons — no tab strip inside the rail duplicating those entries.
const MAIN_PANEL_ID: Record<MainTab, string> = { board: 'workspace-panel-journey', schedule: 'workspace-panel-weekly', bidding: 'workspace-panel-bidding' }
const MAIN_TAB_EN: Record<MainTab, string> = { board: 'Semester board', schedule: 'Weekly timetable', bidding: 'Bidding planner' }

const DEFAULT_SEMESTER_DESTINATIONS: readonly SemesterDestination[] = semesterWindowSlots()

type YearsView = SemesterWindow | 'all'
const YEARS_VIEWS: ReadonlyArray<{ id: YearsView; he: string; en: string }> = [
  { id: 'early', he: 'א׳–ב׳', en: 'Years 1–2' },
  { id: 'late', he: 'ג׳ ואילך', en: 'Years 3+' },
  { id: 'all', he: 'כל התואר', en: 'Whole degree' },
]

/**
 * The board a two-year window plans over, with its columns. The course catalog
 * is loaded lazily from /api/repository/<boardId> when the courses panel first
 * opens (both windows' catalogs in the page HTML were most of its weight);
 * `repo` is only for callers that already hold it, e.g. the agent preview.
 */
export type WindowBoard = { boardId: string; repo?: RepositoryVM; semesterDestinations: readonly SemesterDestination[] }

export default function UnifiedPlannerWorkspace({
  programId,
  repo,
  initialPanel = null,
  selectedCourseIds = [],
  onRequestAdd = () => undefined,
  semesterDestinations: programDestinations = DEFAULT_SEMESTER_DESTINATIONS,
  windowBoards = {},
  degreeRules = [],
  degreeRequirements,
}: {
  programId: string
  /** Catalog for the program's own board when the caller already holds it; otherwise fetched on first open. */
  repo?: RepositoryVM
  initialPanel?: RailTab | null
  selectedCourseIds?: readonly string[]
  onRequestAdd?: (courseId: string) => void
  /** The board's real columns — where a course can be placed. */
  semesterDestinations?: readonly SemesterDestination[]
  /** The board each two-year window plans over; a window without one falls back to the program's board. */
  windowBoards?: Partial<Record<SemesterWindow, WindowBoard>>
  degreeRules?: readonly DegreeRule[]
  degreeRequirements?: RequirementsVM | null
}) {
  const { t, dir, locale } = useLocale()
  const mobile = useCompactPlanner()
  const [mobileSetupOpen, setMobileSetupOpen] = useState(false)
  // Profile fact → derived window → the board it plans over and the weekly schedule's four tabs.
  const [currentDegreeYear, setCurrentDegreeYear] = useCurrentDegreeYear()
  // Which years the board shows: one two-year window (editable), or the whole degree, where the
  // other window's board joins the row read-only. Unset = follow the profile's degree year.
  const yearsViewKey = `syllo_years_view_${programId}`
  const [yearsView, setYearsView] = useState<YearsView | null>(null)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(yearsViewKey)
      setYearsView(saved === 'early' || saved === 'late' || saved === 'all' ? saved : null)
    } catch { /* storage unavailable: follow the profile year */ }
  }, [yearsViewKey])
  const chooseYearsView = (view: YearsView) => {
    setYearsView(view)
    try { localStorage.setItem(yearsViewKey, view) } catch { /* best effort */ }
  }
  const hasBothWindows = !!windowBoards.early && !!windowBoards.late
  const semesterWindow: SemesterWindow = hasBothWindows && (yearsView === 'early' || yearsView === 'late')
    ? yearsView : semesterWindowForDegreeYear(currentDegreeYear)
  const companionWindow: SemesterWindow = semesterWindow === 'early' ? 'late' : 'early'
  const companionBoardId = hasBothWindows && (mobile || yearsView === 'all') ? windowBoards[companionWindow]!.boardId : null
  const companionPlacement = companionWindow === 'early' ? 'before' as const : 'after' as const
  // The board's columns as the journey reports them, including semesters the student added past the window.
  const [semesterCourses, setSemesterCourses] = useState<Array<{ semesterId: string; courseIds: string[] }>>([])
  const boardSemesterIds = useMemo(() => semesterCourses.map((s) => s.semesterId), [semesterCourses])
  const { boardId, repo: suppliedRepo, semesterDestinations: catalogDestinations } =
    windowBoards[semesterWindow] ?? { boardId: programId, repo, semesterDestinations: programDestinations }
  // Catalogs fetched on demand, kept per board so switching year windows back is instant.
  const [fetchedRepos, setFetchedRepos] = useState<Record<string, RepositoryVM>>({})
  const [repoLoadFailed, setRepoLoadFailed] = useState<Record<string, boolean>>({})
  const repoRequests = useRef<Set<string>>(new Set())
  const boardRepo = suppliedRepo ?? (boardId === programId ? repo : undefined) ?? fetchedRepos[boardId]
  // The repository is for discovery across the whole degree, not just the
  // currently editable window. Keep the board's actual catalog separately for
  // add/prerequisite validation, and never join another program's board.
  const otherWindow = hasBothWindows ? windowBoards[companionWindow] : undefined
  const otherCatalogId = otherWindow && otherWindow.boardId !== boardId &&
    programIdOfBoard(otherWindow.boardId) === programIdOfBoard(boardId) &&
    programIdOfBoard(boardId) === programId ? otherWindow.boardId : undefined
  const otherRepo = otherCatalogId
    ? otherWindow?.repo ?? (otherCatalogId === programId ? repo : undefined) ?? fetchedRepos[otherCatalogId]
    : undefined
  const displayRepo = useMemo(() => boardRepo && otherRepo ? mergeDegreeRepositories(boardRepo, otherRepo) : boardRepo, [boardRepo, otherRepo])
  const activeCatalogIds = useMemo(() => boardRepo
    ? new Set(boardRepo.categories.flatMap(category => category.courses.map(course => course.id)))
    : undefined, [boardRepo])
  const loadRepo = useCallback((id: string) => {
    if (repoRequests.current.has(id)) return
    repoRequests.current.add(id)
    fetchRepository(id).then(
      (loaded) => {
        setFetchedRepos((old) => ({ ...old, [id]: loaded }))
        setRepoLoadFailed((old) => ({ ...old, [id]: false }))
      },
      () => setRepoLoadFailed((old) => ({ ...old, [id]: true })),
    ).finally(() => repoRequests.current.delete(id))
  }, [])
  const prefetchRepo = () => {
    if (!boardRepo && !repoLoadFailed[boardId]) loadRepo(boardId)
    if (otherCatalogId && !otherRepo && !repoLoadFailed[otherCatalogId]) loadRepo(otherCatalogId)
  }
  const retryRepo = (id: string) => {
    setRepoLoadFailed((old) => ({ ...old, [id]: false }))
    loadRepo(id)
  }
  // Every semester the degree's published boards hold, so the year picker spans the whole degree.
  const degreeSemesterIds = useMemo(
    () => [...programDestinations, ...Object.values(windowBoards).flatMap((w) => w?.semesterDestinations ?? [])].map((d) => d.id),
    [programDestinations, windowBoards])
  const scheduleSemesters = useMemo(
    () => scheduleSlotsForBoard(semesterWindow, boardSemesterIds, catalogDestinations.map((d) => d.id)),
    [semesterWindow, boardSemesterIds, catalogDestinations])
  const semesterDestinations = useMemo(
    () => withAddedSemesters(catalogDestinations, boardSemesterIds), [catalogDestinations, boardSemesterIds])
  // One rail, one open tab. `null` = closed, board only.
  const [railTab, setRailTab] = useState<RailTab | null>(initialPanel)
  // The catalog renders (and loads) only once the courses panel has been opened;
  // before that it would be hundreds of KB of hidden cards in the initial HTML.
  // Once opened it stays mounted, so search/filters survive closing the rail.
  const [coursesOpened, setCoursesOpened] = useState(initialPanel === 'courses')
  useEffect(() => { if (railTab === 'courses') setCoursesOpened(true) }, [railTab])
  useEffect(() => {
    if (railTab !== 'courses') return
    if (!boardRepo && !repoLoadFailed[boardId]) loadRepo(boardId)
    if (otherCatalogId && !otherRepo && !repoLoadFailed[otherCatalogId]) loadRepo(otherCatalogId)
  }, [railTab, boardId, boardRepo, otherCatalogId, otherRepo, repoLoadFailed, loadRepo])
  // Anchored under the header avatar; null = closed. Kept mounted so the journey's portal survives.
  const [profileAnchor, setProfileAnchor] = useState<{ top: number; end: number } | null>(null)
  const profileRef = useRef<HTMLDivElement | null>(null)
  const profileOpen = useRef(false)
  profileOpen.current = profileAnchor !== null
  const openProfile = useCallback(() => {
    const rect = document.querySelector('[data-tour="profile-button"]')?.getBoundingClientRect()
    const rtl = document.documentElement.dir !== 'ltr'
    // The panel is fixed and its max-height is derived from this top, so the
    // top must stay inside the viewport: opened programmatically (setup card,
    // assistant sign-in prompt) while the page is scrolled, the header avatar
    // can sit above the viewport and an unclamped top would push the panel —
    // and its Google sign-in button — past the bottom edge.
    const rawTop = rect ? rect.bottom + 8 : 64
    const top = Math.min(Math.max(8, rawTop), Math.max(8, window.innerHeight - 240))
    setProfileAnchor(rect
      ? { top, end: Math.max(8, rtl ? rect.left : window.innerWidth - rect.right) }
      : { top, end: 16 })
  }, [])
  const [mainTab, setMainTab] = useState<MainTab>('board')
  useEffect(() => {
    try { localStorage.setItem(LAST_PROGRAM_KEY, programId) } catch { /* storage unavailable */ } // lets the landing page resume this plan
  }, [programId])
  // Signed in: the program is part of the account profile too (resumes on any device).
  const { profile, updateProfile, user, loading: authLoading } = useAuth()
  // The planner's board, planning context, and co-pilot digests all belong to one owner
  // (the server resolves auth:<uid> from the cookie). A sign-in, sign-out, or account switch
  // on an open page — or a server that no longer has this owner's context — remounts the
  // journey so everything is re-read for the owner the server now sees. The first session
  // restore does not count: the cookie was already sent with the first reads.
  const ownerId = authLoading ? undefined : (user?.id ?? null)
  const [owner, setOwner] = useState({ id: ownerId, epoch: 0 })
  if (ownerId !== undefined && ownerId !== owner.id) {
    setOwner({ id: ownerId, epoch: owner.id === undefined ? owner.epoch : owner.epoch + 1 })
  }
  const reloadForOwner = () => setOwner((current) => ({ ...current, epoch: current.epoch + 1 }))
  // First-visit setup card: shown until the student acts on it or dismisses
  // it. Completion is remembered per account, like the tour: the legacy
  // global/per-program flags are not attributable to an account, so a new
  // account on a shared device still gets its own clean onboarding, while
  // guests keep honoring those legacy flags. While auth is pending the
  // card stays hidden rather than flashing for a returning account.
  const setupKey = ownerId ? `syllo_setup_done:account:${ownerId}` : 'syllo_setup_done'
  const [showSetup, setShowSetup] = useState(false)
  useEffect(() => {
    if (ownerId === undefined) { setShowSetup(false); return }
    try {
      setShowSetup(localStorage.getItem(setupKey) !== '1'
        && (ownerId !== null || localStorage.getItem(`syllo_setup_done_${programId}`) !== '1'))
    } catch { setShowSetup(false) /* storage unavailable: no card, no memory */ }
  }, [programId, ownerId, setupKey])
  const scopeKey = `${boardId}:${ownerId === undefined ? 'pending' : ownerId ?? 'guest'}`
  const [searchLibrary, setSearchLibrary] = useState<{ scope: string; value: CourseSearchLibrary } | null>(null)
  const onSearchLibrary = useCallback((value: CourseSearchLibrary | null) => {
    setSearchLibrary((old) => value ? { scope: scopeKey, value } : old?.scope === scopeKey ? null : old)
  }, [scopeKey])
  const [notesLibrary, setNotesLibrary] = useState<{ scope: string; value: CourseNotesLibrary } | null>(null)
  const onNotesLibrary = useCallback((value: CourseNotesLibrary | null) => {
    setNotesLibrary((old) => value ? { scope: scopeKey, value } : old?.scope === scopeKey ? null : old)
  }, [scopeKey])
  const [studiesStore, setStudiesStore] = useState<{ scope: string; value: CompletedStudiesStore } | null>(null)
  const onStudiesStore = useCallback((value: CompletedStudiesStore | null) => {
    setStudiesStore((old) => value ? { scope: scopeKey, value } : old?.scope === scopeKey ? null : old)
  }, [scopeKey])
  // Profile facts live per degree program; the board document's copy (older saves) seeds it once.
  const programStudies = useCompletedStudies(programId, ownerId === undefined ? null : `${programId}:${ownerId ?? 'guest'}`)
  const legacyStudies = studiesStore?.scope === scopeKey ? studiesStore.value : null
  const completedStudies = programStudies && legacyStudies?.ready
    ? { ...programStudies, value: programStudies.value ?? legacyStudies.value } : null
  const restorePreparer = useRef<{ scope: string; prepare: () => Promise<void> } | null>(null)
  const onPrepareRestore = useCallback((prepare: (() => Promise<void>) | null) => {
    if (prepare) restorePreparer.current = { scope: scopeKey, prepare }
    else if (restorePreparer.current?.scope === scopeKey) restorePreparer.current = null
  }, [scopeKey])
  const [capturedBoard, setCapturedBoard] = useState<{ scope: string; value: BoardSnapshot } | null>(null)
  const [capturedWeekly, setCapturedWeekly] = useState<{ scope: string; value: SavedWeeklySchedule } | null>(null)
  const [restoredWeekly, setRestoredWeekly] = useState<{ scope: string; value: SavedWeeklySchedule; epoch: number } | null>(null)
  const [capturedBiddingTimetable, setCapturedBiddingTimetable] = useState<{ scope: string; value: BiddingTimetable } | null>(null)
  const officialExamScope = `${scopeKey}:${owner.epoch}:${restoredWeekly?.scope === scopeKey ? restoredWeekly.epoch : 0}`
  const [capturedOfficialExams, setCapturedOfficialExams] = useState<{ scope: string; value: OfficialExamView } | null>(null)
  const onOfficialExamViewChange = useCallback((value: OfficialExamView) => {
    setCapturedOfficialExams(previous => previous?.scope === officialExamScope && previous.value === value
      ? previous : { scope: officialExamScope, value })
  }, [officialExamScope])
  const officialView = capturedOfficialExams?.scope === officialExamScope && capturedOfficialExams.value.programId === programId
    ? capturedOfficialExams.value : null
  const officialBoardIds = semesterCourses.find(s => s.semesterId === officialView?.semesterId)?.courseIds ?? []
  const officialBoardMatches = officialView && [...new Set(officialBoardIds)].sort().join(',') ===
    [...new Set(officialView.courses.map(c => c.courseId))].sort().join(',')
  const officialExamScopeReady = capturedBoard?.scope === scopeKey
  const currentOfficialView = officialExamScopeReady && officialBoardMatches ? officialView : null
  const onBiddingTimetableChange = useCallback((value: BiddingTimetable | null) => {
    setCapturedBiddingTimetable(previous => value ? { scope: scopeKey, value } : previous?.scope === scopeKey ? null : previous)
  }, [scopeKey])
  const onBoardSnapshot = useCallback((value: BoardSnapshot) => setCapturedBoard({ scope: scopeKey, value }), [scopeKey])
  const onWeeklyState = useCallback((value: WeeklyScheduleState) => {
    const parsed = weeklyScheduleSchema.safeParse(value)
    if (parsed.success) {
      setCapturedWeekly({ scope: scopeKey, value: parsed.data })
      // A restored payload seeds a mount once. Subsequent edits must be the seed
      // on a later account/window return, rather than replaying the old restore.
      setRestoredWeekly((previous) => previous?.scope === scopeKey
        && JSON.stringify(previous.value) !== JSON.stringify(parsed.data)
          ? { ...previous, value: parsed.data } : previous)
    }
  }, [scopeKey])
  const onPlanRestored = useCallback((value: SavedWeeklySchedule) => {
    setCapturedBoard(null)
    setCapturedBiddingTimetable(null)
    setCapturedOfficialExams(null)
    setCapturedWeekly({ scope: scopeKey, value })
    setRestoredWeekly((old) => ({ scope: scopeKey, value, epoch: (old?.epoch ?? 0) + 1 }))
    setOwner((current) => ({ ...current, epoch: current.epoch + 1 }))
  }, [scopeKey])
  const onWeeklyHydrated = useCallback((value: SavedWeeklySchedule) => {
    setCapturedBiddingTimetable(null)
    setCapturedOfficialExams(null)
    setCapturedWeekly({ scope: scopeKey, value })
    setRestoredWeekly((old) => ({ scope: scopeKey, value, epoch: (old?.epoch ?? 0) + 1 }))
  }, [scopeKey])
  const accountProgramId = profile ? profile.program_id : undefined
  useEffect(() => {
    if (accountProgramId !== undefined && accountProgramId !== programId) void updateProfile({ program_id: programId })
  }, [accountProgramId, programId, updateProfile])
  const finishSetup = (tab?: RailTab | 'profile') => {
    setShowSetup(false)
    try { localStorage.setItem(setupKey, '1') } catch { /* best effort */ }
    if (tab === 'profile') openProfile()
    else if (tab) setRailTab(tab)
  }
  // Visible confirmation after applying the Years 1–2 skeleton: without it the
  // setup card simply vanished and nothing said the skeleton was on the board.
  const [skeletonNotice, setSkeletonNotice] = useState(false)
  useEffect(() => {
    if (!skeletonNotice) return
    const timer = setTimeout(() => setSkeletonNotice(false), 8000)
    return () => clearTimeout(timer)
  }, [skeletonNotice])
  // Verified prerequisite facts for this window's repository, so a manual add
  // can warn about unmet prerequisites (unknown data never warns). The catalog
  // loads lazily, so before it arrives there is simply nothing to warn from.
  const prerequisiteInfoByCourseId = useMemo(() => Object.fromEntries(
    (boardRepo?.categories ?? []).flatMap((category) => category.courses).map((course) => [course.id, {
      status: course.prerequisiteStatus ?? 'unknown' as const,
      prerequisites: course.prerequisites ?? [],
      expression: course.prerequisiteExpression ?? null,
    }]),
  ), [boardRepo])
  const [manualAddIntent, setManualAddIntent] = useState<ManualAddIntent | null>(null)
  useEffect(() => setManualAddIntent(null), [boardId]) // a pending add targets the previous board's columns
  // Phone catalog add with an explicit target semester: the student stays in
  // the catalog to keep picking, so the placement is confirmed inline at the
  // top of the courses panel instead of by jumping to the board.
  const [catalogAddNotice, setCatalogAddNotice] = useState<{ courseName: string; semesterLabel: string } | null>(null)
  // Semester whose empty-column add button opened the catalog, so its
  // destination is first/highlighted there instead of a fresh choice.
  const [catalogTargetSemesterId, setCatalogTargetSemesterId] = useState<string | null>(null)
  const [committedCourseIds, setCommittedCourseIds] = useState<readonly string[]>(selectedCourseIds)
  const [activeDrag, setActiveDrag] = useState<PlannerDragPayload | null>(null)
  // The assistant lives in the journey (it owns the planning state) and renders into this slot.
  const [agentSlot, setAgentSlot] = useState<HTMLDivElement | null>(null)
  const [profileSlot, setProfileSlot] = useState<HTMLDivElement | null>(null)
  const [biddingSlot, setBiddingSlot] = useState<HTMLElement | null>(null)
  const toggleRef = useRef<HTMLButtonElement | null>(null)
  const railCloseRef = useRef<HTMLButtonElement | null>(null)
  const railWasOpen = useRef(false)

  const requestAdd = (courseId: string, semesterId?: string) => {
    const course = boardRepo?.categories.flatMap((category) => category.courses).find((item) => item.id === courseId)
    if (!course) return // discovery in another window is not permission to place here.
    const semesterIds = allowedRepositoryDestinations(course, semesterDestinations).map(({ id }) => id)
    if (!semesterIds.length || (semesterId && !semesterIds.includes(semesterId))) return
    setManualAddIntent({ courseId, semesterIds: semesterId ? [semesterId] : semesterIds })
    const phone = window.matchMedia?.('(max-width: 1023px)').matches
    if (semesterId && phone) {
      // Course AND target semester already chosen: place it and stay in the
      // catalog (rail open, main tab untouched) so the next pick is one tap
      // away. The card flips to "כבר בלוח" via committedCourseIds once the
      // journey commits; this banner confirms where it went. A prerequisite
      // warning / manual-edit error still pulls the student to the board
      // (onManualAddAttention below), clearing this notice.
      const destination = semesterDestinations.find((d) => d.id === semesterId)
      setCatalogAddNotice({
        courseName: course?.name ?? courseId,
        semesterLabel: semesterLabel(semesterId, destination?.label ?? semesterId, locale),
      })
    } else {
      setCatalogAddNotice(null)
      setMainTab('board') // the semester prompt lives on the board
      // On small screens the repository is a sheet over the board. Reveal the
      // confirmation prompt immediately instead of leaving it behind that sheet.
      if (phone) setRailTab(null)
    }
    onRequestAdd(courseId)
  }

  // The prerequisite warning and manual-edit error render on the board. If
  // one appears while the phone catalog is open (the stay-in-catalog add
  // above), surface it: close the rail, show the board, drop the notice.
  const onManualAddAttention = () => {
    if (!window.matchMedia?.('(max-width: 1023px)').matches || railTab !== 'courses') return
    setCatalogAddNotice(null)
    setMainTab('board')
    setRailTab(null)
  }

  const closeRail = () => {
    const openPanel = railTab
    setCatalogTargetSemesterId(null)
    setCatalogAddNotice(null) // a stale "added" banner must not greet the next catalog open
    setRailTab(null)
    if (window.matchMedia?.('(max-width: 1023px)').matches) {
      document.querySelector<HTMLButtonElement>(`.planner-bottom-tab[data-view="${mainTab}"]`)?.focus()
    } else {
      // Focus returns to the button that owns the panel that was open.
      const ownerButton = document.querySelector<HTMLButtonElement>(`[data-rail-button="${openPanel}"]`)
      ;(ownerButton ?? toggleRef.current)?.focus()
    }
  }

  useEffect(() => {
    const open = (event: Event) => {
      event.preventDefault()
      if (profileOpen.current) setProfileAnchor(null)
      else openProfile()
    }
    window.addEventListener(OPEN_PROFILE_EVENT, open)
    return () => window.removeEventListener(OPEN_PROFILE_EVENT, open)
  }, [openProfile])

  useEffect(() => {
    if (!profileAnchor) return
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setProfileAnchor(null) } }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (profileRef.current?.contains(target) || document.querySelector('[data-tour="profile-button"]')?.contains(target)) return
      setProfileAnchor(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => { document.removeEventListener('keydown', onKeyDown); document.removeEventListener('pointerdown', onPointerDown) }
  }, [profileAnchor])

  // Something on this workspace is being pointed at (lib/highlight.ts): bring its view on screen first.
  useEffect(() => {
    const reveal = (event: Event) => {
      const target = String((event as CustomEvent<{ target?: string }>).detail?.target ?? '')
      const phone = window.matchMedia?.('(max-width: 1023px)').matches
      if (/^(catalog-course:|filter:)/.test(target) || target === 'panel:courses') setRailTab('courses')
      else if (target === 'panel:assistant' || target === 'proposal') setRailTab('agent')
      else if (/^course:/.test(target) || ['saved-plans', 'years-view', 'progress', 'view:board'].includes(target)) {
        setMainTab('board')
        if (phone) setRailTab(null) // on phones the tools sheet covers the board
      } else if (target === 'view:schedule' || target === 'view:bidding') {
        if (phone) setRailTab(null)
      }
    }
    window.addEventListener(HIGHLIGHT_EVENT, reveal)
    return () => window.removeEventListener(HIGHLIGHT_EVENT, reveal)
  }, [])

  useEffect(() => {
    const close = () => { setRailTab(null); setProfileAnchor(null) }
    window.addEventListener(CLOSE_PANELS_EVENT, close)
    return () => window.removeEventListener(CLOSE_PANELS_EVENT, close)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !railTab) return
      event.preventDefault()
      closeRail()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [railTab])

  useEffect(() => {
    if (railTab) setProfileAnchor(null) // one floating panel at a time
    if (railTab && !railWasOpen.current) railCloseRef.current?.focus()
    railWasOpen.current = railTab !== null
  }, [railTab])

  const tourSteps: TourStep[] = [
    { prepare: () => { setRailTab(null); setMainTab('board'); setProfileAnchor(null) }, title: ['ברוכים הבאים ל־Syllo', 'Welcome to Syllo'], body: ['תכננו תואר, מערכת שעות ובידינג. אפשר לדלג ולחזור לסיור מהפרופיל.', 'Plan your degree, timetable and bidding. Skip and relaunch anytime from your profile.'] },
    { target: '.planner-bottom-bar, [data-tour="main-tabs"]', prepare: () => { setMainTab('board'); setRailTab(null) }, title: ['ניווט בין התצוגות', 'Switch views'], body: ['בטלפון כפתור השנים במרכז מציג את כל הסמסטרים. בחרו סמסטר לפרטים.', 'On phones the central Years tab shows all semesters. Tap a semester for details.'] },
    { target: '#workspace-panel-journey', title: ['לוח הסמסטרים', 'Semester board'], body: ['בחרו סמסטר להצגת הקורסים, ופתחו קורס לפרטים. כל שינוי נבדק מול דרישות התואר.', 'Choose a semester to see its courses and open a course for details. Changes are checked against degree rules.'] },
    { target: '[data-tour="saved-plans"]', title: ['תוכניות שמורות', 'Saved plans'], body: ['כל מספר הוא חלופה. לחצו + כדי ליצור עותק.', 'Each number is an alternative. Tap + to make a copy.'] },
    { target: '#workspace-panel-courses', prepare: () => setRailTab('courses'), title: ['מאגר הקורסים', 'Course catalog'], body: ['חפשו קורס, פתחו פרטים והוסיפו לסמסטר מתאים.', 'Find a course, open its details and add it to a suitable semester.'] },
    { target: '#workspace-panel-agent', prepare: () => setRailTab('agent'), title: ['עוזר ה־AI', 'AI assistant'], body: ['ספרו מה חשוב לכם. בדקו את ההצעה לפני החלתה על הלוח.', 'Tell the assistant what matters. Review its proposal before applying it to the board.'] },
    { target: '#workspace-panel-weekly', prepare: () => { setRailTab(null); setMainTab('schedule') }, title: ['מערכת שעות', 'Timetable'], body: ['בחרו קבוצות, בדקו התנגשויות והשוו מועדי מבחנים.', 'Choose groups, check conflicts and compare exam dates.'] },
    { target: '#workspace-panel-bidding', prepare: () => setMainTab('bidding'), title: ['בידינג', 'Bidding'], body: ['תכננו ניקוד ותוצאות לפני ההזנה באתר האוניברסיטה.', 'Plan points and results before entering them on the university site.'] },
    { target: '[data-tour="profile-button"]', prepare: () => { setRailTab(null); setMainTab('board') }, title: ['הפרופיל שלכם', 'Your profile'], body: ['עדכנו שנה, קורסים שהושלמו ופטורים. כאן אפשר להפעיל את הסיור שוב.', 'Update your year, completed courses and exemptions. Relaunch this tour here.'] },
  ]

  return (
    <CourseNotesContext.Provider value={notesLibrary?.scope === scopeKey ? notesLibrary.value : null}>
    <section
      role="region"
      aria-label={t('מרחב תכנון מאוחד', 'Unified planning workspace')}
      dir={dir}
      className="planner-mobile-workspace flex flex-col gap-5"
      data-mobile-view={railTab ?? mainTab}
    >

      <h1 className="sr-only">{t('מרחב התכנון', 'Planning workspace')}</h1>
      {/* Toolbar layout (one bar, three groups): the two panel actions
          first, on the inline-start side the rail/drawer opens from
          (right in RTL) — course catalog (secondary) and AI assistant
          (primary), each opening its own panel; plan context (saved
          plans + years) in the middle; the view switch last, pushed to
          the opposite (inline-end) side. */}
      <div className="planner-mobile-heading">
        <h2>{railTab === 'courses' ? t('קורסים', 'Courses') : railTab === 'agent' ? t('עוזר AI', 'AI assistant') : mainTab === 'board' ? t('מפת התואר', 'Degree overview') : t(MAIN_TABS.find(tab => tab.id === mainTab)!.label, MAIN_TAB_EN[mainTab])}</h2>
        <div className="planner-mobile-heading-actions">
          {showSetup && mainTab === 'board' && railTab === null && mobile && (
            <button type="button" className="planner-mobile-setup-toggle" aria-expanded={mobileSetupOpen} aria-controls="planner-initial-setup" onClick={() => setMobileSetupOpen(value => !value)}>{t('הגדרה', 'Set up')} {mobileSetupOpen ? '−' : '+'}</button>
          )}
          <button type="button" onClick={startTour} aria-label={t('עזרה וסיור באתר', 'Help and site tour')} className="planner-mobile-help">?</button>
        </div>
      </div>
      <div className="planner-toolbar">
        <div className="planner-toolbar-actions">
          <button
            ref={toggleRef}
            type="button"
            aria-controls="workspace-rail"
            aria-expanded={railTab === 'courses'}
            aria-label={railTab === 'courses' ? t('סגור מאגר הקורסים', 'Close course catalog') : t('פתח מאגר הקורסים', 'Open course catalog')}
            onClick={() => (railTab === 'courses' ? closeRail() : setRailTab('courses'))}
            onPointerEnter={prefetchRepo} onFocus={prefetchRepo}
            className="planner-drawer-toggle" data-tour="tools-toggle" data-rail-button="courses" data-highlight-id="button:course-catalog"
          >
            {/* Inline SVG, not a grid text glyph (missing from the UI font
                stack, rendered as an empty rectangle next to the label). */}
            <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
              <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
              <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
              <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
              <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
            </svg>
            <span>{t('מאגר הקורסים', 'Course catalog')}</span>
          </button>
          <button
            type="button"
            aria-controls="workspace-rail"
            aria-expanded={railTab === 'agent'}
            aria-label={railTab === 'agent' ? t('סגור עוזר AI', 'Close AI assistant') : t('פתח עוזר AI', 'Open AI assistant')}
            onClick={() => (railTab === 'agent' ? closeRail() : setRailTab('agent'))}
            className="planner-ai-button" data-tour="ai-button" data-rail-button="agent" data-highlight-id="panel:assistant"
          >
            {/* Inline SVG sparkle (same shape as AccountButton), not a
                sparkle text glyph — missing from the UI font stack. */}
            <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" className="shrink-0">
              <path d="M12 2l2.2 6.3L20.5 10.5l-6.3 2.2L12 19l-2.2-6.3L3.5 10.5l6.3-2.2z" />
              <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
            </svg>
            <span>{t('עוזר AI', 'AI assistant')}</span>
          </button>
        </div>
        {!authLoading && <StudentWorkspaceTools key={scopeKey} programId={boardId}
          snapshot={capturedBoard?.scope === scopeKey ? capturedBoard.value : null}
          weeklySchedule={capturedWeekly?.scope === scopeKey ? capturedWeekly.value : EMPTY_WEEKLY_SCHEDULE}
          prepareRestore={async () => {
            if (restorePreparer.current?.scope !== scopeKey) throw new Error('Planning context is still loading')
            await restorePreparer.current.prepare()
          }}
          onRestored={onPlanRestored} onWeeklyHydrated={onWeeklyHydrated} onSearchLibrary={onSearchLibrary} onNotesLibrary={onNotesLibrary} onStudiesStore={onStudiesStore}
          biddingTarget={biddingSlot}
          biddingTimetable={capturedBiddingTimetable?.scope === scopeKey ? capturedBiddingTimetable.value : null}
          officialExamView={currentOfficialView}
          onOpenTimetable={() => { setMainTab('schedule'); setRailTab(null) }} />}
        {mainTab === 'board' && hasBothWindows && (
          <label className="planner-years" data-highlight-id="years-view">
            <span className={mobile ? 'planner-years-edit-label' : 'sr-only'}>{mobile ? t('עריכה:', 'Edit:') : t('שנים מוצגות', 'Years shown')}</span>
            <select value={!mobile && yearsView === 'all' ? 'all' : semesterWindow} onChange={(e) => chooseYearsView(e.target.value as YearsView)}>
              {YEARS_VIEWS.filter(view => !mobile || view.id !== 'all').map((view) => <option key={view.id} value={view.id}>{t(view.he, view.en)}</option>)}
            </select>
          </label>
        )}
        <div role="tablist" aria-label={t('תצוגת תכנון', 'Planning view')} className="planner-main-tabs" data-tour="main-tabs">
          {MAIN_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`workspace-main-tab-${tab.id}`}
              aria-selected={mainTab === tab.id}
              aria-controls={MAIN_PANEL_ID[tab.id]}
              onClick={() => setMainTab(tab.id)}
              className="planner-rail-tab" data-highlight-id={`view:${tab.id}`}
            >
              {t(tab.label, MAIN_TAB_EN[tab.id])}
            </button>
          ))}
        </div>
      </div>

      <div
        className="planner-workbench min-w-0"
        data-rail-open={railTab !== null}
        data-rail-tab={railTab ?? 'none'}
        data-drag-active={activeDrag ? 'true' : 'false'}
      >
        <div className="planner-main min-w-0">
        {showSetup && mainTab === 'board' && (!mobile || mobileSetupOpen) && (
          <section id="planner-initial-setup" aria-label={t('הגדרה ראשונית', 'Initial setup')} className="planner-setup-card">
            <div className="min-w-0 flex-1 basis-64">
              <h2 className="text-sm font-bold">{t('בואו נתחיל: איפה אתם בתואר?', 'Let’s start: where are you in your degree?')}</h2>
              {/* Exemptions were only explained inside the profile, below the
                  fields they describe — a new student never saw them before
                  choosing how to start. Short version here; the full
                  explanation sits at the top of the profile's studies section. */}
              <details className="planner-setup-exemptions mt-1 text-xs leading-relaxed text-[var(--text-muted)]"><summary>{t('יש לכם פטור?', 'Have an exemption?')}</summary><p className="mt-1">
                {t(
                  'יש פטור? מסמנים אותו בפרופיל, דרך ״סמנו קורסים ופטורים״.',
                  'Have an exemption? Mark it in your profile, via “Mark completed courses & exemptions”.',
                )}
              </p></details>
            </div>
            <div className="planner-setup-actions flex flex-wrap gap-2">
              <button type="button" onClick={() => { setCurrentDegreeYear(1); chooseYearsView('early'); finishSetup(); setSkeletonNotice(true) }} className="planner-setup-primary">{t('מתחיל/ה שנה א׳ — הצג שלד שנים א׳–ב׳', 'Starting Year 1 — show the Years 1–2 skeleton')}</button>
              <button type="button" onClick={() => finishSetup('agent')} className="planner-setup-secondary">{t('ספרו לעוזר', 'Tell the assistant')}</button>
              <button type="button" onClick={() => finishSetup('profile')} className="planner-setup-secondary">{t('סמנו קורסים ופטורים', 'Mark completed courses & exemptions')}</button>
              <button type="button" onClick={() => { finishSetup(); startTour() }} className="planner-setup-secondary">{t('סיור באתר', 'Site tour')}</button>
              <button type="button" onClick={() => finishSetup()} className="planner-setup-dismiss">{t('לא עכשיו', 'Not now')}</button>
            </div>
          </section>
        )}
        {skeletonNotice && mainTab === 'board' && (
          <p role="status" className="planner-setup-notice">
            <span>{t('מוצג שלד שנים א׳–ב׳. אפשר לערוך או לעבור לכל התואר.', 'Showing the Years 1–2 skeleton. Edit it, or switch to the whole degree.')}</span>
            <button type="button" aria-label={t('סגירת האישור', 'Dismiss confirmation')} onClick={() => setSkeletonNotice(false)}>✕</button>
          </p>
        )}
        <div
          id="workspace-panel-journey"
          role="region"
          hidden={mainTab !== 'board'}
          data-board-surface="persistent-drop-target"
          data-board-layout="stable"
          data-drop-surface="semester-table"
          aria-label={t('לוח סמסטרים פעיל', 'Active semester board')}
          className="planner-board-canvas planner-board-canvas-stable min-w-0"
        >
          <NativePlannerJourney
            degreeRules={degreeRules}
            degreeRequirements={degreeRequirements}
            key={`${boardId}:${owner.epoch}`}
            companion={companionBoardId
              ? { placement: companionPlacement, node: <CompanionWindowBoard key={`${companionBoardId}:${owner.epoch}`} boardId={companionBoardId} placement={companionPlacement} onEditWindow={() => chooseYearsView(companionWindow)} /> }
              : undefined}
            programId={boardId}
            degreeSemesterIds={degreeSemesterIds}
            onAcademicContextMissing={reloadForOwner}
            initializePlanningContext
            manualAddIntent={manualAddIntent}
            prerequisiteInfoByCourseId={prerequisiteInfoByCourseId}
            onManualAddSettled={() => setManualAddIntent(null)}
            onManualAddCancelled={() => setManualAddIntent(null)}
            onManualAddAttention={onManualAddAttention}
            onCommittedCourseIdsChange={setCommittedCourseIds}
            onSemestersChange={setSemesterCourses}
            onBoardSnapshot={onBoardSnapshot}
            onPrepareRestore={onPrepareRestore}
            agentOpen={railTab === 'agent'}
            agentPortalTarget={agentSlot}
            profilePortalTarget={profileSlot}
            completedStudies={completedStudies}
            currentDegreeYear={currentDegreeYear}
            onCurrentDegreeYearChange={setCurrentDegreeYear}
            activeDrag={activeDrag}
            onDragStateChange={setActiveDrag}
            onRequestAddCourse={(semesterId) => { setCatalogTargetSemesterId(semesterId); setRailTab('courses') }}
          />
        </div>

        {/* Kept mounted (hidden) so the chosen groups survive switching back to the board. */}
        <section
          id="workspace-panel-weekly"
          aria-label={t('מערכת שעות', 'Timetable')}
          hidden={mainTab !== 'schedule'}
          className="planner-weekly-panel w-full"
        >
          <WeeklyScheduleDrawer
            key={`${scopeKey}:${restoredWeekly?.scope === scopeKey ? restoredWeekly.epoch : 0}`}
            programId={programId}
            storageScope={ownerId ? `${programId}:account:${ownerId}` : ownerId === undefined ? `${programId}:pending` : programId}
            initialState={restoredWeekly?.scope === scopeKey ? restoredWeekly.value : undefined}
            onStateChange={onWeeklyState}
            onBiddingTimetableChange={onBiddingTimetableChange}
            onOfficialExamViewChange={onOfficialExamViewChange}
            officialExamScope={officialExamScope}
            officialExamScopeReady={officialExamScopeReady}
            currentDegreeYear={currentDegreeYear}
            semesterDestinations={scheduleSemesters.map((s) => ({ ...s, label: semesterLabel(s.id, s.label, locale) }))}
            semesterCourses={semesterCourses}
          />
        </section>

        {/* Bidding points/results and the plan's exam dates; content portaled from StudentWorkspaceTools. */}
        <section
          id="workspace-panel-bidding"
          ref={setBiddingSlot}
          aria-label={t('תכנון בידינג', 'Bidding planner')}
          hidden={mainTab !== 'bidding'}
          className="planner-weekly-panel w-full"
        />
        </div>

        <aside
          id="workspace-rail"
          aria-label={t('סרגל כלים', 'Tools panel')}
          data-open={railTab !== null}
          data-drag-pass-through={activeDrag ? 'true' : 'false'}
          aria-hidden={railTab === null}
          inert={railTab === null}
          className="planner-rail min-w-0"
        >
          <div className="planner-rail-header">
            <h2 id="workspace-rail-title" className="planner-rail-title">
              {railTab === 'agent' ? t('עוזר AI', 'AI assistant') : t('מאגר הקורסים', 'Course catalog')}
            </h2>
            <button
              ref={railCloseRef}
              type="button"
              aria-label={railTab === 'agent' ? t('סגור את עוזר ה־AI', 'Close the AI assistant panel') : t('סגור את מאגר הקורסים', 'Close the course catalog panel')}
              onClick={closeRail}
              className="planner-drawer-close"
            >
              × <span>{t('סגור', 'Close')}</span>
            </button>
          </div>

          <div
            id="workspace-panel-courses"
            role="region"
            aria-labelledby="workspace-rail-title"
            hidden={railTab !== 'courses'}
            className="planner-rail-body"
          >
            {catalogAddNotice && (
              <p role="status" aria-live="polite" className="planner-catalog-add-notice">
                <span>{t(
                  `«${catalogAddNotice.courseName}» נוסף ל${catalogAddNotice.semesterLabel}`,
                  `“${catalogAddNotice.courseName}” was added to ${catalogAddNotice.semesterLabel}`,
                )}</span>
                <button
                  type="button"
                  onClick={() => { setCatalogAddNotice(null); setMainTab('board'); setRailTab(null) }}
                  className="planner-catalog-add-notice-action"
                >
                  {t('צפייה בלוח', 'View board')}
                </button>
                <button
                  type="button"
                  aria-label={t('סגירת האישור', 'Dismiss confirmation')}
                  onClick={() => setCatalogAddNotice(null)}
                  className="planner-catalog-add-notice-dismiss"
                >
                  ✕
                </button>
              </p>
            )}
            {coursesOpened && !boardRepo && (repoLoadFailed[boardId] ? (
              <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm">
                <p>{t('לא הצלחנו לטעון את מאגר הקורסים.', 'Could not load the course catalog.')}</p>
                <button type="button" onClick={() => retryRepo(boardId)} className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
                  {t('נסו שוב', 'Try again')}
                </button>
              </div>
            ) : (
              <p role="status" className="p-4 text-sm text-[var(--text-muted)]">{t('טוען את מאגר הקורסים…', 'Loading the course catalog…')}</p>
            ))}
            {coursesOpened && boardRepo && otherCatalogId && (
              <div className="px-1 pb-2 text-xs text-[var(--text-muted)]">
                {!otherRepo ? (repoLoadFailed[otherCatalogId] ? (
                  <div role="alert">
                    {t('מאגר השנים הנוספות לא נטען. מוצגים רק קורסי הלוח הנוכחי.', 'The other years could not load. Showing only the current board catalog.')}
                    <button type="button" onClick={() => retryRepo(otherCatalogId)} className="ms-2 underline">{t('נסו שוב', 'Try again')}</button>
                  </div>
                ) : <p role="status">{t('טוען גם את קורסי השנים הנוספות…', 'Loading courses from the other years…')}</p>) :
                  <p>{t('כל קורסי הבחירה בתואר. הוספה ללוח אפשרית רק בשנים המתאימות.', 'All degree electives. Courses can only be added to an appropriate year window.')}</p>}
              </div>
            )}
            {coursesOpened && displayRepo && <UnifiedCourseRepository
              key={scopeKey}
              repo={displayRepo}
              activeCourseIds={activeCatalogIds}
              companionProgramId={otherCatalogId}
              onSwitchToCompanion={otherCatalogId ? () => { chooseYearsView(companionWindow); setMainTab('board') } : undefined}
              companionYearsLabel={companionWindow === 'early' ? t('א׳–ב׳', 'Years 1–2') : t('ג׳ ואילך', 'Years 3+')}
              savedSearches={searchLibrary?.scope === scopeKey ? searchLibrary.value.searches : []}
              savedSearchesReady={!authLoading && searchLibrary?.scope === scopeKey && searchLibrary.value.ready}
              onSavedSearchesChange={searchLibrary?.scope === scopeKey ? searchLibrary.value.change : undefined}
              programId={boardId}
              selectedCourseIds={committedCourseIds}
              semesterDestinations={semesterDestinations}
              preferredSemesterId={catalogTargetSemesterId}
              onRequestAdd={requestAdd}
              onDragStateChange={setActiveDrag}
            />}
          </div>
          <div
            id="workspace-panel-agent"
            role="region"
            aria-labelledby="workspace-rail-title"
            hidden={railTab !== 'agent'}
            ref={setAgentSlot}
            className="planner-rail-body"
          />
        </aside>
      </div>

      {/* Profile popover: under the header avatar, above everything. */}
      <div
        id="workspace-panel-profile"
        ref={profileRef}
        role="dialog"
        aria-label={t('הפרופיל שלי', 'My profile')}
        hidden={!profileAnchor}
        style={profileAnchor ? { top: profileAnchor.top, insetInlineEnd: profileAnchor.end, maxHeight: `calc(100dvh - ${profileAnchor.top}px - var(--planner-bottom-bar-offset, 0px) - 0.5rem)` } : undefined}
        className="planner-profile-popover"
      >
        <h2 className="mb-3 text-base font-bold">{t('הפרופיל שלי', 'My profile')}</h2>
        <ProfileIdentityCard defaultDegree={[getProgram(programId)?.name, getProgram(programId)?.track].filter(Boolean).join(' · ') || undefined} />
        <section aria-label={t('החשבון שלי', 'My account')} className="mb-5 border-b border-[var(--border)] pb-4 text-sm">
          <AccountPanel showTour onDone={() => setProfileAnchor(null)} />
        </section>
        <div ref={setProfileSlot} />
      </div>

      <SiteTour key={ownerId ?? (authLoading ? 'pending' : 'guest')} steps={tourSteps} ownerId={ownerId} autoStart={Boolean(ownerId)} />

      {/* Phones: the five working views one thumb away (the tabs above and the toolbar are for larger screens). */}
      <nav aria-label={t('ניווט תכנון', 'Planning navigation')} className="planner-bottom-bar">
        {[
          { key: 'schedule', label: 'מערכת', active: mainTab === 'schedule' && railTab === null, go: () => { setMainTab('schedule'); setRailTab(null) } },
          { key: 'courses', label: 'קורסים', active: railTab === 'courses', go: () => setRailTab('courses') },
          { key: 'board', label: 'שנים', active: mainTab === 'board' && railTab === null, go: () => { setMainTab('board'); setRailTab(null); window.dispatchEvent(new Event(MOBILE_OVERVIEW_EVENT)) } },
          { key: 'agent', label: 'עוזר', active: railTab === 'agent', go: () => setRailTab('agent') },
          { key: 'bidding', label: 'בידינג', active: mainTab === 'bidding' && railTab === null, go: () => { setMainTab('bidding'); setRailTab(null) } },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            data-view={item.key}
            data-highlight-id={item.key === 'courses' ? 'panel:courses' : item.key === 'agent' ? 'panel:assistant' : `view:${item.key}`}
            onClick={item.go}
            onPointerEnter={item.key === 'courses' ? prefetchRepo : undefined}
            onFocus={item.key === 'courses' ? prefetchRepo : undefined}
            aria-current={item.active ? 'page' : undefined}
            className="planner-bottom-tab"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              {item.key === 'board' ? <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16M3 9h18"/></> :
                item.key === 'schedule' ? <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h3M14 14h2M8 18h3"/></> :
                item.key === 'courses' ? <><rect x="4" y="4" width="6" height="16" rx="1"/><rect x="13" y="4" width="6" height="16" rx="1"/><path d="M7 8h1M16 8h1"/></> :
                item.key === 'agent' ? <><path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z"/></> :
                <><path d="M5 20V10M12 20V4M19 20v-6"/><path d="M2 10h6M9 4h6M16 14h6"/></>}
            </svg>
            <span>{t(item.label, ({ board: 'Years', schedule: 'Timetable', bidding: 'Bidding', courses: 'Courses', agent: 'Assistant' } as Record<string,string>)[item.key])}</span>
          </button>
        ))}
      </nav>
    </section>
    </CourseNotesContext.Provider>
  )
}
