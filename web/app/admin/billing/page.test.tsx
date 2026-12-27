import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import BillingAdminPage from './page'

const OVERVIEW = {
  ok: true, health: 'review', invariant_violations: 0, last_reconciliation: null,
  payments: { purchases: 3, refunds: 1, partial_refunds: 0, disputes: 0, refunds_after_consumption: 1, credits_sold: 150 },
  money_by_currency: [{ currency: 'ILS', gross: 15000, refunded: 5000 }],
  purchased_credits: { consumed: 40, unused: 60, revoked: 50 },
  open_alerts: { review: 1, critical: 0 },
}
const EVIDENCE = {
  statement: 'Authenticated Syllo account u purchased 50 Syllo Credits',
  purchase: { payment_id: '7', syllo_user_id: 'u', paddle_transaction_id: 'txn_1', package_id: 'credits_small', amount_total: 5000, currency: 'ILS', status: 'refunded', refunded_amount: 5000, dispute_state: 'none', purchased_at: '2026-09-29T10:00:00.000Z', terms_accepted: { purchase_disclosure: 'v1' } },
  credits: { purchased: 50, consumed: 10, unused: 0, revoked: 40 },
  service_delivery: { operations: [{ operation_id: 'op_1', delivered_at: '2026-09-29T10:05:00.000Z', endpoint: 'conversation', model: 'm', credits_from_this_purchase: 1, input_tokens: 1, output_tokens: 2 }] },
  policy_decisions: [{ policy_version: 'syllo-technical-2026-09-v1' }],
}

const CASE = {
  ok: true, draft_saved: false, evidence: EVIDENCE, timeline: [], actions: [{ id: 3, created_at: '2026-09-29T11:00:00.000Z', action: 'add_case_note', reason: 'called' }],
  case: { id: 1, code: 'refund_after_consumption', severity: 'review', status: 'open', case_status: 'open', payment_id: 7, customer_email: 'student@example.com', notes: [{ at: '2026-09-29T11:00:00.000Z', text: 'called' }], details: {} },
  draft: '[DRAFT draft-v1-unreviewed · Syllo case #1]\n[REQUIRES LEGAL REVIEW]',
}

const PAYMENT = { id: 7, user_id: 'account-one', status: 'refunded', package_id: 'credits_small', amount_total: 5000, currency: 'ILS', refunded_amount: 5000, credits_purchased: 50, credits_consumed: 10, credits_revoked: 40, paddle_transaction_id: 'txn_1', manual_review_required: true }

function mockFetch(status = 200, opts: { overview?: typeof OVERVIEW; payments?: typeof PAYMENT[]; detail?: Record<string, unknown> } = {}) {
  global.fetch = jest.fn(async (url: string) => {
    const path = url.replace('/api/billing/admin/', '')
    const body = status !== 200 ? { ok: false, code: 'FORBIDDEN' }
      : path.startsWith('overview') ? opts.overview ?? OVERVIEW
      : path.startsWith('alerts') ? { ok: true, alerts: [{ id: 1, severity: 'review', status: 'open', case_status: 'open', code: 'refund_after_consumption', payment_id: 7, details: {} }] }
      : path.startsWith('reconcile-runs') ? { ok: true, runs: [{ id: 9, started_at: '2026-09-29T03:17:00.000Z', trigger: 'cron', status: 'ok', checked: 3, repaired: 0, escalated: 0, findings: [] }] }
      : path.startsWith('actions') ? { ok: true, actions: [{ id: 3, created_at: '2026-09-29T11:00:00.000Z', action: 'add_case_note', target: 'alert:1', reason: 'called' }] }
      : path.startsWith('case') ? CASE
      : path.startsWith('payments') ? { ok: true, payments: opts.payments ?? [PAYMENT] }
      : { ok: true, evidence: EVIDENCE, timeline: [{ at: '2026-09-29T10:00:00.000Z', kind: 'grant', label: '50 credits granted' }], alerts: [], risk: { payment_risk_state: 'normal' }, ...opts.detail }
    return { ok: status === 200, status, json: async () => body } as Response
  }) as never
}

