import { act, fireEvent, render, screen } from '@testing-library/react'
import SiteTour, { startTour, TOUR_DONE_KEY, tourOwnerKey } from './SiteTour'

const steps = [
  { title: ['ראשון', 'First'] as [string, string], body: ['א', 'a'] as [string, string] },
  { target: '#missing', title: ['שני', 'Second'] as [string, string], body: ['ב', 'b'] as [string, string], prepare: jest.fn() },
]

beforeEach(() => localStorage.clear())

test('opt-in tour walks Next/Back, prepares steps, and remembers completion', () => {
  render(<SiteTour steps={steps} />)
  expect(screen.queryByRole('dialog')).toBeNull() // never auto-starts
  act(() => startTour())
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'הקודם' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'הבא' }))
  expect(screen.getByRole('dialog', { name: 'שני' })).toBeInTheDocument()
  expect(steps[1].prepare).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'הקודם' }))
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' }) // RTL: left = forward
  fireEvent.click(screen.getByRole('button', { name: 'סיום' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(TOUR_DONE_KEY)).toBe('1')
})

test('Skip and Escape end the tour', () => {
  render(<SiteTour steps={steps} />)
  act(() => startTour())
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => startTour())
  fireEvent.click(screen.getByRole('button', { name: 'דלג' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('authenticated first visit auto starts, resumes after remount, and remembers completion per account', () => {
  const first = render(<SiteTour steps={steps} ownerId="owner-a" autoStart />)
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'הבא' }))
  expect(localStorage.getItem(tourOwnerKey('owner-a'))).toBe('step:1')
  first.unmount()
  const resumed = render(<SiteTour steps={steps} ownerId="owner-a" autoStart />)
  expect(screen.getByRole('dialog', { name: 'שני' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'סיום' }))
  expect(localStorage.getItem(tourOwnerKey('owner-a'))).toBe('1')
  resumed.unmount()
  const completed = render(<SiteTour steps={steps} ownerId="owner-a" autoStart />)
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => startTour())
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
  completed.unmount()
  render(<SiteTour steps={steps} ownerId="owner-b" autoStart />)
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
})

test('legacy anonymous completion is preserved without attributing it to an account', () => {
  localStorage.setItem(TOUR_DONE_KEY, '1')
  const first = render(<SiteTour steps={steps} ownerId="owner-a" autoStart />)
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
  expect(localStorage.getItem(TOUR_DONE_KEY)).toBe('1')
  expect(localStorage.getItem(tourOwnerKey('owner-a'))).toBe('step:0')
  first.unmount()
  render(<SiteTour steps={steps} ownerId="owner-b" autoStart />)
  expect(screen.getByRole('dialog', { name: 'ראשון' })).toBeInTheDocument()
})
