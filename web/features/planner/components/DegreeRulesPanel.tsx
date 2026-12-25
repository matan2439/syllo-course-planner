'use client'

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
const LABELS: Partial<Record<DegreeRuleKind, string>> = {
  distinct_categories: 'בחירה ממסלולים שונים', mutually_exclusive: 'חפיפה בין קורסים',
  year_restriction: 'שנת לימוד ותנאי קבלה', offering_window: 'מועד לימוד הקורס',
  language_requirement: 'קורסים באנגלית', cohort_restriction: 'תנאים אישיים',
  load_limit: 'היקף הלימודים', study_duration: 'משך הלימודים', prerequisite_policy: 'דרישות קדם',
  annual: 'קורס שנתי',
}
const FALLBACK_LABEL = 'תנאי נוסף לתואר'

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
export function degreeRulePresentation(rule: DegreeRule, status: DegreeRuleStatus): DegreeRulePresentation {
  const severity = degreeRulePlannerSeverity(rule.kind, status)
  return {
    kindLabel: (isDegreeRuleKind(rule.kind) && LABELS[rule.kind]) || FALLBACK_LABEL,
    statusLabel: severity === null ? 'תקין' : status === 'fail' ? 'טרם הושלם' : 'נדרשת בדיקה',
    classification: classifyDegreeRule(rule),
    severity,
  }
}

export function currentCourseIdsFromStatus(status: unknown): string[] {
  const rows = (status as { currently_taking?: unknown } | null)?.currently_taking
  return Array.isArray(rows) ? rows.flatMap(row => typeof row?.course_id === 'string' ? [row.course_id] : []) : []
}

export default function DegreeRulesPanel({ rules, requirements, semesters, completedCourseIds = [], currentCourseIds = [] }: {
  rules: readonly DegreeRule[]
  requirements?: RequirementsVM | null
  semesters: readonly { semesterId: string; courseIds: readonly string[] }[]
  completedCourseIds?: readonly string[]
  currentCourseIds?: readonly string[]
}) {
  if (!rules.length && !requirements) return null
  const results = evaluateDegreeRules(rules, {
    placements: semesters.flatMap(s => s.courseIds.map(courseId => ({ courseId, semesterId: s.semesterId }))),
    completedCourseIds, currentCourseIds,
  })
  return <details className="my-3 rounded-lg border border-[var(--border)] p-3" dir="rtl">
    <summary className="cursor-pointer font-semibold">כללי התואר</summary>
    {requirements && <ul className="my-2 list-inside list-disc space-y-1 text-sm">
      <li>סה״כ נדרש לתואר: {requirements.totalRequiredHours} ש״ס</li>
      {requirements.core.min > 0 && <li>לפחות {requirements.core.min} קורסי ליבה</li>}
      {requirements.categories.filter(c => c.minCourses > 0).map(c => <li key={c.id}>{c.title}: לפחות {c.minCourses} קורסים</li>)}
    </ul>}
    {results.length > 0 && <p className="my-2 text-sm text-[var(--text-muted)]">{results.filter(r => r.status === 'pass').length}/{results.length} בדיקות הושלמו. אישורים ותנאים אישיים מצריכים בדיקה נוספת.</p>}
    <ul className="space-y-2">{results.map((result, index) => {
      const presentation = degreeRulePresentation(rules[index], result.status)
      return <li key={result.rule_id} className="rounded border border-[var(--border)] p-2 text-sm"
        data-classification={presentation.classification} data-severity={presentation.severity ?? undefined}>
        <strong>{presentation.kindLabel} · {presentation.statusLabel}</strong>
        <p>{result.explanation}</p>
      </li>
    })}</ul>
  </details>
}
