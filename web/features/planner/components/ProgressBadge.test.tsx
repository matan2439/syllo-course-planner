import { readFileSync } from 'node:fs'
import { adaptRequirements } from '../../../lib/requirements'
import { render, screen, fireEvent } from '@testing-library/react'
import ProgressBadge from './ProgressBadge'
import { categoryAccentColor } from '../../courses/components/course-category'
import type { RequirementsVM } from '../../../lib/requirements'
import { buildQuotaBreakdown, buildQuotaOverflowBreakdown } from '../lib/quota-overflow'

const VM: RequirementsVM = {
  valid: false, plannedHours: 128.5, totalRequiredHours: 185, remainingHours: 56.5,
  core: { selected: 0, min: 6, satisfied: false },
  categories: [
    { id: 'fluids', title: 'זורמים', minCourses: 1, selectedCount: 0, satisfied: false, missingCount: 1, selectedCourseIds: [] },
    { id: 'shaar_ruach', title: 'שער רוח', minCourses: 3, selectedCount: 1, satisfied: false, missingCount: 2, selectedCourseIds: ['0609-1005'] },
  ],
  warnings: [], explanation: null,
}

test('shows the hours summary collapsed, and expands the category breakdown on click', () => {
  render(<ProgressBadge requirements={VM} />)
  expect(screen.getByText('128.5/185 ש״ש')).toBeInTheDocument()
  expect(screen.queryByText('זורמים')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByText('זורמים')).toBeInTheDocument()
})

test('renders nothing when there is no requirements data', () => {
  const { container } = render(<ProgressBadge requirements={null} />)
  expect(container).toBeEmptyDOMElement()
})

test('shows hours per category and counts completed courses toward the minimum', () => {
  render(<ProgressBadge requirements={VM} categoryProgress={{ fluids: { hours: 3.5, count: 1 }, shaar_ruach: { hours: 2, count: 3 } }} />)
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByText('3.5 ש״ש')).toBeInTheDocument()
  expect(screen.getByText('1/1', { exact: false })).toHaveTextContent('הושלם 1/1')
  expect(screen.getByText('3/3', { exact: false })).toHaveTextContent('הושלם 3/3')
})

test('a named completed core course moves the core header, not only its subcategory row', () => {
  const vm: RequirementsVM = {
    ...VM,
    categories: [
      { ...VM.categories[0], isCore: true },
      VM.categories[1],
    ],
  }
  render(<ProgressBadge requirements={vm} categoryProgress={{ fluids: { hours: 3.5, count: 1 } }} />)
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByText('ליבה 1/6')).toBeInTheDocument()
  expect(screen.getByText('1/1', { exact: false })).toHaveTextContent('הושלם 1/1')
})

test('marks each category with a dot in its board color', () => {
  const { container } = render(<ProgressBadge requirements={VM} />)
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(container.querySelectorAll('li [aria-hidden="true"]')).toHaveLength(2)
  expect(categoryAccentColor('fluids')).toBe('var(--cat-fluids-accent)')
  expect(categoryAccentColor('unknown')).toBe('var(--text-muted)')
})

const OVERFLOW_VM: RequirementsVM = {
  ...VM, valid: true, plannedHours: 92, remainingHours: 0,
}
const OVERFLOW = buildQuotaOverflowBreakdown({
  plannedHours: 92, completedHours: 100, totalRequiredHours: 185,
  placements: [
    { courseId: 'M-1', hours: 70, isMandatory: true },
    { courseId: 'E-1', hours: 22, isMandatory: false },
  ],
})

test('192/185 shows the overflow on the badge instead of a satisfied state', () => {
  render(<ProgressBadge requirements={OVERFLOW_VM} completedHours={100} quotaOverflow={OVERFLOW} />)
  expect(screen.getByText('192/185 ש״ש')).toBeInTheDocument()
  expect(screen.getByText('חריגה 7+')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /חריגה של 7 ש״ש מעל מכסת התואר/ })).toBeInTheDocument()
})

test('expanding an over-quota plan explains the split, including locked mandatory courses', () => {
  render(<ProgressBadge requirements={OVERFLOW_VM} completedHours={100} quotaOverflow={OVERFLOW} />)
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByText('חריגה של 7 ש״ש מעל מכסת התואר')).toBeInTheDocument()
  expect(screen.queryByText('נותרו 0 ש״ש')).not.toBeInTheDocument()
  expect(screen.getByText('הושלם מחוץ ללוח (כולל שעות קודמות ופטורים שהוזנו)')).toBeInTheDocument()
  expect(screen.getByText('100 ש״ש')).toBeInTheDocument()
  expect(screen.getByText('קורסי חובה נעולים בתוכנית (1 קורסים)')).toBeInTheDocument()
  expect(screen.getByText('70 ש״ש')).toBeInTheDocument()
  expect(screen.getByText('קורסי בחירה וקורסים גמישים (1 קורסים)')).toBeInTheDocument()
  expect(screen.getByText(/קורסי החובה נדרשים להשלמת התואר/)).toBeInTheDocument()
  expect(screen.getByText(/להפחית לפחות 7 ש״ש/)).toBeInTheDocument()
})

