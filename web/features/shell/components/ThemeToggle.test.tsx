import { fireEvent, render, screen } from '@testing-library/react'
import ThemeToggle, { ContrastToggle } from './ThemeToggle'

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme')
  localStorage.clear()
})

test('toggles the explicit theme and persists it for the shell and legacy planner', () => {
  render(<ThemeToggle />)
  const button = screen.getByRole('button', { name: 'מעבר למצב לילה' })
  fireEvent.click(button)
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('tau_theme')).toBe('dark')
  expect(screen.getByRole('button', { name: 'מעבר למצב יום' })).toHaveTextContent('יום')
})

test('theme and contrast icons are inline SVG, not font glyphs that render as tofu boxes', () => {
  // Live check 2026-12-23: the moon glyph next to "לילה" rendered as an
  // empty rectangle (codepoint missing from the UI font stack).
  const { container } = render(<ThemeToggle />)
  const button = screen.getByRole('button', { name: 'מעבר למצב לילה' })
  expect(button.querySelector('svg')).not.toBeNull()
  expect(button.textContent).not.toMatch(/[☀☾]/)
  expect(button).toHaveTextContent('לילה')
  fireEvent.click(button)
  const dayButton = screen.getByRole('button', { name: 'מעבר למצב יום' })
  expect(dayButton.querySelector('svg')).not.toBeNull()
  expect(dayButton.textContent).not.toMatch(/[☀☾]/)
  expect(container.querySelectorAll('svg')).toHaveLength(1)
})

test('contrast icon is inline SVG, not a half-circle font glyph', () => {
  render(<ContrastToggle />)
  const button = screen.getByRole('button', { name: 'ניגודיות גבוהה' })
  expect(button.querySelector('svg')).not.toBeNull()
  expect(button.textContent).not.toContain('◐')
})
