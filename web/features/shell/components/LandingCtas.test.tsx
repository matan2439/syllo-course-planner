import { render, screen } from '@testing-library/react'
import LandingCtas from './LandingCtas'
import { LAST_PROGRAM_KEY } from '../last-program'

beforeEach(() => localStorage.clear())

test('a first visit starts with program choice and offers the default plan as the secondary link', () => {
  render(<LandingCtas />)
  expect(screen.getByRole('link', { name: 'התחילו לתכנן' })).toHaveAttribute('href', '/universities')
  expect(screen.getByRole('link', { name: 'המשך לתוכנית שלי' })).toHaveAttribute('href', '/planner')
})

test('a returning student goes straight back to the remembered program', async () => {
  localStorage.setItem(LAST_PROGRAM_KEY, 'electrical_engineering_2027')
  render(<LandingCtas />)
  expect(await screen.findByRole('link', { name: 'המשך לתוכנית שלי' }))
    .toHaveAttribute('href', '/planner?program=electrical_engineering_2027')
  expect(screen.getByRole('link', { name: 'בחירת תוכנית אחרת' })).toHaveAttribute('href', '/programs')
})

test.each([
  'mechanical_engineering_2025',
  'mechanical_engineering_biomedical_track_2025',
])('a remembered unavailable program (%s) never links to a 404 planner', async (id) => {
  localStorage.setItem(LAST_PROGRAM_KEY, id)
  render(<LandingCtas />)
  expect(await screen.findByRole('link', { name: 'בחירת תוכנית' }))
    .toHaveAttribute('href', '/programs')
  expect(screen.getByText('התוכנית הקודמת שלך אינה זמינה כרגע')).toBeInTheDocument()
  const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
  expect(hrefs.some((href) => href?.includes(id))).toBe(false)
})

test('an unknown remembered id is ignored', () => {
  localStorage.setItem(LAST_PROGRAM_KEY, 'not_a_program')
  render(<LandingCtas />)
  expect(screen.getByRole('link', { name: 'התחילו לתכנן' })).toBeInTheDocument()
})
