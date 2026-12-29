import { render, screen } from '@testing-library/react'
import AgentContextStatus from './AgentContextStatus'
import { LocaleProvider, LOCALE_STORAGE_KEY } from '../../locale/LocaleProvider'

beforeEach(() => localStorage.clear())

test('English mode: academic status loading and error notes are English', () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  const { rerender } = render(
    <LocaleProvider><AgentContextStatus messages={[]} academicContextPhase="loading" /></LocaleProvider>,
  )
  expect(screen.getByRole('status')).toHaveTextContent('Loading your saved academic status…')
  rerender(
    <LocaleProvider><AgentContextStatus messages={[]} academicContextPhase="error" /></LocaleProvider>,
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Your saved academic status could not be loaded. Building is blocked so it is not overwritten.',
  )
})

test('Hebrew mode unchanged', () => {
  render(<LocaleProvider><AgentContextStatus messages={[]} academicContextPhase="loading" /></LocaleProvider>)
  expect(screen.getByRole('status')).toHaveTextContent('טוען את הסטטוס האקדמי השמור…')
})
