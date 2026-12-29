import { fireEvent, render, screen, within } from '@testing-library/react'
import DegreeRulesPanel, { currentCourseIdsFromStatus } from './DegreeRulesPanel'
import { adaptRequirements } from '../../../lib/requirements'
import mechanicalBoard from '../../../../data/boards/mechanical_engineering_2027.json'

test('shows Mechanical Engineering requirements without draft rule metadata', () => {
  const requirements = adaptRequirements(mechanicalBoard)
  render(<DegreeRulesPanel rules={[]} requirements={requirements} semesters={[]} />)
  expect(screen.getByText('כללי התואר')).toBeInTheDocument()
  expect(screen.getByText(`סה״כ נדרש לתואר: ${requirements!.totalRequiredHours} ש״ס`)).toBeInTheDocument()
})

test('current enrollment without a known semester requires review rather than passing timing', () => {
  const current = currentCourseIdsFromStatus({ currently_taking: [{ course_id: '0512-3000' }] })
  render(<DegreeRulesPanel rules={[{ rule_id: 'from-semester-three', kind: 'year_restriction',
    course_ids: ['0512-3000'], params: { from_semester: 3 } }]} semesters={[]} currentCourseIds={current} />)
  expect(screen.getByText(/נדרשת בדיקה/, { selector: 'strong' })).toBeInTheDocument()
  expect(screen.queryByText(/· תקין/)).toBeNull()
})

// --- UI reads kind/classification/severity from the declarative schema ---
// Equivalence pin: visible labels must match the previous hardcoded panel
// for every schema kind (plus an unknown kind) and every status. The one
// addition is `annual` ('קורס שנתי'), which previously fell back to the
// generic label; no carried board rule has that kind yet.
import { degreeRulePresentation } from './DegreeRulesPanel'
import { DEGREE_RULE_KINDS } from '../../../../shared/planner/degree-rule-schema'
import type { DegreeRule, DegreeRuleStatus } from '../../../../shared/planner/degree-rules'

const LEGACY_LABELS: Record<string, string> = {
  distinct_categories: 'בחירה ממסלולים שונים', mutually_exclusive: 'חפיפה בין קורסים',
  year_restriction: 'שנת לימוד ותנאי קבלה', offering_window: 'מועד לימוד הקורס',
  language_requirement: 'קורסים באנגלית', cohort_restriction: 'תנאים אישיים',
  load_limit: 'היקף הלימודים', study_duration: 'משך הלימודים', prerequisite_policy: 'דרישות קדם',
  annual: 'קורס שנתי',
}
const legacyStatusLabel = (status: DegreeRuleStatus) =>
  status === 'pass' ? 'תקין' : status === 'fail' ? 'טרם הושלם' : 'נדרשת בדיקה'
const ruleOf = (kind: string, params?: Record<string, unknown>): DegreeRule =>
  ({ rule_id: `r-${kind}`, kind, course_ids: ['a', 'b'], params })

test('presentation labels are identical to the legacy hardcoded panel for every kind and status', () => {
  for (const kind of [...DEGREE_RULE_KINDS, 'future_rule']) {
    for (const status of ['pass', 'fail', 'needs_review'] as const) {
      const presentation = degreeRulePresentation(ruleOf(kind), status)
      expect(presentation.kindLabel).toBe(LEGACY_LABELS[kind] ?? 'תנאי נוסף לתואר')
      expect(presentation.statusLabel).toBe(legacyStatusLabel(status))
    }
  }
})

test('classification and severity come from the schema, not from UI string checks', () => {
  // Placement-rule failure is an error; completeness failure only a warning —
  // both still read טרם הושלם, exactly as before.
  expect(degreeRulePresentation(ruleOf('mutually_exclusive'), 'fail'))
    .toMatchObject({ classification: 'evaluated', severity: 'error', statusLabel: 'טרם הושלם' })
  expect(degreeRulePresentation(ruleOf('distinct_categories', {
    min_courses: 2, min_distinct_categories: 2, category_members: { x: ['a'], y: ['b'] },
  }), 'fail')).toMatchObject({ classification: 'evaluated', severity: 'warning', statusLabel: 'טרם הושלם' })
  expect(degreeRulePresentation(ruleOf('language_requirement', { language: 'en', min_courses: 2 }), 'needs_review'))
    .toMatchObject({ classification: 'unsupported_kind', severity: 'warning', statusLabel: 'נדרשת בדיקה' })
  expect(degreeRulePresentation({ rule_id: 'bad', kind: 'mutually_exclusive', course_ids: ['a'] }, 'needs_review'))
    .toMatchObject({ classification: 'malformed', severity: 'warning' })
  expect(degreeRulePresentation(ruleOf('mutually_exclusive'), 'pass'))
    .toMatchObject({ classification: 'evaluated', severity: null, statusLabel: 'תקין' })
})

test('rendered rule rows carry schema classification/severity with unchanged visible text', () => {
  const { container } = render(<DegreeRulesPanel semesters={[{ semesterId: 'year_1_semester_a', courseIds: ['a', 'b'] }]}
    rules={[ruleOf('mutually_exclusive'), ruleOf('language_requirement', { language: 'en', min_courses: 2 })]} />)
  const rows = container.querySelectorAll('li[data-classification]')
  expect(rows).toHaveLength(2)
  expect(rows[0]).toHaveAttribute('data-classification', 'evaluated')
  expect(rows[0]).toHaveAttribute('data-severity', 'error')
  expect(rows[0].querySelector('strong')?.textContent).toBe('חפיפה בין קורסים · טרם הושלם')
  expect(rows[1]).toHaveAttribute('data-classification', 'unsupported_kind')
  expect(rows[1]).toHaveAttribute('data-severity', 'warning')
  expect(rows[1].querySelector('strong')?.textContent).toBe('קורסים באנגלית · נדרשת בדיקה')
})


test('passed details are collapsible but unresolved rules expose their explanation when rules are opened', () => {
  const { container } = render(<DegreeRulesPanel semesters={[]}
    rules={[ruleOf('mutually_exclusive'), ruleOf('language_requirement', { language: 'en', min_courses: 2 })]} />)
  fireEvent.click(screen.getByText('כללי התואר'))
  const rows = container.querySelectorAll<HTMLLIElement>('li[data-classification]')
  const pass = rows[0]
  const review = rows[1]
  const disclosure = pass.querySelector('details')!
  expect(disclosure).not.toHaveAttribute('open')
  expect(review.querySelector('p')).toBeVisible()
  expect(review.querySelector('details')).toBeNull()
  fireEvent.click(within(pass).getByText('פרטים'))
  expect(disclosure).toHaveAttribute('open')
  expect(pass.querySelector('p')).toBeVisible()
})
