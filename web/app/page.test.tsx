import { render, screen, within } from '@testing-library/react'
import Home from './page'

jest.mock('../features/shell/components/ShaderGradientBackground', () => () => null)

test('home is a focused entry point with the product and legal information available separately', () => {
  render(<Home />)
  const hero = screen.getByRole('main')
  expect(within(hero).getByRole('heading', { level: 1, name: 'תכנון לימודים, פשוט יותר.' })).toBeInTheDocument()
  expect(hero.querySelectorAll('p')).toHaveLength(1)
  expect(within(hero).getByRole('link', { name: 'התחילו לתכנן' })).toHaveAttribute('href', '/universities')
  expect(within(hero).getByRole('link', { name: 'המשך לתוכנית שלי' })).toHaveAttribute('href', '/planner')
  expect(within(hero).queryByText(/Proposed one-time packages/)).not.toBeInTheDocument()
  const footer = screen.getByRole('contentinfo')
  for (const [name, href] of [
    ['על המוצר', '/product'], ['מחירים', '/pricing'], ['תנאי שימוש', '/terms'],
    ['פרטיות', '/privacy'], ['החזרים', '/refund-policy'], ['יצירת קשר', '/contact'],
    ['הרשמה מוקדמת', '/waitlist'],
  ]) expect(within(footer).getByRole('link', { name })).toHaveAttribute('href', href)
  expect(within(footer).getByText(/ללא זיקה רשמית/)).toBeInTheDocument()
})
