'use client'

import { useLocale } from '../../locale/LocaleProvider'

/**
 * Slice 9 — compact, accessible progressive disclosure for the structured agent
 * outcomes (clarification_required / validation_failed / blocked / error).
 *
 * Presentational only: it renders the already-structured, already-safe data from
 * the response (no stack traces, no internal diagnostics, no secrets). The
 * concise status badge is rendered by the caller and preserved; this adds an
 * opt-in "פרטים" disclosure. Accessibility: a real <button> toggle with
 * aria-expanded/aria-controls, a labelled region, text labels for every state
 * (never color-only), full RTL via the page.
 */
import { useId, useState } from 'react'
import type { AgentClarificationItemVM, AgentValidationFindingVM } from '../../../../shared/planner/model'

export type AgentOutcome =
  | 'proposal'
  | 'clarification_required'
  | 'validation_failed'
  // Slice 18A — no legal plan satisfying the user's HARD constraints exists.
  // Disclosed through the same blocking-errors list as 'blocked' (the reasons
  // are already surfaced there); the full candidate/reason UI is a later slice.
  | 'infeasible'
  | 'blocked'
  | 'error'

const ANSWER_TYPE: Record<string, { he: string; en: string }> = {
  course_ids: { he: 'רשימת קורסים', en: 'Course list' },
  course_id_list: { he: 'רשימת קורסים', en: 'Course list' },
  number: { he: 'מספר', en: 'Number' },
  text: { he: 'טקסט חופשי', en: 'Free text' },
  single_choice: { he: 'בחירה אחת', en: 'Single choice' },
  multi_choice: { he: 'בחירה מרובה', en: 'Multiple choice' },
  boolean: { he: 'כן / לא', en: 'Yes / No' },
}

const CLARIFICATION: Record<string, { he: string; en: string }> = {
  completed_courses: { he: 'אילו קורסים כבר השלמת?', en: "Which courses have you already completed?" },
  current_courses: { he: 'אילו קורסים את/ה לומד/ת כעת?', en: "Which courses are you taking now?" },
  excluded_courses: { he: 'האם יש קורסים שברצונך להחריג מהתוכנית?', en: "Are there courses you'd like to exclude from the plan?" },
  max_weekly_hours: { he: 'מהי מגבלת שעות הלימוד השבועיות שלך?', en: "What's your weekly study-hours limit?" },
  track_or_focus: { he: 'באיזה מסלול או תחום התמקדות בחרת?', en: "Which track or focus area did you choose?" },
}

const CLARIFICATION_ACTION: Record<string, { href: string; label: { he: string; en: string } }> = {
  completed_courses: { href: '#completed-courses-control', label: { he: 'עדכון קורסים שהושלמו', en: 'Update completed courses' } },
  excluded_courses: { href: '#excluded-courses-control', label: { he: 'עדכון קורסים להחרגה', en: 'Update excluded courses' } },
  max_weekly_hours: { href: '#max-weekly-hours-control', label: { he: 'עדכון מגבלת שעות', en: 'Update hours limit' } },
}

export default function AgentOutcomeDetails({
  outcome,
  clarificationItems = [],
  validationFindings = [],
  errors = [],
}: {
  outcome?: AgentOutcome
  clarificationItems?: AgentClarificationItemVM[]
  validationFindings?: AgentValidationFindingVM[]
  errors?: string[]
}) {
  const { t, locale } = useLocale()
  const [open, setOpen] = useState(false)
  const regionId = useId()

  const hasClarification = outcome === 'clarification_required' && clarificationItems.length > 0
  const hasValidation = outcome === 'validation_failed' && validationFindings.length > 0
  const hasBlocked = (outcome === 'blocked' || outcome === 'infeasible') && errors.length > 0
  const isError = outcome === 'error'
  if (!hasClarification && !hasValidation && !hasBlocked && !isError) return null

  return (
    <div className="text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={regionId}
        className="rounded-md px-2 py-1 text-[var(--purple-strong)] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]"
      >
        {open ? t('הסתר פרטים', 'Hide details') : t('הצג פרטים', 'Show details')}
      </button>

      {open && (
        <div id={regionId} role="region" aria-label={t('פרטי מצב ההצעה', 'Proposal status details')} className="mt-2 flex flex-col gap-3">
          {hasClarification && clarificationItems.map((item) => (
            <div key={item.reasonCode} className="rounded-lg border border-[var(--border)] p-3">
              <p className="font-medium text-[var(--text)]">{CLARIFICATION[item.reasonCode]?.[locale] ?? item.messageHe}</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {item.answerable
                  ? t(`ניתן לענות${item.answerType ? ` · סוג תשובה: ${ANSWER_TYPE[item.answerType]?.he ?? item.answerType}` : ''}`, `You can answer${item.answerType ? ` · Answer type: ${ANSWER_TYPE[item.answerType]?.en ?? item.answerType}` : ''}`)
                  : t('דרושה הכרעה סמכותית — לא ניתן לפתור זאת כהעדפת סטודנט', "An authoritative decision is required — this can't be resolved as a student preference")}
              </p>
              {item.answerable && item.applyBlocked && (
                <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                  {t('התשובה נדרשת לפני החלת התוכנית.', 'An answer is required before applying the plan.')}
                </p>
              )}
              {item.answerable && CLARIFICATION_ACTION[item.reasonCode] && (
                <a
                  href={CLARIFICATION_ACTION[item.reasonCode].href}
                  className="mt-2 inline-flex rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--purple-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]"
                >
                  {CLARIFICATION_ACTION[item.reasonCode].label[locale]}
                </a>
              )}
              {item.courseIds && item.courseIds.length > 0 && (
                <p className="mt-1 text-xs text-[var(--text-muted)]">{t('קורסים מושפעים:', 'Affected courses:')} <span dir="ltr">{item.courseIds.join(', ')}</span></p>
              )}
              {item.detail && <p className="mt-1 text-xs text-[var(--text-muted)]">{item.detail}</p>}
            </div>
          ))}

          {hasValidation && validationFindings.map((f) => (
            <div key={f.code + f.courseId} className="rounded-lg border border-amber-400/60 p-3">
              <p className="font-medium text-[var(--text)]">{f.messageHe}</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {t('עובדות סותרות:', 'Conflicting facts:')} {f.detail}
              </p>
              {f.provenance?.source && (
                <p className="mt-1 text-xs text-[var(--text-muted)]">{t('מקור:', 'Source:')} <span dir="ltr">{f.provenance.source}</span></p>
              )}
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                {t('לא ניתן להחיל את התוכנית עד שתתקבל הכרעה סמכותית לגבי הנתון.', "The plan can't be applied until an authoritative decision is made on this data.")}
              </p>
            </div>
          ))}

          {hasBlocked && (
            <ul aria-label={t('סיבות חסימה', 'Blocking reasons')} className="flex flex-col gap-1 text-xs text-red-700 dark:text-red-300">
              {errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          )}

          {isError && (
            <p className="text-xs text-[var(--text-muted)]">
              {t('אירעה שגיאה פנימית בעת יצירת ההצעה. אפשר לנסות לבנות מחדש. לא בוצע שינוי בתוכנית הנוכחית.', 'An internal error occurred while creating the proposal. Try building again. No change was made to your current plan.')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
