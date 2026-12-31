import { render, screen } from '@testing-library/react'
import ProgramsPage from './page'

jest.mock('../../features/shell/components/ProductShell', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

describe('/programs', () => {
  it('links only available programs to the planner', async () => {
    render(await ProgramsPage({ searchParams: Promise.resolve({}) }))

    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(links).toEqual([
      // No "שינוי" university link while a single university is supported.
      '/planner', // mechanical 2027 (default program, no query)
      '/planner?program=electrical_engineering_2027',
      '/planner?program=computer_science_2027', // live since 2026-12-28
    ])
    // No dead-end links to programs whose board does not ship.
    expect(links.some((href) => href?.includes('2025'))).toBe(false)
  })

  it('lists available programs before unavailable ones', async () => {
    render(await ProgramsPage({ searchParams: Promise.resolve({}) }))

    // The unavailable biomedical card stays visible, but must not sit
    // between the live degrees (single-column mobile pushes EE/CS down).
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
    expect(headings).toEqual([
      'הנדסה מכנית',
      'תוכנית חד-חוגית בהנדסת חשמל',
      'תוכנית חד-חוגית במדעי המחשב',
      'הנדסה מכנית',
    ])
    // The last card is the unavailable biomedical family.
    expect(screen.getByText('מגמה בהנדסה ביו-רפואית')).toBeInTheDocument()
  })

  it('does not badge a "current program" for a visitor without one', async () => {
    render(await ProgramsPage({ searchParams: Promise.resolve({}) }))
    expect(screen.queryByText('תוכנית נוכחית')).not.toBeInTheDocument()
  })

  it('badges the current program only when one is actually selected', async () => {
    render(
      await ProgramsPage({
        searchParams: Promise.resolve({ program: 'electrical_engineering_2027' }),
      }),
    )
    expect(screen.getAllByText('תוכנית נוכחית')).toHaveLength(1)
  })

  it('does not badge the default program for an unknown program id', async () => {
    render(
      await ProgramsPage({
        searchParams: Promise.resolve({ program: 'no_such_program' }),
      }),
    )
    expect(screen.queryByText('תוכנית נוכחית')).not.toBeInTheDocument()
  })

  it('shows live programs without data as unavailable instead of hiding them', async () => {
    render(await ProgramsPage({ searchParams: Promise.resolve({}) }))

    // Biomedical family card stays visible, marked unavailable, not a link.
    expect(screen.getByText('מגמה בהנדסה ביו-רפואית')).toBeInTheDocument()
    expect(
      screen.getByText(/התוכנית עדיין לא זמינה לתכנון/),
    ).toBeInTheDocument()
    // Mechanical 2025 archive version is named, marked unavailable, unlinked.
    expect(screen.getByText('גרסה קודמת · 2025 — לא זמינה כרגע')).toBeInTheDocument()
    expect(screen.getAllByText(/לא זמינה כרגע/).length).toBeGreaterThanOrEqual(2)
  })

  it('shows the live electrical program without a draft badge or disclaimer', async () => {
    render(await ProgramsPage({ searchParams: Promise.resolve({}) }))

    expect(screen.queryByText('בפיתוח · בקרוב')).not.toBeInTheDocument()
    expect(screen.getAllByText('תוכנית חד-חוגית בהנדסת חשמל')).toHaveLength(1)
    expect(screen.queryByText(/חלק מכללי התואר עדיין אינם נבדקים/)).not.toBeInTheDocument()
  })

  it('does not create a separate explorer as a substitute for a degree planner', async () => {
    const previous = process.env.ENABLE_EE_EXPLORER
    process.env.ENABLE_EE_EXPLORER = '1'
    try {
      render(await ProgramsPage({ searchParams: Promise.resolve({}) }))
      const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
      expect(links.some((href) => href?.includes('explorer'))).toBe(false)
      // Electrical opens the real planner as a live program.
      expect(links).toContain('/planner?program=electrical_engineering_2027')
    } finally {
      if (previous === undefined) delete process.env.ENABLE_EE_EXPLORER
      else process.env.ENABLE_EE_EXPLORER = previous
    }
  })
})

it('never shows another institution under an invalid university selection', async () => {
  render(await ProgramsPage({ searchParams: Promise.resolve({ university: 'unknown-college' }) }))
  expect(screen.getByText('מוסד הלימודים שנבחר אינו זמין.')).toBeInTheDocument()
  expect(screen.queryByText('הנדסה מכנית')).not.toBeInTheDocument()
  expect(screen.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(['/universities'])
})
