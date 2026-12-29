import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { fromHalfHours, type BoardModel, type GeneratedPlanModel } from '../../../../shared/planner/model'
import { boardModelToVM } from '../../../lib/planner/board-vm'
import type { CourseVM } from '../../../lib/board'
import type { PlannerDragPayload } from '../../../lib/planner/drag-payload'
import { adaptRequirementsFromModel } from '../../../lib/requirements'
import AlternativeBoardSwitcher from './AlternativeBoardSwitcher'
import NativePlannerBoard from './NativePlannerBoard'
import type { LegendCategory } from './CategoryLegend'
import ProgressBadge, { type CategoryProgress } from './ProgressBadge'
import { buildQuotaBreakdown } from '../lib/quota-overflow'
import { GATEWAY_CATEGORY_ID } from '../../../../shared/planner/gateway-placeholder'
import { alignPreviewRequirements, completedHoursBeyondBoard, unnamedCompletedHours } from '../lib/completed-credit'
import { useLocale } from '../../locale/LocaleProvider'

type Highlight = { semesterId: string; key: number } | null

type DiffMarker = NonNullable<CourseVM['diffMarker']>

function withDiffMarkers(board: ReturnType<typeof boardModelToVM>, markers?: Readonly<Record<string, DiffMarker>>) {
  if (!markers) return board
  return {
    ...board,
    semesters: board.semesters.map((semester) => ({
      ...semester,
      courses: semester.courses.map((course) => {
        const diffMarker = markers[`${semester.id}|${course.id}`]
        return diffMarker ? { ...course, diffMarker } : course
      }),
    })),
  }
}

/**
 * The board with its progress badge and, when a proposal offers several plans, the switcher.
 * Changed cards carry a marker while previewing. Existing courses and repository
 * drops still edit the committed board; draft-only courses remain read-only.
 */
