import { useCallback, useRef, useState } from 'react'
import type { RequirementsVM } from '../../../lib/requirements'
import { categoryAccentColor } from '../../courses/components/course-category'
import { useLocale } from '../../locale/LocaleProvider'
import { useDismissOnOutside } from '../../shell/use-dismiss-on-outside'
import type { QuotaOverflowBreakdown } from '../lib/quota-overflow'

/** Hours and course count toward one requirement category, including completed courses. */
export type CategoryProgress = { hours: number; count: number }

/**
 * Small always-visible header badge showing degree-progress at a glance
 * (hours placed/required + per-category coverage), expandable for detail.
 * Renders the RequirementsVM the server computed (see lib/requirements.ts);
 * `categoryProgress` only adds completed courses the board does not hold.
 */
export default function ProgressBadge({ requirements, completedHours = 0, categoryProgress = {}, quotaOverflow = null }: {
  requirements: RequirementsVM | null
  /** Credit already earned outside the board (e.g. Years 1–2), counted toward the degree. */
  completedHours?: number
  /** Category id → hours and courses counted there (board + completed). */
  categoryProgress?: Readonly<Record<string, CategoryProgress>>
  /** Breakdown when the plan exceeds the degree quota; null when within it. */
  quotaOverflow?: QuotaOverflowBreakdown | null
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismissOnOutside(open, rootRef, close)
  if (!requirements) return null
  // The core header must agree with the subcategory rows below it: those add
  // named completed courses the server snapshot does not know, so sum the
  // core rows the same way and never show less than the server counted.
  const coreCategories = requirements.categories.filter((c) => c.isCore)
  const coreSelected = coreCategories.length
    ? Math.max(
        requirements.core.selected,
        coreCategories.reduce((sum, c) => sum + (categoryProgress[c.id]?.count ?? c.selectedCount), 0),
      )
    : requirements.core.selected
  const earned = Math.round((requirements.plannedHours + completedHours) * 10) / 10
  const remaining = Math.max(0, Math.round((requirements.remainingHours - completedHours) * 10) / 10)
  const satisfied = remaining <= 0 && !quotaOverflow
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const rect = rootRef.current?.getBoundingClientRect()
          if (rect) document.documentElement.style.setProperty('--header-popover-top', `${rect.bottom + 8}px`)
          setOpen((v) => !v)
        }}
        aria-expanded={open}
        aria-label={quotaOverflow
          ? t(`התקדמות בתוכנית — ${earned} מתוך ${requirements.totalRequiredHours} ש״ש, חריגה של ${quotaOverflow.overflowHours} ש״ש מעל מכסת התואר`, `Plan progress — ${earned} of ${requirements.totalRequiredHours} weekly hours, ${quotaOverflow.overflowHours} over the degree quota`)
          : t(`התקדמות בתוכנית — ${earned} מתוך ${requirements.totalRequiredHours} ש״ש`, `Plan progress — ${earned} of ${requirements.totalRequiredHours} weekly hours`)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]"
      >
        <span
          aria-hidden="true"
          className={`size-2 rounded-full ${quotaOverflow ? 'bg-rose-500' : satisfied ? 'bg-emerald-500' : 'bg-amber-400'}`}
        />
        {earned}/{requirements.totalRequiredHours} {t('ש״ש', 'weekly hours')}
        {quotaOverflow && (
          <span className="font-semibold text-rose-500">{t(`חריגה ${quotaOverflow.overflowHours}+`, `+${quotaOverflow.overflowHours} over`)}</span>
        )}
      </button>
      {open && (
        <div className="header-popover absolute end-0 top-full z-50 mt-2 max-h-[calc(100dvh-var(--header-popover-top,8rem)-0.5rem)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-premium)] backdrop-blur-sm">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            {quotaOverflow ? (
              <span className="font-semibold text-rose-500">{t(`חריגה של ${quotaOverflow.overflowHours} ש״ש מעל מכסת התואר`, `${quotaOverflow.overflowHours} weekly hours over the degree quota`)}</span>
            ) : (
              <span className="font-semibold">{t(`נותרו ${remaining} ש״ש`, `${remaining} weekly hours remaining`)}</span>
            )}
            {/* A window with no core requirement yet (Years 1–2: min 0) shows no
                core counter at all — "ליבה 0/0" next to a full hours total reads
                as a contradiction, not as "not required at this stage". */}
            {requirements.core.min > 0 && (
              <span className="text-[var(--text-muted)]">{t('ליבה', 'Core')} {coreSelected}/{requirements.core.min}</span>
            )}
          </div>
          {quotaOverflow ? (
            <QuotaOverflowExplanation overflow={quotaOverflow} />
          ) : completedHours > 0 && (
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{t(`כולל ${completedHours} ש״ש שכבר הושלמו`, `Includes ${completedHours} weekly hours already completed`)}</p>
          )}
          <ul className="mt-2.5 flex flex-col gap-1.5 border-t border-[var(--border)] pt-2.5">
            {requirements.categories.map((c) => {
              const progress = categoryProgress[c.id]
              const count = progress?.count ?? c.selectedCount
              const done = c.minCourses > 0 && (c.satisfied || count >= c.minCourses)
              return (
                <li key={c.id} className="flex items-center gap-2 text-xs">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: categoryAccentColor(c.id) }} />
                  <span className="min-w-0 flex-1 leading-snug">{c.title}</span>
                  {progress && <span className="shrink-0 tabular-nums text-[var(--text-muted)]">{progress.hours} {t('ש״ש', 'weekly hours')}</span>}
                  <span className={`shrink-0 tabular-nums font-medium ${done ? 'text-emerald-500' : c.minCourses > 0 ? 'text-amber-500' : 'text-[var(--text-muted)]'}`}>
                    {done && <span className="sr-only">{t('הושלם ', 'Completed ')}</span>}
                    {/* No minimum in this window and nothing chosen yet (e.g. שער רוח
                        in Years 1–2): say so instead of a bare, alarming "0". A real
                        count still shows even without a minimum. */}
                    {c.minCourses > 0 ? `${count}/${c.minCourses}` : count > 0 ? count : t('לא נדרש בשלב זה', 'Not required yet')}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * Why the plan is over the degree quota, split into the parts that cannot
 * shrink (already completed + locked mandatory courses) and the flexible
 * part that can. Rows reconcile with the badge total; see quota-overflow.ts.
 */
function QuotaOverflowExplanation({ overflow }: { overflow: QuotaOverflowBreakdown }) {
  const { t } = useLocale()
  const hours = (value: number) => t(`${value} ש״ש`, `${value} weekly hours`)
  const rows: Array<{ label: string; value: number }> = [
    ...(overflow.completedHours > 0
      ? [{ label: t('שעות שכבר הושלמו', 'Already completed'), value: overflow.completedHours }]
      : []),
    {
      label: t(
        `קורסי חובה נעולים בתוכנית (${overflow.lockedMandatoryCount} קורסים)`,
        `Locked mandatory courses in the plan (${overflow.lockedMandatoryCount} courses)`,
      ),
      value: overflow.lockedMandatoryHours,
    },
    {
      label: t(
        `קורסי בחירה וקורסים גמישים (${overflow.flexibleCount} קורסים)`,
        `Elective and flexible courses (${overflow.flexibleCount} courses)`,
      ),
      value: overflow.flexibleHours,
    },
    ...(Math.abs(overflow.otherHours) >= 0.05
      ? [{ label: t('שעות נוספות שנספרו למכסה', 'Other hours counted toward the quota'), value: overflow.otherHours }]
      : []),
  ]
  const flexibleCoversOverflow = overflow.flexibleHours >= overflow.overflowHours
  return (
    <div className="mt-1.5 text-[11px] leading-relaxed">
      <p className="text-[var(--text-muted)]">
        {t(
          `התוכנית מגיעה ל־${overflow.totalHours} ש״ש מול מכסה של ${overflow.requiredHours} ש״ש לתואר. כך מתחלק הסכום:`,
          `The plan reaches ${overflow.totalHours} weekly hours against a degree quota of ${overflow.requiredHours}. Here is the split:`,
        )}
      </p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {rows.map((row) => (
          <li key={row.label} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0">{row.label}</span>
            <span className="shrink-0 tabular-nums font-medium">{hours(row.value)}</span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-2 border-t border-[var(--border)] pt-0.5 font-semibold">
          <span>{t('סה״כ בתוכנית', 'Plan total')}</span>
          <span className="shrink-0 tabular-nums">{hours(overflow.totalHours)}</span>
        </li>
      </ul>
      <p className="mt-1.5 text-[var(--text-muted)]">
        {flexibleCoversOverflow
          ? t(
            `קורסי החובה הנעולים אינם ניתנים להסרה מהתוכנית, ולכן כדי לחזור למכסה צריך להפחית לפחות ${overflow.overflowHours} ש״ש מקורסי הבחירה והקורסים הגמישים.`,
            `Locked mandatory courses cannot be removed from the plan, so returning to the quota means cutting at least ${overflow.overflowHours} weekly hours from elective and flexible courses.`,
          )
          : t(
            `קורסי החובה הנעולים אינם ניתנים להסרה מהתוכנית, וגם הסרת כל הקורסים הגמישים (${overflow.flexibleHours} ש״ש) לא תספיק כדי לחזור למכסה — כדאי לבדוק את השעות שהושלמו או לפנות לייעוץ אקדמי.`,
            `Locked mandatory courses cannot be removed from the plan, and even removing every flexible course (${overflow.flexibleHours} weekly hours) would not return to the quota — check the completed hours or ask for academic advising.`,
          )}
      </p>
      {overflow.unknownHoursCount > 0 && (
        <p className="mt-1 text-[var(--text-muted)]">
          {t(
            `שימו לב: ל־${overflow.unknownHoursCount} קורסים בתוכנית אין שעות ידועות, ולכן הפירוט חלקי.`,
            `Note: ${overflow.unknownHoursCount} courses in the plan have unknown hours, so this breakdown is partial.`,
          )}
        </p>
      )}
    </div>
  )
}
