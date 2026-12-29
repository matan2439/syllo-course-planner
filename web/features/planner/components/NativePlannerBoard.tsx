import { useRef, type ReactNode } from 'react'
import SemesterColumn from './SemesterColumn'
import SemesterColumnHeader from './SemesterColumnHeader'
import AnnualCourseBand from './AnnualCourseBand'
import CategoryLegend, { type LegendCategory } from './CategoryLegend'
import { EmptyState } from '../../../components/ui'
import type { BoardVM, CourseVM } from '../../../lib/board'
import type { PlannerDragPayload } from '../../../lib/planner/drag-payload'
import { annualBandsOf } from '../../../lib/planner/annual-bands'
import { duplicateCoursePlacements, duplicateCourseWarningHe } from '../../../lib/planner/duplicate-courses'
import { useLocale } from '../../locale/LocaleProvider'
import { semesterLabel } from '../../locale/semester-label'

/**
 * Native semester board for the canonical planner. It renders the shared
 * board view model and delegates every manual mutation to the journey's
 * server-authority callbacks. The shared drag intent keeps feedback truthful
 * even when a browser hides DataTransfer contents during dragover.
 *
 * Semesters are grouped into year-pairs (a/b), each its own small CSS grid:
 * both headers in row 1, an annual course's spanning card (if that year has
 * one) in row 2, then each semester's own remaining courses in row 3 — so an
 * annual course sits right under the headers, in the same course-list area
 * as everything else, instead of a separately-styled block elsewhere on the
 * page. A year-pair with no annual course simply has no row 2.
 */
