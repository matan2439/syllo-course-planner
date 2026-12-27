import { render, screen } from '@testing-library/react'
import TermsPage from './page'
import { LEGAL_VERSIONS } from '../../../shared/billing/legal_versions'

jest.mock('../../features/shell/components/ShaderGradientBackground', () => () => null)

test('terms cover the live planning, AI, community, bidding and consumer risks without enabling sales', () => {
  render(<TermsPage />)
  expect(screen.getByRole('heading', { name: 'תנאי שימוש' })).toBeInTheDocument()
  expect(screen.getByText(new RegExp(LEGAL_VERSIONS.supplierTerms))).toBeInTheDocument()
  for (const text of [
    'שירות עצמאי ומידע אקדמי',
    'עוזר בינה מלאכותית והמלצות אוטומטיות',
    'מערכת שעות, חלופות, יומן ובידינג',
    'הערות, חוות דעת ותוכן משתמשים',
    'תלונות, דיווח והסרת תוכן',
    'אחריות והגבלת סיכונים',
    'חבילות, תשלומים, ביטולים והחזרים',
  ]) expect(screen.getByRole('heading', { name: new RegExp(text) })).toBeInTheDocument()
  expect(screen.getByText(/אינן פתוחות לרכישה/)).toBeInTheDocument()
  expect(screen.getByText(/לא תישלל זכות ביטול או החזר/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'מדיניות ההחזרים' })).toHaveAttribute('href', '/refund-policy')
  expect(screen.getByRole('link', { name: 'מדיניות הפרטיות' })).toHaveAttribute('href', '/privacy')
  expect(LEGAL_VERSIONS.supplierTerms).toMatch(/DRAFT/)
  expect(LEGAL_VERSIONS.privacyPolicy).toMatch(/DRAFT/)
})
