import { fireEvent, render, screen, within } from '@testing-library/react'
import AlternativeBoardSwitcher from './AlternativeBoardSwitcher'
import { LocaleProvider, LOCALE_STORAGE_KEY } from '../../locale/LocaleProvider'
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ refreshCreditBalance: jest.fn() }) }))
beforeEach(() => localStorage.clear())

const alternative = (candidateId: string, labelHe: string) => ({
  candidateId,
  normalizedIdentity: candidateId,
  recommended: candidateId === 'a',
  applyable: true,
  semesters: [],
  constraintFingerprint: 'cf',
  profileVersion: 1,
  snapshotId: 'snap',
  nonDominated: true,
  composedUtility: 0,
  objectiveScores: [],
  labelHe,
  differencesHe: [],
  workload: { peakHours: 4, totalHours: 8, activePeriods: 2 },
})

test('each button shows the alternative name and workload; its courses live in the expandable details', () => {
  const onSelect = jest.fn()
  const alternatives = [
    { ...alternative('a', 'עומס מאוזן'), semesters: [{ semesterId: 'year_3_semester_a', courseIds: ['c-1'] }] },
    { ...alternative('b', 'סיום מהיר'), semesters: [{ semesterId: 'year_3_semester_b', courseIds: ['c-2'] }] },
  ]
  render(<AlternativeBoardSwitcher alternatives={alternatives} selectedId="a" onSelect={onSelect} courseNameById={{ 'c-1': 'מבוא למערכות', 'c-2': 'תכנון מתקדם' }} />)
  expect(screen.getByTestId('alternative-board-switcher')).toHaveTextContent('בחרו חלופה להצגה על הלוח')
  const first = screen.getByRole('radio', { name: /עומס מאוזן/ })
  expect(first).toHaveAttribute('aria-checked', 'true')
  // Card shows name + workload badge; courses never appear inside the button
  expect(first).toHaveTextContent('✓ חלופה א׳ · עומס מאוזן')
  expect(first).toHaveTextContent('4 ש״ש שיא · 2 סמסטרים')
  expect(first).not.toHaveTextContent('מבוא למערכות')
  const second = screen.getByRole('radio', { name: /סיום מהיר/ })
  expect(second).toHaveTextContent('חלופה ב׳ · סיום מהיר')
  expect(second).not.toHaveTextContent('תכנון מתקדם')
  // The shown alternative's courses are in the details section, not in a button.
  const preview = screen.getByTestId('alternative-preview-a')
  expect(preview).toHaveAttribute('aria-label', 'תצוגת לוח: חלופה א׳ · עומס מאוזן')
  expect(preview.closest('details')).not.toBeNull()
  expect(within(preview).getByText('מבוא למערכות')).toBeInTheDocument()
  expect(within(preview).getByText('שנה ג׳ — סמסטר א׳')).toBeInTheDocument()
  fireEvent.click(second)
  expect(onSelect).toHaveBeenCalledWith('b')
})

test('card shows numeric grade axis with coverage and labelled directional market estimate', () => {
  const alternatives = [
    {
      ...alternative('a', 'עומס מאוזן'),
      axisScores: {
        grade: { value: 86.67, gradedHours: 6, totalHours: 9, coursesWithData: 2, coursesTotal: 3 },
        market: {
          status: 'directional_estimate' as const, level: 'high' as const, areas: ['robotics'],
          labelHe: 'ביקוש בשוק העבודה: גבוה (רובוטיקה) — הערכה כיוונית — לא נתון שכר/משרות מדויק',
        },
      },
    },
    alternative('b', 'סיום מהיר'),
  ]
  render(<AlternativeBoardSwitcher alternatives={alternatives} selectedId="a" onSelect={jest.fn()} courseNameById={{}} />)
  expect(screen.getByRole('radio', { name: /עומס מאוזן/ }))
    .toHaveTextContent('ממוצע ציונים היסטורי משוקלל: 86.7 (על 6 מתוך 9 ש״ש עם נתון)')
  expect(screen.getByRole('radio', { name: /עומס מאוזן/ }))
    .toHaveTextContent('ביקוש בשוק העבודה: גבוה (רובוטיקה) — הערכה כיוונית — לא נתון שכר/משרות מדויק')
})

test('English selector localizes UI and axis evidence without altering selected plan', () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  const onSelect = jest.fn()
  const alternatives = [
    { ...alternative('a', 'Balanced'), semesters: [{ semesterId: 'year_3_semester_a', courseIds: ['c-1'] }],
      axisScores: {
        grade: { value: 86.67, gradedHours: 6, totalHours: 9, coursesWithData: 2, coursesTotal: 3 },
        market: { status: 'directional_estimate' as const, level: 'high' as const, areas: ['robotics'], labelHe: 'רובוטיקה' },
      } },
    alternative('b', 'Compact'),
  ]
  render(<LocaleProvider><AlternativeBoardSwitcher alternatives={alternatives} selectedId="a" onSelect={onSelect} courseNameById={{ 'c-1': 'שם מקורי' }} /></LocaleProvider>)
  const board = screen.getByTestId('alternative-board-switcher')
  expect(board).toHaveAttribute('dir', 'ltr')
  expect(board).toHaveTextContent('Preview only — your board is unchanged')
  expect(board).toHaveTextContent('Weighted historical grade average: 86.7')
  expect(board).toHaveTextContent('Labor-market demand: high (robotics) (directional estimate, not exact salary/job data)')
  expect(board).toHaveTextContent('Year 3 — Semester A')
  expect(board).toHaveTextContent('c-1')
  expect(board.textContent).not.toMatch(/[א-ת]/)
  fireEvent.click(screen.getByRole('radio', { name: /Compact/ }))
  expect(onSelect).toHaveBeenCalledWith('b')
})