export default function NativePlannerBoard({ board, legendCategories = [], onRemoveCourse, onAddCourse, onMoveCourse, onSelectCourse, mutationPending = false, activeDrag, rejectedSemesterId, rejectedDropKey, justPlacedSemesterId, justPlacedKey, onDragStateChange, readOnly = false, editableCourseIds, onAddSemester, removableSemesterIds, onRemoveSemester, chrome = true, companion, projectedSemesterIds, onRequestAddCourse }: {
  /** Semesters of an academic year whose official timetable is not published: labelled as estimates. */
  projectedSemesterIds?: ReadonlySet<string>
  board: BoardVM
  legendCategories?: readonly LegendCategory[]
  onRemoveCourse?: (courseId: string) => void
  onAddCourse?: (courseId: string, semesterId: string) => void
  onMoveCourse?: (courseId: string, semesterId: string) => void
  /** Opens the read-only details panel (with the per-course AI chat) for a board course. Allowed even in readOnly mode — viewing details is not a mutation. */
  onSelectCourse?: (course: CourseVM) => void
  mutationPending?: boolean
  activeDrag?: PlannerDragPayload | null
  /** The last target refused by server-side academic validation. */
  rejectedSemesterId?: string | null
  /** Changes on every refusal so the target feedback animation restarts. */
  rejectedDropKey?: string | number | null
  /** The semester a manual add/move most recently landed in successfully. */
  justPlacedSemesterId?: string | null
  /** Changes on every successful placement so the confirmation animation restarts. */
  justPlacedKey?: string | number | null
  onDragStateChange?: (drag: PlannerDragPayload | null) => void
  readOnly?: boolean
  /** During an AI preview, only courses already committed can be moved/removed. */
  editableCourseIds?: ReadonlySet<string>
  /** Adds the next semester after the last column (degrees that run long). */
  onAddSemester?: () => void
  /** Empty semesters the student added; only these offer removal. */
  removableSemesterIds?: ReadonlySet<string>
  onRemoveSemester?: (semesterId: string) => void
  /** false: only the year-pair columns, for embedding in another board's row (a read-only companion). */
  chrome?: boolean
  /** Another window's columns shown in the same scrolling row, before or after this board's own. */
  companion?: { placement: 'before' | 'after'; node: ReactNode }
  /** Opens the course catalog from an empty semester's add-course CTA. */
  onRequestAddCourse?: (semesterId: string) => void
}) {
  const { t, locale } = useLocale()
  const scrollRef = useRef<HTMLDivElement>(null)
  const moveSemester = (direction: number) => {
    const scroller = scrollRef.current
    if (!scroller) return
    const columns = Array.from(scroller.querySelectorAll<HTMLElement>('[data-mobile-semester-heading]'))
    const rtl = getComputedStyle(scroller).direction === 'rtl'
    const viewport = scroller.getBoundingClientRect()
    const distance = (column: HTMLElement) => Math.abs((rtl ? column.getBoundingClientRect().right : column.getBoundingClientRect().left) - (rtl ? viewport.right : viewport.left))
    const nearest = columns.reduce((best, column, index) => distance(column) < distance(columns[best]) ? index : best, 0)
    columns[Math.max(0, Math.min(columns.length - 1, nearest + direction))]?.scrollIntoView?.({ block: 'nearest', inline: 'start' })
  }
  if (board.semesters.length === 0) {
    return <EmptyState>{t('נתוני הלוח לתוכנית זו עדיין לא זמינים כאן', 'Board data for this program is not available yet')}</EmptyState>
  }
  const bandByStartIndex = new Map(annualBandsOf(board).map((band) => [band.startIndex, band]))
  const pairs: Array<{ start: number; semesters: typeof board.semesters }> = []
  for (let i = 0; i < board.semesters.length; i += 2) {
    pairs.push({ start: i, semesters: board.semesters.slice(i, i + 2) })
  }

  const columns = <>
      {pairs.map((pair) => {
        const band = bandByStartIndex.get(pair.start)
        return (
          <div
            key={pair.start}
            // Column width/min-width live in globals.css (.planner-year-pair)
            // so phones can widen each semester to 82vw with scroll-snap
            // while wider screens keep the 17rem columns. The pair owns an
            // explicit minimum there: a flex item may otherwise shrink below
            // its grid tracks and paired grids would overlap instead of the
            // outer shell scrolling.
            className={`planner-year-pair planner-year-pair-${pair.semesters.length} grid shrink-0 flex-1`}
          >
            {pair.semesters.map((s, j) => {
              const isLastOverall = pair.start + j === board.semesters.length - 1
              return (
                <div data-mobile-semester-heading key={`${s.id}-header`} style={{ gridColumn: j + 1, gridRow: 1 }} className={`planner-semester-cell min-w-0 border-l border-[var(--border)] ${isLastOverall ? 'border-l-0' : ''}`}>
                  <SemesterColumnHeader
                    semester={s}
                    onRemove={!readOnly && onRemoveSemester && removableSemesterIds?.has(s.id) && !mutationPending
                      ? () => onRemoveSemester(s.id) : undefined}
                    projected={projectedSemesterIds?.has(s.id) ?? false}
                  />
                </div>
              )
            })}
            {band && (
              <AnnualCourseBand
                course={band.course}
                onRemove={readOnly || (editableCourseIds && !editableCourseIds.has(band.course.id)) ? undefined : onRemoveCourse}
                onSelect={onSelectCourse}
              />
            )}
            {pair.semesters.map((s, j) => {
              const isLastOverall = pair.start + j === board.semesters.length - 1
              return (
              <div
                role="listitem"
                key={s.id}
                className={`planner-semester-cell min-w-0 border-l border-[var(--border)] ${isLastOverall ? 'border-l-0' : ''}`}
                style={{ gridColumn: j + 1, gridRow: band ? 3 : 2 }}
              >
                <SemesterColumn
                  semester={s} index={pair.start + j} onRemoveCourse={readOnly ? undefined : onRemoveCourse} onAddCourse={readOnly ? undefined : onAddCourse} onMoveCourse={readOnly ? undefined : onMoveCourse}
                  onSelectCourse={onSelectCourse}
                  editableCourseIds={editableCourseIds}
                  moveDestinations={board.semesters
                    .filter((destination) => destination.id !== s.id)
                    .map((destination) => ({ semesterId: destination.id, label: semesterLabel(destination.id, destination.title, locale) }))}
                  mutationPending={readOnly || mutationPending}
                  activeDrag={readOnly ? null : activeDrag}
                  rejected={rejectedSemesterId === s.id}
                  rejectedKey={rejectedDropKey}
                  justPlaced={justPlacedSemesterId === s.id}
                  justPlacedKey={justPlacedKey}
                  onDragStateChange={readOnly ? undefined : onDragStateChange}
                  onRequestAddCourse={readOnly ? undefined : onRequestAddCourse}
                />
              </div>
              )
            })}
          </div>
        )
      })}
  </>
  if (!chrome) return columns

  const duplicates = duplicateCoursePlacements(board)
  return (
    <div className="flex flex-col gap-2">
    {duplicates.length > 0 && (
      <div role="alert" className="rounded-xl border border-amber-400/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <ul className="flex flex-col gap-1">
          {duplicates.map((duplicate) => (
            <li key={duplicate.courseId}>
              {t(duplicateCourseWarningHe(duplicate),
                `Warning: "${duplicate.name}" (${duplicate.courseId}) appears more than once on the board (${duplicate.semesterTitles.join(', ')}). It counts only once toward the hours quota; remove one placement.`)}
            </li>
          ))}
        </ul>
      </div>
    )}
    {board.semesters.length > 1 && (
      <div className="planner-board-scroll-hint">
        <button type="button" aria-label={t('סמסטר קודם', 'Previous semester')} onClick={() => moveSemester(-1)}>{t('הקודם', 'Previous')}</button>
        <span>{t('סמסטרים', 'Semesters')}</span>
        <button type="button" aria-label={t('סמסטר הבא', 'Next semester')} onClick={() => moveSemester(1)}>{t('הבא', 'Next')}</button>
      </div>
    )}
    <div ref={scrollRef} className="planner-board-scroll overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
    <div
      role="list"
      aria-label={t('לוח סמסטרים', 'Semester board')}
      className="flex min-w-full items-start"
    >
      {companion?.placement === 'before' && companion.node}
      {columns}
      {!readOnly && onAddSemester && (
        <div className="flex shrink-0 items-start border-s border-[var(--border)] p-2">
          <button
            type="button"
            onClick={onAddSemester}
            disabled={mutationPending}
            aria-label={t('הוספת סמסטר', 'Add semester')}
            title={t('הוספת סמסטר אחרי האחרון — למי שמאריך את התואר', 'Add a semester after the last one — for longer degrees')}
            className="grid h-9 w-9 place-items-center rounded-lg border-2 border-dashed border-[var(--border)] text-lg font-bold text-[var(--text-muted)] hover:border-[var(--purple)] hover:text-[var(--text)] disabled:opacity-50"
          >
            +
          </button>
        </div>
      )}
      {companion?.placement === 'after' && companion.node}
    </div>
    </div>
    <CategoryLegend categories={legendCategories} />
    </div>
  )
}