test('shows health, metrics, review queue, and a purchase with timeline and evidence', async () => {
  mockFetch()
  render(<BillingAdminPage />)
  expect(await screen.findByTestId('health')).toHaveTextContent('יש מקרים שמחכים לבדיקה')
  expect(screen.getByText('קרדיטים בתשלום שלא נוצלו').nextSibling).toHaveTextContent('60')
  const purchaseRow = screen.getByRole('button', { name: 'פרטי רכישה #7' }).closest('li')!
  expect(purchaseRow).toHaveTextContent('נרכשו: 50')
  expect(purchaseRow).toHaveTextContent('נוצלו: 10')
  expect(purchaseRow).toHaveTextContent('בוטלו: 40')
  expect(screen.getByRole('button', { name: 'פתיחת תיק #1' })).toBeInTheDocument()
  expect(screen.getByText(/#9 .* cron · ok/)).toBeInTheDocument()
  expect(screen.getByText(/add_case_note · alert:1/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'פרטי רכישה #7' }))
  const detail = await screen.findByTestId('payment-detail')
  expect(detail).toHaveTextContent('50 credits granted')
  fireEvent.click(screen.getByRole('button', { name: 'ראיות' }))
  expect(detail).toHaveTextContent('op_1')
  expect(screen.getByRole('link', { name: 'JSON ↓' })).toHaveAttribute('href', '/api/billing/admin/evidence?id=7')
})

test('non-developers see only a refusal', async () => {
  mockFetch(403)
  render(<BillingAdminPage />)
  await waitFor(() => expect(screen.getByText('אין הרשאה.')).toBeInTheDocument())
})

test('a case opens with its auto-generated draft, notes and history; there is no send button', async () => {
  mockFetch()
  render(<BillingAdminPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'פתיחת תיק #1' }))
  const pane = await screen.findByTestId('case-detail')
  expect(pane).toHaveTextContent('student@example.com')
  expect((screen.getByRole('textbox', { name: 'טיוטת תשובה' }) as HTMLTextAreaElement).value).toMatch(/REQUIRES LEGAL REVIEW/)
  expect(pane).toHaveTextContent('called')
  expect(screen.getByRole('button', { name: 'העתקה' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /שליחה|send/i })).toBeNull()
})

test('the purchases filter asks the server for refunds and disputes', async () => {
  mockFetch()
  render(<BillingAdminPage />)
  fireEvent.change(await screen.findByRole('combobox', { name: 'סינון רכישות' }), { target: { value: 'chargeback' } })
  await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.map((c) => c[0])).toContain('/api/billing/admin/payments?status=chargeback'))
})

describe('reasons are asked in the page, never with window.prompt (embedded browsers may block it)', () => {
  const posts = () => (global.fetch as jest.Mock).mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, JSON.parse(init.body)])
  let prompt: jest.SpyInstance
  beforeEach(() => { prompt = jest.spyOn(window, 'prompt').mockImplementation(() => { throw new Error('window.prompt must not be used') }) })
  afterEach(() => prompt.mockRestore())

  test('closing a case asks for a reason in a dialog and sends it', async () => {
    mockFetch()
    render(<BillingAdminPage />)
    await screen.findByRole('button', { name: 'פתיחת תיק #1' })
    fireEvent.click(screen.getByRole('button', { name: 'סגירה' }))
    const dialog = await screen.findByRole('dialog', { name: 'סיבה לסגירת ההתראה:' })
    const ok = screen.getByRole('button', { name: 'אישור' })
    expect(ok).toBeDisabled() // the server rejects reasons under 3 characters
    expect(dialog).toHaveTextContent('נדרשת סיבה של 3 תווים לפחות')
    fireEvent.change(screen.getByRole('textbox', { name: 'סיבה' }), { target: { value: '  sandbox test artifact  ' } })
    fireEvent.click(ok)
    await waitFor(() => expect(posts()).toEqual([['/api/billing/admin/alerts/resolve', { id: '1', reason: 'sandbox test artifact' }]]))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(prompt).not.toHaveBeenCalled()
  })

  test('cancel sends nothing', async () => {
    mockFetch()
    render(<BillingAdminPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'הרצת התאמה עכשיו' }))
    await screen.findByRole('dialog', { name: 'סיבה להרצת התאמה ידנית:' })
    fireEvent.change(screen.getByRole('textbox', { name: 'סיבה' }), { target: { value: 'not today' } })
    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await new Promise((r) => setTimeout(r, 0))
    expect(posts()).toEqual([])
  })
})

