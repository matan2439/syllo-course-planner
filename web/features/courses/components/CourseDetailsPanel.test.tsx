import { render, screen } from '@testing-library/react'
import CourseDetailsPanel from './CourseDetailsPanel'
import type { CourseDetailsVM } from '../../../lib/course-details'

const base: CourseDetailsVM = {
  id: '0542-4123', name: 'תהליכי מעבר חום וחומר', weeklyHours: 4, credits: 4,
  category: null, offered: ['B'], prerequisites: [{ id: '0542-2500', name: 'מכניקת הזורמים (1)' }],
  prerequisiteStatus: 'verified', prerequisitesLabel: 'מכניקת הזורמים (1)', syllabusUrl: null,
}

test('shows verified prerequisites, credits and weekly hours instead of "אין דרישות קדם"', () => {
  render(<CourseDetailsPanel course={base} onClose={() => {}} />)
  expect(screen.getByText(/מכניקת הזורמים \(1\)/)).toBeInTheDocument()
  expect(screen.queryByText('אין דרישות קדם')).not.toBeInTheDocument()
  expect(screen.getByText('4 נ״ז')).toBeInTheDocument()
  expect(screen.getByText('4 ש״ש')).toBeInTheDocument()
})

test('unknown prerequisite data is not presented as "אין דרישות קדם"', () => {
  render(<CourseDetailsPanel course={{ ...base, prerequisites: [], prerequisiteStatus: 'unknown', prerequisitesLabel: null }} onClose={() => {}} />)
  expect(screen.queryByText('אין דרישות קדם')).not.toBeInTheDocument()
  expect(screen.getByText(/לא ידוע — לא נמצא מידע מאומת על דרישות קדם/)).toBeInTheDocument()
})

test('verified-none still shows "אין דרישות קדם"', () => {
  render(<CourseDetailsPanel course={{ ...base, prerequisites: [], prerequisiteStatus: 'verified_none', prerequisitesLabel: null }} onClose={() => {}} />)
  expect(screen.getByText('אין דרישות קדם')).toBeInTheDocument()
})

test('a course officially not offered this year explains why it cannot be placed', () => {
  render(<CourseDetailsPanel course={{ ...base, offered: [], offeredInYear: false }} onClose={() => {}} />)
  expect(screen.getByText('סמסטרי הצעה')).toBeInTheDocument()
  expect(screen.getByText(/לא מוצע השנה לפי נתוני האוניברסיטה/)).toBeInTheDocument()
})

test('unknown offering data is not presented as not offered', () => {
  render(<CourseDetailsPanel course={{ ...base, offered: [], offeredInYear: null }} onClose={() => {}} />)
  expect(screen.getByText(/אין נתון רשמי על סמסטר ההצעה/)).toBeInTheDocument()
  expect(screen.queryByText(/לא מוצע השנה/)).not.toBeInTheDocument()
})

test('missing assessment and average data reads as unknown, not hidden', () => {
  render(<CourseDetailsPanel course={base} onClose={() => {}} />)
  expect(screen.getByText('נתונים ששימשו לסינון במאגר')).toBeInTheDocument()
  expect(screen.getByText(/הערכה לא ידועה/)).toBeInTheDocument()
  expect(screen.getByText(/ממוצע לא ידוע/)).toBeInTheDocument()
})
