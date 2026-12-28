'use client'

import { describeDegreeAmountReview } from '../../../../shared/planner/degree_amount_review'
import { useLocale } from '../../locale/LocaleProvider'
import { categoryTitle } from '../../courses/components/course-category'

import { evaluateDegreeRules, type DegreeRule, type DegreeRuleStatus } from '../../../../shared/planner/degree-rules'
import {
  classifyDegreeRule, degreeRulePlannerSeverity, isDegreeRuleKind,
  type DegreeRuleClassification, type DegreeRuleKind, type DegreeRulePlannerSeverity,
} from '../../../../shared/planner/degree-rule-schema'
import type { RequirementsVM } from '../../../lib/requirements'

/** Hebrew label per recorded rule kind. Kinds without a label yet (and any
 * kind the schema does not know) keep the generic fallback below — the map
 * is keyed by the schema's kind list so a renamed kind fails type-check
 * instead of silently falling back. */
const LABELS: Partial<Record<DegreeRuleKind, { he: string; en: string }>> = {
  distinct_categories: { he: 'בחירה ממסלולים שונים', en: 'Electives from different tracks' },
  mutually_exclusive: { he: 'חפיפה בין קורסים', en: 'Course overlap' },
  year_restriction: { he: 'שנת לימוד ותנאי קבלה', en: 'Study year and admission conditions' },
  offering_window: { he: 'מועד לימוד הקורס', en: 'When the course is taken' },
  language_requirement: { he: 'קורסים באנגלית', en: 'Courses in English' },
  cohort_restriction: { he: 'תנאים אישיים', en: 'Personal conditions' },
  load_limit: { he: 'היקף הלימודים', en: 'Study load' },
  study_duration: { he: 'משך הלימודים', en: 'Study duration' },
  prerequisite_policy: { he: 'דרישות קדם', en: 'Prerequisites' },
  annual: { he: 'קורס שנתי', en: 'Annual course' },
}
const FALLBACK_LABEL = { he: 'תנאי נוסף לתואר', en: 'Additional degree condition' }

export interface DegreeRulePresentation {
  readonly kindLabel: string
  readonly statusLabel: string
  readonly classification: DegreeRuleClassification
  readonly severity: DegreeRulePlannerSeverity
}

/** How one evaluated rule is presented, read from the declarative schema
 * (shared/planner/degree-rule-schema.ts) instead of parallel UI logic: the
 * kind label is gated by the schema's kind list, the status label follows
 * the schema severity (`null` exactly on pass), and the classification and
 * severity ride along as data attributes for styling/tests. Visible text
 * is unchanged from the previous hardcoded version: pass is תקין, a failure
 * (placement error or completeness warning alike) is טרם הושלם, and
 * anything needing review is נדרשת בדיקה. */
export function degreeRulePresentation(rule: DegreeRule, status: DegreeRuleStatus, locale: 'he' | 'en' = 'he'): DegreeRulePresentation {
  const severity = degreeRulePlannerSeverity(rule.kind, status)
  return {
    kindLabel: ((isDegreeRuleKind(rule.kind) && LABELS[rule.kind]) || FALLBACK_LABEL)[locale],
    statusLabel: severity === null ? (locale === 'en' ? 'OK' : 'תקין') : status === 'fail' ? (locale === 'en' ? 'Not yet complete' : 'טרם הושלם') : (locale === 'en' ? 'Needs review' : 'נדרשת בדיקה'),
    classification: classifyDegreeRule(rule),
    severity,
  }
}

export function currentCourseIdsFromStatus(status: unknown): string[] {
  const rows = (status as { currently_taking?: unknown } | null)?.currently_taking
  return Array.isArray(rows) ? rows.flatMap(row => typeof row?.course_id === 'string' ? [row.course_id] : []) : []
}

export default function DegreeRulesPanel({ rules, requirements, semesters, completedCourseIds = [], currentCourseIds = [], selectedDegreeTrackIds }: {
  rules: readonly DegreeRule[]
  requirements?: RequirementsVM | null
  semesters: readonly { semesterId: string; courseIds: readonly string[] }[]
  completedCourseIds?: readonly string[]
  currentCourseIds?: readonly string[]
  selectedDegreeTrackIds?: readonly string[]
}) {
  const { t, locale, dir } = useLocale()
  if (!rules.length && !requirements) return null
  const results = evaluateDegreeRules(rules, {
    placements: semesters.flatMap(s => s.courseIds.map(courseId => ({ courseId, semesterId: s.semesterId }))),
    completedCourseIds, currentCourseIds, selectedDegreeTrackIds,
  })
  return <details className="my-3 rounded-lg border border-[var(--border)] p-3" dir={dir}>
    <summary className="cursor-pointer font-semibold">{t('כללי התואר', 'Degree rules')}</summary>
    {requirements && <ul className="my-2 list-inside list-disc space-y-1 text-sm">
      <li>{requirements.degreeAmountReview
        ? describeDegreeAmountReview(requirements.degreeAmountReview)
        : t(`סה״כ נדרש לתואר: ${requirements.totalRequiredHours} ש״ס`, `Total required for the degree: ${requirements.totalRequiredHours} weekly hours`)}</li>
      {requirements.core.min > 0 && <li>{t(`לפחות ${requirements.core.min} קורסי ליבה`, `At least ${requirements.core.min} core courses`)}</li>}
      {requirements.categories.filter(c => c.minCourses > 0).map(c => <li key={c.id}>{categoryTitle(c.id, c.title, locale)}: {t(`לפחות ${c.minCourses} קורסים`, `at least ${c.minCourses} courses`)}</li>)}
    </ul>}
    {results.length > 0 && <p className="my-2 text-sm text-[var(--text-muted)]">{t(`${results.filter(r => r.status === 'pass').length}/${results.length} בדיקות הושלמו. אישורים ותנאים אישיים מצריכים בדיקה נוספת.`, `${results.filter(r => r.status === 'pass').length}/${results.length} checks passed. Approvals and personal conditions need further review.`)}</p>}
    <ul className="space-y-2">{results.map((result, index) => {
      const presentation = degreeRulePresentation(rules[index], result.status, locale)
      return <li key={result.rule_id} className="rounded border border-[var(--border)] p-2 text-sm"
        data-classification={presentation.classification} data-severity={presentation.severity ?? undefined}>
        <strong>{presentation.kindLabel} · {presentation.statusLabel}</strong>
        <p>{result.explanation}</p>
      </li>
    })}</ul>
  </details>
}