test('amounts are formatted by currency, separately, and explicitly not profit or costs', async () => {
  mockFetch(200, { overview: { ...OVERVIEW, money_by_currency: [
    { currency: 'ILS', gross: 12345, refunded: 50 },
    { currency: 'JPY', gross: 12345, refunded: 10 },
    { currency: 'KWD', gross: 12345, refunded: 1 },
  ] } })
  render(<BillingAdminPage />)
  const amounts = await screen.findByRole('list', { name: 'סכומים לפי מטבע' })
  const rows = within(amounts).getAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('123.45')
  expect(rows[0]).toHaveTextContent('0.50')
  expect(rows[1]).toHaveTextContent('12,345')
  expect(rows[1]).not.toHaveTextContent('123.45')
  expect(rows[2]).toHaveTextContent('12.345')
  expect(screen.getByText(/אין כאן חישוב רווח או עלויות AI/)).toBeInTheDocument()
  expect(screen.getByText('קרדיטים שבוטלו').nextSibling).toHaveTextContent('50')
})

test('search and account grouping are limited to loaded purchases, and details remain reachable', async () => {
  mockFetch(200, { payments: [
    PAYMENT, { ...PAYMENT, id: 8, paddle_transaction_id: 'txn_2' }, { ...PAYMENT, id: 9, user_id: 'account-two', paddle_transaction_id: 'txn_3' },
  ] })
  render(<BillingAdminPage />)
  const search = await screen.findByRole('searchbox', { name: 'חיפוש ברכישות' })
  fireEvent.change(search, { target: { value: 'ACCOUNT-ONE' } })
  expect(screen.getByText('2 מתוך 3 רכישות שנטענו')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'פרטי רכישה #9' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'לפי חשבון' }))
  const account = screen.getByText('account-one', { selector: 'summary bdi' }).closest('summary')!
  expect(account).toHaveTextContent('2 רכישות ברשימה')
  fireEvent.click(account)
  fireEvent.click(screen.getByRole('button', { name: 'פרטי רכישה #7' }))
  expect(await screen.findByTestId('payment-detail')).toBeInTheDocument()
  expect(screen.getByText(/אינה רשימה של כלל המשתמשים/)).toBeInTheDocument()
  fireEvent.change(search, { target: { value: 'not-found' } })
  expect(screen.getByText('לא נמצאו רכישות התואמות לחיפוש.')).toBeInTheDocument()
})

test('empty accounts and purchases are explicit, not a blank table', async () => {
  mockFetch(200, { payments: [], overview: { ...OVERVIEW, money_by_currency: [] } })
  render(<BillingAdminPage />)
  expect(await screen.findByText('אין רכישות להצגה.')).toBeInTheDocument()
  expect(screen.getByText('אין סכומי רכישות להצגה.')).toBeInTheDocument()
})

