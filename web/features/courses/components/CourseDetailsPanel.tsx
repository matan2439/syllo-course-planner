'use client'

import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { CourseDetailsVM } from '../../../lib/course-details'
import { offeringStatus } from '../../../lib/repository'
import { Badge } from '../../../components/ui'
import CourseAiChat, { type StudentContext } from './CourseAiChat'
import CourseGradesSection from './CourseGradesSection'
import CourseNotesSection from './CourseNotesSection'
import { useCourseInsights, type CourseInsightsFetch } from '../hooks/use-course-insights'
import { CLOSE_PANELS_EVENT } from '../../billing/ai_access'
import { semesterTitleHe } from '../../../lib/planner/board-vm'
import RepositoryCourseEvidence from './RepositoryCourseEvidence'
import { useLocale } from '../../locale/LocaleProvider'
import { courseDisplayName } from '../../../lib/course-names'
import { semesterLabel } from '../../locale/semester-label'

const SEMESTER_LABELS: Record<string, string> = {
  A: 'סמ׳ א׳',
  B: 'סמ׳ ב׳',
}

/**
 * Next-native, read-only course-details modal. Self-contained and decoupled:
 * it holds no reference to the planner's board state, so opening or closing it
 * can never mutate the canonical planner. Fed a CourseDetailsVM (see
 * lib/course-details.ts) from the repository or a board card. Null course renders nothing.
 *
 * Motion: a single subtle scale+fade entrance (~160ms, Emil-restraint for a
 * productivity surface). The global `prefers-reduced-motion` rule in globals.css
 * freezes it — no per-component opt-out (see web/README.md).
 */
