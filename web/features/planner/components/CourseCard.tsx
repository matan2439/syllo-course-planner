import type { CourseVM } from '../../../lib/board'
import { useState } from 'react'
import { Badge, Card } from '../../../components/ui'
import { writeBoardDrag, type PlannerDragPayload } from '../../../lib/planner/drag-payload'
import { categoryAccentClass, categoryAccentStyle } from '../../courses/components/course-category'
import { MARKER_LABEL } from '../constants'
import { useLocale } from '../../locale/LocaleProvider'
import { courseDisplayName } from '../../../lib/course-names'
import { isGatewayPlaceholderId } from '../../../../shared/planner/gateway-placeholder'

const TYPE_LABELS: Record<string, string> = {
  mandatory: 'חובה',
  elective: 'בחירה',
}

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'קל',
  medium: 'בינוני',
  hard: 'קשה',
  very_hard: 'קשה מאוד',
}
/** How a card differs from the committed plan while a proposal is previewed. "moving"/"removed" cards are the student's own placements, still in place. */
const DIFF_LABELS: Record<NonNullable<CourseVM['diffMarker']>, [string, string]> = {
  new: [MARKER_LABEL.new ?? 'חדש', 'New'],
  moved: [MARKER_LABEL.moved ?? 'הוזז', 'Moved'],
  moving: ['יעבור בהצעה', 'Moves in the proposal'],
  removed: ['יוסר בהצעה — רק באישורכם', 'Removed in the proposal — only if you approve'],
}
const ENGLISH_LABELS: Record<string, string> = {
  mandatory: 'Required', elective: 'Elective', easy: 'Easy', medium: 'Moderate', hard: 'Hard', very_hard: 'Very hard',
}