test('server refusal after refresh clears the previously loaded dashboard', async () => {
  mockFetch()
  render(<BillingAdminPage />)
  await screen.findByRole('heading', { name: 'ניהול Syllo' })
  mockFetch(403)
  fireEvent.click(screen.getByRole('button', { name: 'רענון נתונים' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('אין הרשאה.')
  expect(screen.queryByRole('heading', { name: 'ניהול Syllo' })).not.toBeInTheDocument()
})

test('a blocked refund remains disabled and the exact policy reason is visible', async () => {
  mockFetch(200, { detail: { refund_suggestion: { blocked: 'REFUND_POLICY_NOT_APPROVED', amount: 400, currency: 'ILS', unused: 4, granted: 10 } } })
  render(<BillingAdminPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'פרטי רכישה #7' }))
  const pane = await screen.findByTestId('refund-suggestion')
  expect(pane).toHaveTextContent('מדיניות ההחזרים טרם אושרה')
  expect(within(pane).getByRole('button', { name: 'החזר חלקי' })).toBeDisabled()
})

test('a slow prior status filter cannot overwrite a newer selection', async () => {
  mockFetch()
  render(<BillingAdminPage />)
  const select = await screen.findByRole('combobox', { name: 'סינון רכישות' })
  const regular = global.fetch
  let resolveSlow: (response: Response) => void = () => { throw new Error('slow request not installed') }
  global.fetch = jest.fn(async (url: string) => {
    if (url.includes('payments?status=refunded')) return new Promise<Response>(resolve => { resolveSlow = resolve })
    if (url.includes('payments?status=failed')) return { ok: true, json: async () => ({ payments: [{ ...PAYMENT, id: 10, status: 'failed' }] }) } as Response
    return regular(url)
  }) as never
  fireEvent.change(select, { target: { value: 'refunded' } })
  fireEvent.change(select, { target: { value: 'failed' } })
  expect(await screen.findByRole('button', { name: 'פרטי רכישה #10' })).toBeInTheDocument()
  await act(async () => resolveSlow({ ok: true, json: async () => ({ payments: [PAYMENT] }) } as Response))
  expect(screen.getByRole('button', { name: 'פרטי רכישה #10' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'פרטי רכישה #7' })).not.toBeInTheDocument()
})

test('directory searches and walks all accounts server-side, including new users with no purchases, and does not invent profit', async () => {
  mockFetch()
  const originalFetch = global.fetch
  const first = {
    id: 'user-one', email: 'new@test.invalid', role: 'user', billing_exempt: false, payment_risk_state: 'normal',
    balance: '0', reserved: '0', purchased_available: '0', delivered_operations: 0, recorded_delivered_cost_usd: null,
    operations_with_recorded_cost: 0, delivered_without_recorded_cost: 0, released_operations: 0, payments_by_environment_currency: []
  }
  const second = {
    ...first, id: 'user-two', email: 'payer@test.invalid', balance: '50', purchased_available: '45',
    delivered_operations: 3, recorded_delivered_cost_usd: '0.123456', operations_with_recorded_cost: 2, delivered_without_recorded_cost: 1, released_operations: 1,
    payments_by_environment_currency: [
      { environment: 'production', currency: 'ILS', gross: '1000', refunded: '0', purchases: 1, unknown_amounts: 0 },
      { environment: 'sandbox', currency: 'USD', gross: '500', refunded: '0', purchases: 1, unknown_amounts: 0 },
    ]
  }
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (!url.includes('/customers?')) return originalFetch(url, init)
    const q = new URLSearchParams(url.split('?')[1])
    const body = q.get('search') === 'payer@test.invalid' || q.get('after') === 'user-one'
      ? { customers: [second], next_cursor: null }
      : { customers: [first], next_cursor: 'user-one' }
    return { ok: true, status: 200, json: async () => body } as Response
  }) as never
  render(<BillingAdminPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'פתיחת רשימת החשבונות' }))
  const empty = (await screen.findByText('new@test.invalid')).closest('li')!
  expect(empty).toHaveTextContent('אין רכישות שהושלמו')
  expect(empty).toHaveTextContent('לא ידועה')
  expect(screen.getByRole('button', { name: 'עמוד קודם' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'עמוד הבא' }))
  const paid = (await screen.findByText('payer@test.invalid')).closest('li')!
  expect(paid).toHaveTextContent('$0.123456')
  expect(paid).toHaveTextContent('תשלום חי')
  expect(paid).toHaveTextContent('סביבת בדיקה')
  expect(paid).toHaveTextContent('ללא עלות רשומה: 1')
  expect(screen.getByRole('button', { name: 'עמוד הבא' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'עמוד קודם' }))
  await screen.findByText('new@test.invalid')
  fireEvent.change(screen.getByRole('searchbox', { name: 'חיפוש בכל החשבונות' }), { target: { value: 'payer@test.invalid' } })
  fireEvent.click(screen.getByRole('button', { name: 'חיפוש חשבונות' }))
  await waitFor(() => expect(screen.getAllByText('payer@test.invalid')).toHaveLength(2))
  expect(screen.queryByText('new@test.invalid')).toBeNull()
  expect(screen.getByRole('button', { name: 'עמוד קודם' })).toBeDisabled()
  expect((global.fetch as jest.Mock).mock.calls.map((c) => c[0])).toContain('/api/billing/admin/customers?search=payer%40test.invalid&after=')
})

test('directory 403 clears the entire previously authorized admin console', async () => {
  mockFetch()
  const originalFetch = global.fetch
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => url.includes('/customers?')
    ? { ok: false, status: 403, json: async () => ({ code: 'FORBIDDEN' }) } as Response
    : originalFetch(url, init)) as never
  render(<BillingAdminPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'פתיחת רשימת החשבונות' }))
  expect(await screen.findByText('אין הרשאה.')).toBeInTheDocument()
  expect(screen.queryByTestId('health')).toBeNull()
  expect(screen.queryByRole('button', { name: 'פרטי רכישה #7' })).toBeNull()
})
