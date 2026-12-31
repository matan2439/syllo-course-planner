import { fireEvent, render, screen, within } from '@testing-library/react'
import PricingPage from '../../app/pricing/page'
import PricingReviewPage from '../../app/pricing/review/page'
import { LocaleProvider } from '../locale/LocaleProvider'
import { useAuth } from '../auth/AuthProvider'
import { BUY_CREDITS_EVENT, OPEN_ACCOUNT_EVENT } from './ai_access'

jest.mock('../auth/AuthProvider', () => ({ useAuth: jest.fn() }))
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
jest.mock('../shell/components/ProductShell', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}))

const previousVercelEnv = process.env.VERCEL_ENV

beforeEach(() => {
  localStorage.clear()
  document.documentElement.lang = 'he'
  document.documentElement.dir = 'rtl'
  ;(useAuth as jest.Mock).mockReturnValue({ enabled: true, loading: false, user: null, profile: null })
  process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN = 'live_test'
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true, environment: 'production', packages: [] }) })) as never
})

afterEach(() => {
  if (previousVercelEnv === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = previousVercelEnv
})

test('production and unknown environments deny the proposed pricing route', () => {
  process.env.VERCEL_ENV = 'production'
  expect(() => PricingReviewPage()).toThrow('NOT_FOUND')
  delete process.env.VERCEL_ENV
  expect(() => PricingReviewPage()).toThrow('NOT_FOUND')
})

test('normal /pricing keeps the real closed sales state, old allowances and existing disclosures', async () => {
  process.env.VERCEL_ENV = 'preview'
  render(<LocaleProvider><PricingPage /></LocaleProvider>)
  await screen.findByText('הרכישה עדיין אינה זמינה.')
  expect(screen.getByText('$6.99')).toBeVisible()
  expect(screen.getByText('15 תשובות AI')).toBeVisible()
  expect(screen.getByText('20 תשובות AI')).toBeVisible()
  expect(screen.queryByText('$15.99')).toBeNull()
  expect(screen.queryByText('טיוטה · לא זמינה לרכישה')).toBeNull()
  expect(screen.getByText('מה נחשב שימוש?')).toBeVisible()
  expect(screen.getByText('החלטות לימודים נשארות בידיים שלכם')).toBeVisible()
  expect(screen.queryByRole('button', { name: /לרכוש|רכישת קרדיטים/ })).toBeNull()
})

test('review-only proposed tiers are cumulative, indicative, bilingual and non-interactive', () => {
  process.env.VERCEL_ENV = 'preview'
  const buy = jest.fn(), account = jest.fn()
  window.addEventListener(BUY_CREDITS_EVENT, buy)
  window.addEventListener(OPEN_ACCOUNT_EVENT, account)
  try {
    render(<LocaleProvider><PricingReviewPage /></LocaleProvider>)
    expect(screen.getByText('טיוטה · לא זמינה לרכישה')).toBeVisible()
    expect(screen.getByText('חינם · תכנון ידני')).toBeVisible()
    const cards = screen.getAllByRole('article')
    for (const [i, label, price, units] of [[0,'בסיס','$9.99',10],[1,'סמסטר','$15.99',20],[2,'תואר','$21.99',30]] as const) {
      const card = within(cards[i])
      expect(card.getByRole('heading', { name: label })).toBeVisible()
      expect(card.getByText(price)).toBeVisible()
      expect(card.getByText(`${units} יחידות שימוש מוצעות`)).toBeVisible()
      expect(card.getByText('לא זמין לרכישה')).toBeVisible()
    }
    expect(within(cards[1]).getByText('כל מה שבבסיס, וגם:')).toBeVisible()
    expect(within(cards[2]).getByText('כל מה שבסמסטר, וגם:')).toBeVisible()
    expect(within(cards[1]).getByText('מומלץ לתכנון סמסטר')).toBeVisible()
    expect(screen.getByTestId('proposed-package-grid')).toHaveClass('grid-cols-1', 'md:grid-cols-3')
    expect(document.documentElement.dir).toBe('rtl')
    fireEvent.click(screen.getByRole('button',{name:'English'}))
    expect(document.documentElement.dir).toBe('ltr')
    expect(screen.getByText('DRAFT · NOT AVAILABLE')).toBeVisible()
    expect(screen.getByText('Free · manual planning')).toBeVisible()
    expect(screen.getByRole('heading',{name:'Basic'})).toBeVisible()
    expect(screen.getByRole('heading',{name:'Semester'})).toBeVisible()
    expect(screen.getByRole('heading',{name:'Degree'})).toBeVisible()
    expect(screen.getAllByText('Not available to buy')).toHaveLength(3)
    expect(screen.getByText('Everything in Basic, plus:')).toBeVisible()
    expect(screen.getByText('Everything in Semester, plus:')).toBeVisible()
    expect(screen.getByText(/Different actions may use different amounts/)).toBeVisible()
    expect(screen.getByText('Current package disclosures (not the proposed usage rules)')).toBeVisible()
    expect(screen.getByText('What counts as one use?')).toBeVisible()
    expect(screen.getByText('Academic decisions are yours')).toBeVisible()
    expect(screen.queryByText('טיוטה · לא זמינה לרכישה')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(2) // language switches only
    expect(global.fetch).not.toHaveBeenCalled()
    expect(buy).not.toHaveBeenCalled()
    expect(account).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener(BUY_CREDITS_EVENT, buy)
    window.removeEventListener(OPEN_ACCOUNT_EVENT, account)
  }
})