export default function CourseCard({ course, onRemove, onMove, onSelect, moveDestinations, mutationPending = false, onDragStateChange }: {
  course: CourseVM
  onRemove?: (courseId: string) => void
  onMove?: (courseId: string, semesterId: string) => void
  /** Opens the read-only details panel (with the per-course AI chat) for this course. */
  onSelect?: (course: CourseVM) => void
  moveDestinations?: Array<{ semesterId: string; label: string }>
  mutationPending?: boolean
  onDragStateChange?: (drag: PlannerDragPayload | null) => void
}) {
  const { t, locale } = useLocale()
  const displayName = isGatewayPlaceholderId(course.id)
    ? t(course.name, `Shaar Ruach course — not chosen yet (placeholder ${(course.name.match(/\d+/) ?? [''])[0]})`)
    : courseDisplayName(course, locale)
  const [dragging, setDragging] = useState(false)
  // Missing offering data must still reach server validation, which owns
  // prerequisite, offering and load legality. A known empty list means the
  // course is unavailable. An annual course
  // spans both halves of its year as one atomic placement — it lists both as
  // "offered" (so each half's card is individually legal), but it must never
  // be independently moved or split, so it never advertises a destination.
  const offeredSemesters = course.offeredSemesters
  const availableMoveDestinations = course.isAnnual
    ? []
    : moveDestinations?.filter((destination) => offeredSemesters === undefined || offeredSemesters.includes(destination.semesterId))
  const movable = Boolean(onMove) &&
    Boolean(availableMoveDestinations?.length) && !mutationPending
  const allowedSemesterIds = availableMoveDestinations?.map(({ semesterId }) => semesterId) ?? []

  const announceDragPreview = () => {
    onDragStateChange?.({ kind: 'board', courseId: course.id, allowedSemesterIds })
  }

  return (
    <div
      draggable={movable}
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      aria-label={onSelect ? t(`פרטים על ${courseDisplayName(course, locale)}`, `Details for ${courseDisplayName(course, locale)}`) : undefined}
      className={[movable ? 'planner-drag-source' : '', onSelect ? 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)] rounded-xl' : ''].filter(Boolean).join(' ') || undefined}
      data-dragging={dragging ? 'true' : undefined}
      data-category={course.categoryId ?? undefined}
      data-highlight-id={`course:${course.id}`}
      onClick={(event) => {
        if (!onSelect) return
        if ((event.target as HTMLElement | null)?.closest('button,summary,a,input,textarea,select,[data-drag-handle]')) return
        onSelect(course)
      }}
      onKeyDown={(event) => {
        if (!onSelect) return
        if (event.target !== event.currentTarget) return
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        onSelect(course)
      }}
      onDragStart={(event) => {
        if (!movable) return
        if ((event.target as HTMLElement | null)?.closest('button,summary,a,input,textarea,select')) {
          event.preventDefault()
          return
        }
        setDragging(true)
        event.dataTransfer.effectAllowed = 'move'
        writeBoardDrag(event.dataTransfer, course.id, allowedSemesterIds)
        announceDragPreview()
      }}
      onDragEnd={() => {
        setDragging(false)
        onDragStateChange?.(null)
      }}
    >
    <Card style={categoryAccentStyle(course.categoryId)} className={`group px-3.5 py-3 transition-[transform,box-shadow,border-color] duration-150 ease-out hover:-translate-y-px hover:border-purple-500/30 hover:shadow-[var(--shadow-premium)] ${onSelect ? 'cursor-pointer' : ''} ${categoryAccentClass(course.categoryId)}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold leading-snug">{displayName}</h3>
        {course.hasWarnings && (
          <span
            aria-label={t('קיימת אזהרה לקורס זה', 'This course has a warning')}
            title={t('קיימת אזהרה לקורס זה', 'This course has a warning')}
            className="mt-0.5 size-2 shrink-0 rounded-full bg-amber-400"
          />
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge variant={course.type === 'mandatory' ? 'purple' : 'neutral'}>
          {t(TYPE_LABELS[course.type] ?? course.type, ENGLISH_LABELS[course.type] ?? course.type)}
        </Badge>
        {course.diffMarker && (
          <Badge variant="warn">{t(...DIFF_LABELS[course.diffMarker])}</Badge>
        )}
        {course.isAnnual && (
          <Badge variant="purple">{t('שנתי (א׳+ב׳)', 'Annual (A+B)')}</Badge>
        )}
        {course.weeklyHours != null && (
          <Badge>{course.weeklyHours} {t('ש״ש', 'weekly hours')}</Badge>
        )}
        {course.difficulty && (
          <Badge variant="warn">
            {t(DIFFICULTY_LABELS[course.difficulty] ?? course.difficulty, ENGLISH_LABELS[course.difficulty] ?? course.difficulty)}
          </Badge>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span dir="ltr" className="font-mono tracking-tight">
          {course.id}
        </span>
        {course.syllabusUrl && (
          <a
            href={course.syllabusUrl}
            target="_blank"
            rel="noreferrer"
            className="-my-2 inline-block px-1 py-2 opacity-70 transition-[opacity,color] duration-150 hover:text-[var(--purple)] hover:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
          >
            {t('סילבוס ↗', 'Syllabus ↗')}
          </a>
        )}
      </div>
      {movable && (
        <div className="mt-2 flex items-center border-t border-[var(--border)] pt-2">
          <span
            data-drag-handle
            draggable={movable}
            title={t('גררו את הקורס לסמסטר אחר', 'Drag this course to another semester')}
            aria-label={t(`גרור את ${courseDisplayName(course, locale)} לסמסטר אחר`, `Drag ${courseDisplayName(course, locale)} to another semester`)}
            className="planner-drag-handle text-[11px] text-[var(--text-muted)]"
          >
            {t('⠿ גרור להעברה', '⠿ Drag to move')}
          </span>
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          disabled={mutationPending}
          aria-label={t(`הסר ${courseDisplayName(course, locale)} מהלוח`, `Remove ${courseDisplayName(course, locale)} from board`)}
          onClick={() => onRemove(course.id)}
          // min-h-11 = 44px touch target, the phone standard used by the
          // bottom bar/catalog notice; on touch this button (and the move
          // chips below) is the only remove/move path — HTML5 drag is not.
          className="mt-2 inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)] disabled:opacity-50"
        >
          {t('הסר מהלוח', 'Remove from board')}
        </button>
      )}
      {onMove && availableMoveDestinations && availableMoveDestinations.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer py-3.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
            {t(`אפשרויות העברה עבור ${courseDisplayName(course, locale)}`, `Move options for ${courseDisplayName(course, locale)}`)}
          </summary>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {availableMoveDestinations.map((destination) => (
              <button
                key={destination.semesterId}
                type="button"
                disabled={mutationPending}
                aria-label={t(`העבר ${courseDisplayName(course, locale)} אל ${destination.label}`, `Move ${courseDisplayName(course, locale)} to ${destination.label}`)}
                onClick={() => onMove(course.id, destination.semesterId)}
                className="inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--border)] px-3.5 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)] disabled:opacity-50"
              >
                {destination.label}
              </button>
            ))}
          </div>
        </details>
      )}
    </Card>
    </div>
  )
}
