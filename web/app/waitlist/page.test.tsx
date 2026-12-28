import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import WaitlistClient from './WaitlistClient'

let mockLocale: 'he' | 'en' = 'he'

jest.mock('../../features/shell/components/ProductShell', () => ({
  __esModule: true,
  default: ({ title, subtitle, children }: { title?: string; subtitle?: string; children: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      <p>{subtitle}</p>
      {children}
    </div>
  ),
}))

jest.mock('../../features/locale/LocaleProvider', () => ({
  useLocale: () => ({
    locale: mockLocale,
    dir: mockLocale === 'en' ? 'ltr' : 'rtl',
    setLocale: () => {},
    t: (he: string, en: string) => (mockLocale === 'en' ? en : he),
  }),
}))

function fillForm() {
  fireEvent.change(screen.getByLabelText(mockLocale === 'en' ? 'University / institution' : 'אוניברסיטה / מוסד לימודים'), { target: { value: 'הטכניון' } })
  fireEvent.change(screen.getByLabelText(mockLocale === 'en' ? 'Degree / program' : 'תואר / תוכנית לימודים'), { target: { value: 'הנדסת חשמל' } })
  fireEvent.change(screen.getByLabelText(mockLocale === 'en' ? 'Email for the update' : 'אימייל לעדכון'), { target: { value: 'student@example.com' } })
}

beforeEach(() => {
  mockLocale = 'he'
  jest.restoreAllMocks()
})

describe('/waitlist', () => {
  it('renders the Hebrew form with an unticked consent box', () => {
    render(<WaitlistClient />)
    expect(screen.getByRole('heading', { name: 'הרשמה מוקדמת' })).toBeInTheDocument()
    expect(screen.getByLabelText('אוניברסיטה / מוסד לימודים')).toBeInTheDocument()
    expect(screen.getByLabelText('תואר / תוכנית לימודים')).toBeInTheDocument()
    expect(screen.getByLabelText('אימייל לעדכון')).toBeInTheDocument()
    const consent = screen.getByRole('checkbox')
    expect(consent).not.toBeChecked()
    expect(screen.getByText(/בלי ספאם/)).toBeInTheDocument()
  })

  it('renders in English when the site locale is English', () => {
    mockLocale = 'en'
    render(<WaitlistClient />)
    expect(screen.getByRole('heading', { name: 'Join the waitlist' })).toBeInTheDocument()
    expect(screen.getByLabelText('University / institution')).toBeInTheDocument()
    expect(screen.getByText(/No spam/)).toBeInTheDocument()
  })

  it('blocks submission without consent and does not call the API', async () => {
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    render(<WaitlistClient />)
    fillForm()
    fireEvent.click(screen.getByRole('button', { name: 'הרשמה מוקדמת' }))
    expect(await screen.findByText(/צריך לאשר את ההסכמה/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows success only after the API confirms storage', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, already_registered: false }),
    })) as unknown as typeof fetch
    render(<WaitlistClient />)
    fillForm()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'הרשמה מוקדמת' }))
    expect(await screen.findByText(/נרשמתם בהצלחה/)).toBeInTheDocument()
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/waitlist',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('is honest when storage is not open yet: no fake success, email fallback offered', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ ok: false, error: 'waitlist_unavailable' }),
    })) as unknown as typeof fetch
    render(<WaitlistClient />)
    fillForm()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'הרשמה מוקדמת' }))
    expect(await screen.findByText(/ההרשמה לא נשמרה/)).toBeInTheDocument()
    expect(screen.queryByText(/נרשמתם בהצלחה/)).not.toBeInTheDocument()
    const mailto = screen.getByRole('link', { name: 'שליחה במייל במקום' })
    expect(mailto.getAttribute('href')).toMatch(/^mailto:/)
    expect(decodeURIComponent(mailto.getAttribute('href') ?? '')).toContain('הנדסת חשמל')
    await waitFor(() => expect(screen.getByRole('button', { name: 'הרשמה מוקדמת' })).toBeEnabled())
  })
})