export default function CurrentPlanSection({
  current, previewBoard, diffMarkers, alternatives, selectedAlternativeId, onSelectAlternative, stale,
  commitManualRemove, commitManualAdd, commitManualMove, selectBoardCourse, manualEditPhase,
  activeDrag, rejectedDrop, justPlaced, onDragStateChange, completedCredit, completedCategoryCounts = {}, priorHours,
  onAddSemester, removableSemesterIds, onRemoveSemester, companion, legendCategories, projectedSemesterIds, onRequestAddCourse,
  previewDegreeHours,
}: {
  /** Degree total the server engine validated for the previewed alternative; badge shows it verbatim. */
  previewDegreeHours?: number | null
  projectedSemesterIds?: ReadonlySet<string>
  current: BoardModel
  legendCategories?: readonly LegendCategory[]
  /** The proposal (or selected alternative) applied to the current board, or null when none is being previewed. */
  previewBoard: BoardModel | null
  /** `${semesterId}|${courseId}` → how that placement differs from the committed plan (preview only). */
  diffMarkers?: Readonly<Record<string, DiffMarker>>
  alternatives: GeneratedPlanModel['alternatives']
  selectedAlternativeId: string | null
  onSelectAlternative: (candidateId: string) => void
  stale: boolean
  commitManualRemove: (courseId: string) => void
  commitManualAdd: (semesterId: string, courseId?: string) => void
  commitManualMove: (courseId: string, semesterId: string) => void
  selectBoardCourse: (course: CourseVM) => void
  manualEditPhase: 'idle' | 'saving'
  activeDrag?: PlannerDragPayload | null
  rejectedDrop: Highlight
  justPlaced: Highlight
  onDragStateChange?: (drag: PlannerDragPayload | null) => void
  /** Completed course → credit hours; those not on the shown board count toward progress. */
  completedCredit?: Readonly<Record<string, number>>
  /** Category id → completed courses the student counted without naming them (e.g. שער רוח). */
  completedCategoryCounts?: Readonly<Record<string, number>>
  /** Entered prior-hours total, incl. any hours-only exemption (e.g. Rover 2 ש״ש); see completed-credit.ts. */
  priorHours?: number | null
  onAddSemester?: () => void
  removableSemesterIds?: ReadonlySet<string>
  onRemoveSemester?: (semesterId: string) => void
  /** Another window's read-only columns in the same scrolling row ("whole degree" view). */
  companion?: { placement: 'before' | 'after'; node: ReactNode }
  /** Opens the course catalog from an empty semester's add-course CTA. */
  onRequestAddCourse?: (semesterId: string) => void
}) {
  const { t } = useLocale()
  // The progress badge lives in the shell's top bar when the page provides the slot; inline otherwise.
  const [progressSlot, setProgressSlot] = useState<HTMLElement | null>(null)
  useEffect(() => { setProgressSlot(document.getElementById('shell-progress-slot')) }, [])
  const shown = previewBoard ?? current
  const onBoard = new Set(shown.semesters.flatMap((semester) => semester.courses.map((course) => course.courseId)))
  // The unnamed category counter ("שער רוח שהשלמתי") is a total: named completed
  // courses in the category are already inside it, and its remaining hours are
  // already inside the server planned hours — count that credit once.
  const namedCompletedByCategory: Record<string, number> = {}
  for (const id of Object.keys(completedCredit ?? {})) {
    const categoryId = shown.courseCatalog[id]?.programCategoryId
    if (categoryId) namedCompletedByCategory[categoryId] = (namedCompletedByCategory[categoryId] ?? 0) + 1
  }
  const courseHoursByCategory: Record<string, (number | null)[]> = {}
  for (const course of Object.values(shown.courseCatalog)) {
    if (!course.programCategoryId) continue
    const hours = course.halfHours == null ? null : fromHalfHours(course.halfHours)
    ;(courseHoursByCategory[course.programCategoryId] ??= []).push(hours)
  }
  const unnamedHours = unnamedCompletedHours({
    counts: completedCategoryCounts, namedCompletedByCategory, courseHoursByCategory,
  })
  const completedHours = completedHoursBeyondBoard({
    completedCredit, onBoardIds: onBoard, priorHours,
    unnamedCompletedHours: unnamedHours,
  })
  const adaptedRequirements = adaptRequirementsFromModel(shown)
  // Previewing a proposal: the badge must show the total the engine validated,
  // not planned(augmented board) + entered prior, which double-counts credit.
  const requirements = adaptedRequirements && previewBoard
    ? alignPreviewRequirements(adaptedRequirements, completedHours, previewDegreeHours)
    : adaptedRequirements
  // Per category: the courses the server counted on the board, plus completed courses the catalog files
  // under that category, plus unnamed completed ones. Only display sums; the rules stay server-side.
  const hoursOf = (id: string) => {
    const half = shown.courseCatalog[id]?.halfHours
    return completedCredit?.[id] ?? (half == null ? 0 : fromHalfHours(half))
  }
  const completedIds = Object.keys(completedCredit ?? {})
  const categoryProgress: Record<string, CategoryProgress> = Object.fromEntries((requirements?.categories ?? []).map((c) => {
    const ids = new Set([
      ...c.selectedCourseIds,
      ...completedIds.filter((id) => shown.courseCatalog[id]?.programCategoryId === c.id),
    ])
    const hours = [...ids].reduce((sum, id) => sum + hoursOf(id), 0)
    const unnamed = Math.max(0, (completedCategoryCounts[c.id] ?? 0) - (namedCompletedByCategory[c.id] ?? 0))
    return [c.id, { hours: Math.round(hours * 10) / 10, count: ids.size + unnamed }]
  }))
  // Unified quota breakdown, within and over the quota alike: split the
  // server total (aligned to the validated degreeHours while previewing, so
  // the header, the proposal card and the assistant quote the same total)
  // into completed / unnamed / locked mandatory / שער רוח / flexible hours
  // from the shown placements (display sums only).
  const quotaBreakdown = requirements ? buildQuotaBreakdown({
    plannedHours: requirements.plannedHours,
    completedHours,
    unnamedCompletedHours: unnamedHours,
    totalRequiredHours: requirements.totalRequiredHours,
    // While previewing, placements the proposal would remove/move away stay drawn
    // on the overlay but are not part of the proposal — keep them out of the split.
    placements: shown.semesters.flatMap((semester) => semester.courses
      .filter((course) => {
        const marker = previewBoard ? diffMarkers?.[`${semester.semesterId}|${course.courseId}`] : undefined
        return marker !== 'removed' && marker !== 'moving'
      })
      .map((course) => ({
      courseId: course.courseId,
      hours: course.halfHours == null ? null : fromHalfHours(course.halfHours),
      isMandatory: course.isMandatory || course.courseType === 'mandatory'
        || shown.courseCatalog[course.courseId]?.isMandatory === true,
      isGateway: shown.courseCatalog[course.courseId]?.programCategoryId === GATEWAY_CATEGORY_ID,
    }))),
  }) : null
  const badge = <span data-highlight-id="progress" className="inline-flex"><ProgressBadge requirements={requirements} completedHours={completedHours} categoryProgress={categoryProgress} quotaBreakdown={quotaBreakdown} /></span>
  return (
    <section aria-label={t('התוכנית הנוכחית', 'Current plan')}>
      <div className="planner-current-heading mb-3 flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="planner-current-title text-sm font-bold tracking-tight">{t('התוכנית הנוכחית', 'Current plan')}</h2>
          {progressSlot ? createPortal(badge, progressSlot) : badge}
        </div>
        {previewBoard && <span className="text-xs text-[var(--text-muted)]">{t('תצוגה מקדימה של ההצעה: הקורסים שלכם נשארים במקומם, וההצעה מסומנת עליהם — דבר לא משתנה עד לאישור מפורש', 'Preview: your courses stay where they are and the proposal is marked on top — nothing changes until you approve')}</span>}
      </div>
      {(alternatives?.length ?? 0) >= 2 && (
        <AlternativeBoardSwitcher
          alternatives={alternatives!}
          selectedId={selectedAlternativeId ?? ''}
          onSelect={onSelectAlternative}
          courseNameById={Object.fromEntries(
            Object.entries(current.courseCatalog).map(([id, course]) => [id, course.nameHe || null]),
          )}
          disabled={stale}
        />
      )}
      <NativePlannerBoard
        legendCategories={legendCategories ?? requirements?.categories}
        board={withDiffMarkers(boardModelToVM(previewBoard ?? current), previewBoard ? diffMarkers : undefined)}
        onRemoveCourse={commitManualRemove}
        onAddCourse={(courseId, semesterId) => commitManualAdd(semesterId, courseId)}
        onMoveCourse={commitManualMove}
        editableCourseIds={previewBoard ? new Set(current.semesters.flatMap((semester) => semester.courses.map((course) => course.courseId))) : undefined}
        onSelectCourse={selectBoardCourse}
        mutationPending={manualEditPhase === 'saving'}
        activeDrag={activeDrag}
        rejectedSemesterId={rejectedDrop?.semesterId}
        rejectedDropKey={rejectedDrop?.key}
        justPlacedSemesterId={justPlaced?.semesterId}
        justPlacedKey={justPlaced?.key}
        onDragStateChange={onDragStateChange}
        // Columns change only on the committed board, never while previewing a proposal.
        onAddSemester={previewBoard ? undefined : onAddSemester}
        removableSemesterIds={removableSemesterIds}
        onRemoveSemester={previewBoard ? undefined : onRemoveSemester}
        companion={companion}
        projectedSemesterIds={projectedSemesterIds}
        // Adding starts from the catalog, which edits the committed board — not while previewing.
        onRequestAddCourse={previewBoard ? undefined : onRequestAddCourse}
      />
    </section>

  )
}
