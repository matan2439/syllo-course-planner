import { fireEvent, render, screen } from '@testing-library/react'
import CourseCard from './CourseCard'

test('an elective with a categoryId gets the matching category accent class', () => {
  render(<CourseCard course={{
    id: 'FLU-1', name: 'זרימה', weeklyHours: 3, type: 'elective', difficulty: null,
    syllabusUrl: null, hasWarnings: false, categoryId: 'fluids',
  }} />)
  expect(screen.getByText('זרימה').closest('[data-category]')).toHaveAttribute('data-category', 'fluids')
})

test('a mandatory course has no data-category attribute', () => {
  // Named distinctly from the mandatory type badge text ('חובה') so getByText
  // resolves to the course name alone instead of matching both.
  render(<CourseCard course={{
    id: 'M-1', name: 'יסודות המכניקה', weeklyHours: 4, type: 'mandatory', difficulty: null,
    syllabusUrl: null, hasWarnings: false,
  }} />)
  expect(screen.getByText('יסודות המכניקה').closest('[data-category]')).toBeNull()
})

test('an annual course renders like any other card (no special layout) but is never draggable, even with 2+ offered semesters', () => {
  render(<CourseCard course={{
    id: 'ANN-1', name: 'קורס שנתי לדוגמה', weeklyHours: 4, type: 'mandatory', difficulty: null,
    syllabusUrl: null, hasWarnings: false, isAnnual: true,
    offeredSemesters: ['year_3_semester_a', 'year_3_semester_b'],
  }} onMove={jest.fn()} moveDestinations={[
    { semesterId: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' },
    { semesterId: 'year_3_semester_b', label: 'שנה ג׳ — סמסטר ב׳' },
  ]} />)
  expect(screen.getByText('שנתי (א׳+ב׳)')).toBeInTheDocument()
  expect(screen.getByText('קורס שנתי לדוגמה').closest('[draggable]')).toHaveAttribute('draggable', 'false')
  expect(screen.queryByText(/גרור להעברה/)).toBeNull()
  expect(screen.queryByText(/אפשרויות העברה/)).toBeNull()
})

test('a placed mandatory course can be removed from the board', () => {
  const onRemove = jest.fn()
  render(<CourseCard course={{
    id: 'M-2', name: 'מכניקת מוצקים', weeklyHours: 4, type: 'mandatory', difficulty: null,
    syllabusUrl: null, hasWarnings: false,
  }} onRemove={onRemove} />)
  fireEvent.click(screen.getByRole('button', { name: /הסר מכניקת מוצקים מהלוח/ }))
  expect(onRemove).toHaveBeenCalledWith('M-2')
})

test('remove and move controls are 44px touch targets (the only remove/move path on phones, where drag does not work)', () => {
  const onMove = jest.fn()
  render(<CourseCard course={{
    id: 'M-3', name: 'תרמודינמיקה', weeklyHours: 4, type: 'mandatory', difficulty: null,
    syllabusUrl: null, hasWarnings: false,
    offeredSemesters: ['year_2_semester_a', 'year_2_semester_b'],
  }} onRemove={jest.fn()} onMove={onMove} moveDestinations={[
    { semesterId: 'year_2_semester_b', label: 'שנה ב׳ — סמסטר ב׳' },
  ]} />)
  // min-h-11 is Tailwind's 2.75rem = 44px, matching the phone bottom bar.
  expect(screen.getByRole('button', { name: /הסר תרמודינמיקה מהלוח/ })).toHaveClass('min-h-11')
  const moveButton = screen.getByRole('button', { name: /העבר תרמודינמיקה אל/ })
  expect(moveButton).toHaveClass('min-h-11')
  expect(screen.getByText(/אפשרויות העברה עבור תרמודינמיקה/)).toHaveClass('py-3.5')
  fireEvent.click(moveButton)
  expect(onMove).toHaveBeenCalledWith('M-3', 'year_2_semester_b')
})
