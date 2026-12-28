import { useCallback, useRef, useState } from 'react'
import type { RequirementsVM } from '../../../lib/requirements'
import { describeDegreeAmountReview } from '../../../../shared/planner/degree_amount_review'
import { categoryAccentColor, categoryTitle } from '../../courses/components/course-category'
import { useLocale } from '../../locale/LocaleProvider'
import { useDismissOnOutside } from '../../shell/use-dismiss-on-outside'
import type { QuotaBreakdown, QuotaOverflowBreakdown } from '../lib/quota-overflow'

/** Hours and course count toward one requirement category, including completed courses. */
export type CategoryProgress = { hours: number; count: number }

/**
 * Small always-visible header badge showing degree-progress at a glance
 * (hours placed/required + per-category coverage), expandable for detail.
 * Renders the RequirementsVM the server computed (see lib/requirements.ts);
 * `categoryProgress` only adds completed courses the board does not hold.
 */
export default function ProgressBadge({ requirements, completedHours = 0, categoryProgress = {}, quotaBreakdown = null, quotaOverflow = null }: {
  requirements: RequirementsVM | null
  /** Credit already earned outside the board (e.g. Years 1–2), counted toward the degree. */
  completedHours?: number
  /** Category id → hours and courses counted there (board + completed). */
  categoryProgress?: Readonly<Record<string, CategoryProgress>>
  /** Traceable split of the badge total, shown within and over the quota alike. */
  quotaBreakdown?: QuotaBreakdown | null
  /** @deprecated Overflow-only breakdown; prefer quotaBreakdown. */
  quotaOverflow?: QuotaOverflowBreakdown | null
}) {
  const { t, locale } = useLocale()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismissOnOutside(open, rootRef, close)
  if (!requirements) return null
  if (requirements.degreeAmountReview) return <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium" title={describeDegreeAmountReview(requirements.degreeAmountReview)}>
    <span aria-hidden="true" className="size-2 rounded-full bg-amber-400" />
    {t('מכסת התואר טעונה בירור', 'Degree quota needs review')}
  </span>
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
  const breakdown = quotaBreakdown ?? quotaOverflow
  const overflow = breakdown && breakdown.overflowHours > 0 ? breakdown : null
  const earned = Math.round((requirements.plannedHours + completedHours) * 10) / 10
  const remaining = Math.max(0, Math.round((requirements.remainingHours - completedHours) * 10) / 10)
  const satisfied = remaining <= 0 && !overflow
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
        aria-label={overflow
          ? t(`התקדמות בתוכנית — ${earned} מתוך ${requirements.totalRequiredHours} ש״ש, חריגה של ${overflow.overflowHours} ש״ש מעל מכסת התואר`, `Plan progress — ${earned} of ${requirements.totalRequiredHours} weekly hours, ${overflow.overflowHours} over the degree quota`)
          : t(`התקדמות בתוכנית — ${earned} מתוך ${requirements.totalRequiredHours} ש״ש`, `Plan progress — ${earned} of ${requirements.totalRequiredHours} weekly hours`)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]"
      >
        <span
          aria-hidden="true"
          className={`size-2 rounded-full ${overflow ? 'bg-rose-500' : satisfied ? 'bg-emerald-500' : 'bg-amber-400'}`}
        />
        {earned}/{requirements.totalRequiredHours} {t('ש״ש', 'weekly hours')}
        {overflow && (
          <span className="font-semibold text-rose-500">{t(`חריגה ${overflow.overflowHours}+`, `+${overflow.overflowHours} over`)}</span>
        )}
      </button>
      {open && (
        <div className="header-popover absolute end-0 top-full z-50 mt-2 max-h-[calc(100dvh-var(--header-popover-top,8rem)-0.5rem)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-premium)] backdrop-blur-sm">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            {overflow ? (
              <span className="font-semibold text-rose-500">{t(`חריגה של ${overflow.overflowHours} ש״ש מעל מכסת התואר`, `${overflow.overflowHours} weekly hours over the degree quota`)}</span>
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
          {breakdown ? (
            <QuotaBreakdownExplanation breakdown={breakdown} />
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
                  <span className="min-w-0 flex-1 leading-snug">{categoryTitle(c.id, c.title, locale)}</span>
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
 * The badge total split into traceable parts — completed/prior credit,
 * unnamed completed credit, locked mandatory, שער רוח and other flexible
 * courses — shown within the quota as well as over it, so e.g. 185/185 can
 * be verified line by line. Rows reconcile with the badge total; see
 * quota-overflow.ts. Over the quota it also says where the excess can shrink.
 */
function QuotaBreakdownExplanation({ breakdown }: { breakdown: QuotaBreakdown }) {
  const { t } = useLocale()
  const hours = (value: number) => t(`${value} ש״ש`, `${value} weekly hours`)
  const electiveHours = Math.round((breakdown.flexibleHours - breakdown.gatewayHours) * 10) / 10
  const electiveCount = Math.max(0, breakdown.flexibleCount - breakdown.gatewayCount)
  const rows: Array<{ label: string; value: number }> = [
    ...(breakdown.completedHours > 0
      ? [{ label: t('הושלם מחוץ ללוח (כולל שעות קודמות ופטורים שהוזנו)', 'Completed outside the board (incl. entered prior/exemption hours)'), value: breakdown.completedHours }]
      : []),
    ...(breakdown.unnamedCompletedHours > 0
      ? [{ label: t('הושלם ונספר בלי שם קורס (למשל שער רוח)', 'Completed and counted without a course name (e.g. Shaar Ruach)'), value: breakdown.unnamedCompletedHours }]
      : []),
    {
      label: t(
        `קורסי חובה נעולים בתוכנית (${breakdown.lockedMandatoryCount} קורסים)`,
        `Locked mandatory courses in the plan (${breakdown.lockedMandatoryCount} courses)`,
      ),
      value: breakdown.lockedMandatoryHours,
    },
    ...(breakdown.gatewayCount > 0
      ? [{
          label: t(`קורסי שער רוח בתוכנית (${breakdown.gatewayCount} קורסים)`, `Shaar Ruach courses in the plan (${breakdown.gatewayCount} courses)`),
          value: breakdown.gatewayHours,
        }]
      : []),
    {
      label: t(
        `קורסי בחירה וקורסים גמישים (${electiveCount} קורסים)`,
        `Elective and flexible courses (${electiveCount} courses)`,
      ),
      value: electiveHours,
    },
    ...(Math.abs(breakdown.otherHours) >= 0.05
      ? [{ label: t('שעות נוספות שנספרו למכסה', 'Other hours counted toward the quota'), value: breakdown.otherHours }]
      : []),
  ]
  const isOver = breakdown.overflowHours > 0
  const flexibleCoversOverflow = breakdown.flexibleHours >= breakdown.overflowHours
  return (
    <div className="mt-1.5 text-[11px] leading-relaxed">
      <p className="text-[var(--text-muted)]">
        {t(
          `התוכנית מגיעה ל־${breakdown.totalHours} ש״ש מול מכסה של ${breakdown.requiredHours} ש״ש. כך מתחלק הסכום:`,
          `The plan reaches ${breakdown.totalHours} weekly hours against a quota of ${breakdown.requiredHours}. Here is the split:`,
        )}
      </p>
      <ul aria-label={t('פירוק מכסת התואר', 'Degree quota breakdown')} className="mt-1 flex flex-col gap-0.5">
        {rows.map((row) => (
          <li key={row.label} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0">{row.label}</span>
            <span className="shrink-0 tabular-nums font-medium">{hours(row.value)}</span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-2 border-t border-[var(--border)] pt-0.5 font-semibold">
          <span>{t('סה״כ בתוכנית', 'Plan total')}</span>
          <span className="shrink-0 tabular-nums">{hours(breakdown.totalHours)}</span>
        </li>
      </ul>
      {isOver ? (
        <p className="mt-1.5 text-[var(--text-muted)]">
          {flexibleCoversOverflow
            ? t(
              `החריגה היא ${breakdown.overflowHours} ש״ש מעל המכסה. קורסי החובה נדרשים להשלמת התואר, ולכן כדי לחזור למכסה בלי לפגוע בהשלמה צריך להפחית לפחות ${breakdown.overflowHours} ש״ש מקורסי הבחירה והקורסים הגמישים.`,
              `The excess is ${breakdown.overflowHours} weekly hours over the quota. Mandatory courses are required to complete the degree, so returning to the quota without breaking completion means cutting at least ${breakdown.overflowHours} weekly hours from elective and flexible courses.`,
            )
            : t(
              `החריגה היא ${breakdown.overflowHours} ש״ש מעל המכסה. קורסי החובה נדרשים להשלמת התואר, וגם הסרת כל הקורסים הגמישים (${breakdown.flexibleHours} ש״ש) לא תספיק כדי לחזור למכסה — כדאי לבדוק את השעות שהושלמו או לפנות לייעוץ אקדמי.`,
              `The excess is ${breakdown.overflowHours} weekly hours over the quota. Mandatory courses are required to complete the degree, and even removing every flexible course (${breakdown.flexibleHours} weekly hours) would not return to the quota — check the completed hours or ask for academic advising.`,
            )}
        </p>
      ) : breakdown.remainingHours > 0 ? null : (
        <p className="mt-1.5 text-[var(--text-muted)]">
          {t('הסכום שווה בדיוק למכסה — אין חריגה ואין שעות חסרות.', 'The total equals the quota exactly — no excess and nothing missing.')}
        </p>
      )}
      {breakdown.unknownHoursCount > 0 && (
        <p className="mt-1 text-[var(--text-muted)]">
          {t(
            `שימו לב: ל־${breakdown.unknownHoursCount} קורסים בתוכנית אין שעות ידועות, ולכן הפירוט חלקי.`,
            `Note: ${breakdown.unknownHoursCount} courses in the plan have unknown hours, so this breakdown is partial.`,
          )}
        </p>
      )}
    </div>
  )
}