test('when flexible hours cannot cover the overflow, the explanation says so', () => {
  const stuck = buildQuotaOverflowBreakdown({
    plannedHours: 192, completedHours: 0, totalRequiredHours: 185,
    placements: [
      { courseId: 'M-1', hours: 188, isMandatory: true },
      { courseId: 'E-1', hours: 4, isMandatory: false },
    ],
  })
  render(<ProgressBadge requirements={{ ...VM, plannedHours: 192, remainingHours: 0 }} quotaOverflow={stuck} />)
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByText(/גם הסרת כל הקורסים הגמישים \(4 ש״ש\) לא תספיק/)).toBeInTheDocument()
})

test('the expanded panel closes on an outside tap and on Escape, so it cannot block the board', () => {
  render(<><ProgressBadge requirements={VM} /><button type="button">מתחת לפאנל</button></>)
  const badge = screen.getByRole('button', { name: /התקדמות בתוכנית/ })
  fireEvent.click(badge)
  expect(screen.getByText('זורמים')).toBeInTheDocument()
  fireEvent.pointerDown(screen.getByRole('button', { name: 'מתחת לפאנל' }))
  expect(screen.queryByText('זורמים')).not.toBeInTheDocument()
  fireEvent.click(badge)
  expect(screen.getByText('זורמים')).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByText('זורמים')).not.toBeInTheDocument()
})

test('Years 1–2 window (98/98, core min 0, שער רוח min 0) shows no misleading 0/0 counters', () => {
  const early: RequirementsVM = {
    valid: true, plannedHours: 98, totalRequiredHours: 98, remainingHours: 0,
    core: { selected: 0, min: 0, satisfied: true },
    categories: [
      { id: 'shaar_ruach', title: 'קורסי שער רוח', minCourses: 0, selectedCount: 0, satisfied: true, missingCount: 0, selectedCourseIds: [] },
    ],
    warnings: [], explanation: null,
  }
  render(<ProgressBadge requirements={early} />)
  expect(screen.getByText('98/98 ש״ש')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.queryByText(/ליבה/)).not.toBeInTheDocument()
  expect(screen.queryByText('0/0')).not.toBeInTheDocument()
  expect(screen.getByText('קורסי שער רוח')).toBeInTheDocument()
  expect(screen.getByText('לא נדרש בשלב זה')).toBeInTheDocument()
})

test('a category with no minimum still shows a real chosen count', () => {
  const vm: RequirementsVM = {
    ...VM,
    categories: [
      { id: 'other_specialization', title: 'קורסי התמחות', minCourses: 0, selectedCount: 2, satisfied: true, missingCount: 0, selectedCourseIds: ['A', 'B'] },
    ],
  }
  render(<ProgressBadge requirements={vm} />)
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByText('2')).toBeInTheDocument()
  expect(screen.queryByText('לא נדרש בשלב זה')).not.toBeInTheDocument()
})

test('exactly at quota (185/185) the popover still shows the traceable split, incl. שער רוח', () => {
  const breakdown = buildQuotaBreakdown({
    plannedHours: 85, completedHours: 100, totalRequiredHours: 185, unnamedCompletedHours: 2,
    placements: [
      { courseId: 'M-1', hours: 60, isMandatory: true },
      { courseId: 'G-1', hours: 4, isMandatory: false, isGateway: true },
      { courseId: 'E-1', hours: 19, isMandatory: false },
    ],
  })
  render(<ProgressBadge requirements={{ ...VM, plannedHours: 85, remainingHours: 100 }} completedHours={100} quotaBreakdown={breakdown} />)
  expect(screen.getByText('185/185 ש״ש')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /התקדמות בתוכנית/ }))
  expect(screen.getByLabelText('פירוק מכסת התואר')).toBeInTheDocument()
  expect(screen.getByText('קורסי שער רוח בתוכנית (1 קורסים)')).toBeInTheDocument()
  expect(screen.getByText('הושלם ונספר בלי שם קורס (למשל שער רוח)')).toBeInTheDocument()
  expect(screen.getByText(/שווה בדיוק למכסה/)).toBeInTheDocument()
  expect(screen.queryByText(/חריגה של/)).not.toBeInTheDocument()
})

test('real hidden IE early board displays review rather than a completed quota', () => {
  const board = JSON.parse(readFileSync('../data/boards/industrial_engineering_years_1_2_2027.json', 'utf8'))
  const requirements = adaptRequirements(board)!
  expect(requirements).toMatchObject({ valid: false, degreeAmountReview: { status: 'needs_review' } })
  render(<ProgressBadge requirements={requirements} completedHours={1000} />)
  const badge = screen.getByText('מכסת התואר טעונה בירור')
  expect(badge).toBeInTheDocument()
  expect(badge).toHaveAttribute('title', expect.stringContaining('182'))
  expect(badge).toHaveAttribute('title', expect.stringContaining('154'))
  expect(badge).toHaveAttribute('title', expect.stringContaining('144'))
  expect(screen.queryByText('1105/105 ש״ש')).not.toBeInTheDocument()
})
