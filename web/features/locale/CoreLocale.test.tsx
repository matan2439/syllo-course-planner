import { fireEvent, render, screen } from '@testing-library/react'
import { LocaleProvider, LOCALE_STORAGE_KEY } from './LocaleProvider'
import ProductShell from '../shell/components/ProductShell'
import NativePlannerBoard from '../planner/components/NativePlannerBoard'
import { BoardLoading } from '../planner/components/BoardStatus'
import { boardModelToVM } from '../../lib/planner/board-vm'
import { boardResponseToModel } from '../../../shared/planner/adapters'

jest.mock('../shell/components/ShaderGradientBackground', () => ({ __esModule: true, default: () => null }))
beforeEach(() => localStorage.clear())

test('header language choice translates shell actions and footer and changes direction', () => {
  render(<LocaleProvider><ProductShell programId="mechanical_engineering_2025"><p>Content</p></ProductShell></LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'English' }))
  expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Change program/ })).toHaveAttribute('href', '/programs?program=mechanical_engineering_2025')
  expect(screen.getByRole('navigation', { name: 'Service information' })).toBeInTheDocument()
  expect(document.documentElement).toHaveAttribute('dir', 'ltr')
})

test('English board labels and removal actions retain the course identity and semester target', () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  const removed: string[] = []
  const board = boardModelToVM(boardResponseToModel({
    metadata: { board_data_version: 'rev-1' },
    semesters: [
      { semester_id: 'year_3_semester_a', courses: [{ course_id: 'E-1', name_he: 'מכניקת זורמים', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false }] },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }))
  render(<LocaleProvider><NativePlannerBoard board={board} onRemoveCourse={(id) => removed.push(id)} /></LocaleProvider>)
  expect(screen.getByRole('heading', { name: 'Year 3 — Semester A' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Year 3 — Semester B' })).toHaveTextContent('No courses scheduled')
  expect(screen.getByText('Course E-1')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Course E-1 from board' }))
  expect(removed).toEqual(['E-1'])
})

test('loading state follows the selected language', () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  render(<LocaleProvider><BoardLoading /></LocaleProvider>)
  expect(screen.getByRole('region', { name: 'Current plan' })).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Loading your current plan')
})

test('English mode shows the English program name in the shell chip', () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  render(<LocaleProvider><ProductShell programId="mechanical_engineering_2027"><p>Content</p></ProductShell></LocaleProvider>)
  expect(screen.getByRole('link', { name: /Mechanical Engineering · 2027\. Change program/ })).toBeInTheDocument()
})


test('language segment stays visible and independent in all palette modes, without opening profile', () => {
  document.documentElement.dataset.theme = 'light'
  delete document.documentElement.dataset.contrast
  render(<LocaleProvider><ProductShell programId="mechanical_engineering_2027"><p>Content</p></ProductShell></LocaleProvider>)
  expect(screen.getAllByRole('button', { name: 'English' })).toHaveLength(1)
  expect(screen.getByRole('group', { name: 'שפת הממשק' })).toHaveAttribute('dir', 'ltr')
  expect(screen.getByRole('button', { name: 'English' })).toHaveClass('language-switcher-button')
  expect(screen.getByRole('button', { name: 'עברית' })).toHaveClass('language-switcher-button')
  fireEvent.click(screen.getByRole('button', { name: 'English' }))
  expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('group', { name: 'Interface language' })).toHaveAttribute('dir', 'ltr')
  fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  fireEvent.click(screen.getByRole('button', { name: 'High contrast' }))
  expect(document.documentElement.dataset.contrast).toBe('high')
  fireEvent.click(screen.getByRole('button', { name: 'עברית' }))
  expect(document.documentElement).toHaveAttribute('dir', 'rtl')
  expect(document.documentElement).toHaveAttribute('lang', 'he')
  expect(screen.getByRole('button', { name: 'עברית' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'מעבר למצב יום' })).toBeInTheDocument()
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(document.documentElement.dataset.contrast).toBe('high')
  expect(screen.queryByRole('button', { name: 'High contrast' })).not.toBeInTheDocument()
})