export default function CourseDetailsPanel({
  course,
  onClose,
  programId,
  getStudentContext,
  insightsFetch,
}: {
  course: CourseDetailsVM | null
  onClose: () => void
  /** Required for grades and the course co-pilot; omit only where no program context exists yet. */
  programId?: string
  /** The student's planning context, so the co-pilot answers for this student (planner only). */
  getStudentContext?: () => StudentContext | undefined
  /** Test seam for the insights request. */
  insightsFetch?: CourseInsightsFetch
}) {
  const { t, locale, dir } = useLocale()
  const closeRef = useRef<HTMLButtonElement>(null)
  const insights = useCourseInsights(course?.id ?? null, programId, insightsFetch)

  // Keep focus changes tied to the dialog lifecycle, not callback identities.
  useEffect(() => {
    if (!course) return
    const trigger = document.activeElement
    closeRef.current?.focus()
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [course])

  // Sign-in / buy-credits buttons (e.g. in this panel's AI chat) close it to reveal their UI.
  useEffect(() => {
    if (!course) return
    window.addEventListener(CLOSE_PANELS_EVENT, onClose)
    return () => window.removeEventListener(CLOSE_PANELS_EVENT, onClose)
  }, [course, onClose])

  if (!course || typeof document === 'undefined') return null

  // The course card's filter metadata may have no assessment (especially a
  // mandatory course on the board). Show separately only verified source-scoped
  // assessment facts for this same card, never an unscoped/current-group claim.
  const officialAssessment = insights.status === 'ready' && insights.data.course_id === course.id
    ? insights.data.syllabus?.board : null
  const scopedAssessment = officialAssessment?.assessment_scope && officialAssessment.assessment_he &&
    officialAssessment.url && officialAssessment.url === course.syllabusUrl ? officialAssessment : null

  // Escape transformed/scrolling drawers and stay above their sticky controls.
  return createPortal(
    <div
      className="course-detail-overlay fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('פרטי קורס', 'Course details')}
        dir={dir}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
            return
          }
          if (event.key !== 'Tab') return
          // The dialog contains close buttons and an optional syllabus link.
          const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (first && last && document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault()
            const nextFocus = event.shiftKey ? last : first
            nextFocus.focus()
          }
        }}
        className="course-detail-panel relative flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] backdrop-blur-sm shadow-[var(--shadow-premium)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold leading-snug">{courseDisplayName(course, locale)}</h2>
            {locale === 'en' && courseDisplayName(course, locale) === `Course ${course.id}` && <small><OriginalSource value={course.name} /></small>}
            <span
              dir="ltr"
              className="mt-0.5 block font-mono text-[11px] tracking-tight text-[var(--text-muted)]"
            >
              {course.id}
            </span>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t('סגור', 'Close')}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-2 py-1 text-sm text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4 text-sm">
          {(course.weeklyHours != null ||
            course.credits != null ||
            course.offered.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {course.weeklyHours != null && (
                <Badge>{course.weeklyHours} {t('ש״ש', 'weekly hrs')}</Badge>
              )}
              {course.credits != null && (
                <Badge>{course.credits} {t('נ״ז', 'credits')}</Badge>
              )}
              {course.offered.map((s) => (
                <Badge key={s} variant="purple">
                  {locale === 'he' ? SEMESTER_LABELS[s] ?? semesterTitleHe(s) : s === 'A' || s === 'B' ? `Semester ${s}` : semesterLabel(s, s, locale)}
                </Badge>
              ))}
            </div>
          )}

          {course.offered.length === 0 && (
            <Field label={t('סמסטרי הצעה', 'Offered semesters')}>
              <span className="text-[var(--text-muted)]">
                {offeringStatus(course) === 'not_offered_this_year'
                  ? t('הקורס לא מוצע השנה לפי נתוני האוניברסיטה, ולכן אי אפשר לשבץ אותו בלוח. ייתכן שיוצע בשנה אחרת.', 'Not offered this year according to the university. Cannot be added; it may be offered another year.')
                  : t('אין נתון רשמי על סמסטר ההצעה של הקורס, ולכן אי אפשר לשבץ אותו בלוח בינתיים.', 'Offering not verified. Cannot be added yet.')}
              </span>
            </Field>
          )}

          {course.category && (
            <Field label={t('קטגוריה', 'Category')}>
              <span className="text-[var(--text-muted)]">{locale === 'en' && /[\u0590-\u05ff]/.test(course.category) ? <OriginalSource value={course.category} /> : course.category}</span>
            </Field>
          )}

          <Field label={t('דרישות קדם', 'Prerequisites')}>
            {course.prerequisites.length === 0 ? (
              course.prerequisiteStatus === 'verified_none' ? (
                <span className="text-[var(--text-muted)]">{t('אין דרישות קדם', 'No prerequisites')}</span>
              ) : (
                <span className="text-[var(--text-muted)]">{t('לא ידוע — לא נמצא מידע מאומת על דרישות קדם לקורס זה', 'Unknown — no verified prerequisite information')}</span>
              )
            ) : course.prerequisitesLabel ? (
              <span className="text-[var(--text-muted)]">{locale === 'en' && /[\u0590-\u05ff]/.test(course.prerequisitesLabel) ? <OriginalSource value={course.prerequisitesLabel} /> : course.prerequisitesLabel}</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {course.prerequisites.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded-full bg-black/[.04] px-2 py-0.5 text-[11px] text-[var(--text-muted)] dark:bg-white/[.06]"
                  >
                    {p.name ? courseDisplayName({ id: p.id, name: p.name }, locale) : p.id}
                    {p.name && (
                      <span dir="ltr" className="font-mono opacity-60">
                        {p.id}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </Field>

          {/* Always shown: missing assessment/average data must read as
              "unknown", not silently disappear (same pattern as prerequisites). */}
          <Field label={t('נתונים ששימשו לסינון במאגר', 'Evidence used by repository filters')}>
            <RepositoryCourseEvidence course={course} detailed />
          </Field>

          {scopedAssessment && (
            <Field label={t('הערכה במקור הרשמי המקושר', 'Assessment in the linked official source')}>
              <p className="text-[var(--text-muted)]">{locale === 'en' ? <OriginalSource value={scopedAssessment.assessment_he ?? ''} /> : scopedAssessment.assessment_he}</p>
              <p className="text-xs text-[var(--text-muted)]">{t('אין בכך אישור להרכב הציון או לקבוצות אחרות.', 'This does not confirm grading weights or other groups.')}</p>
            </Field>
          )}

          {programId && <CourseGradesSection key={`grades-${course.id}`} insights={insights} />}
          <CourseNotesSection key={`notes-${course.id}`} courseId={course.id} />

          {programId && (
            <CourseAiChat
              key={`chat-${course.id}`}
              programId={programId}
              course={course}
              suggestions={insights.status === 'ready' ? insights.data.suggestions_he : insights.status === 'loading' ? null : []}
              getStudentContext={getStudentContext}
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
          {course.syllabusUrl ? (
            <a
              href={course.syllabusUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-xs font-medium text-[var(--purple)] transition-opacity duration-150 hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
            >
              {t('סילבוס ↗', 'Syllabus ↗')}
            </a>
          ) : (
            <span className="text-xs text-[var(--text-muted)]">
              {t('אין קישור סילבוס', 'No syllabus link')}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
          >
            {t('סגור', 'Close')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function OriginalSource({ value }: { value: string }) {
  return <span className="block text-xs"><span className="block">Original source (Hebrew)</span><bdi lang="he" dir="rtl">{value}</bdi></span>
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold text-[var(--text)]">
        {label}
      </div>
      {children}
    </div>
  )
}
