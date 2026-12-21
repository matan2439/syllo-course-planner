import { render, screen } from '@testing-library/react'

const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND') })
jest.mock('next/navigation', () => ({ notFound: () => notFound() }))

jest.mock('../../features/shell/components/ProductShell', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="product-shell">{children}</div>
  ),
}))

jest.mock('../../features/planner/components/UnifiedPlannerWorkspace', () => ({
  __esModule: true,
  default: ({ programId, repo, windowBoards }: { programId: string; repo?: unknown; windowBoards: unknown }) => (
    <div data-testid="unified-workspace">{programId}:{repo ? 'repo-shipped' : 'no-repo'}:{JSON.stringify(windowBoards)}</div>
  ),
}))

type FixtureBoard = {
  metadata: {
    start_year: number
    program_repository_courses: Array<{
      course_id: string
      name_he: string
      weekly_hours: number
      is_mandatory: boolean
    }>
  }
  semesters: Array<{ semester_id: string }>
}

const readBoardForProgramId = jest.fn<Promise<FixtureBoard | null>, [string]>(async (_programId: string) => ({
  metadata: {
    start_year: 3,
    program_repository_courses: [
      { course_id: 'MECH-1', name_he: 'קורס מכונות', weekly_hours: 4, is_mandatory: false },
    ],
  },
  semesters: [{ semester_id: 'year_3_semester_a' }],
}))

jest.mock('../../lib/board-data', () => ({
  readBoardForProgramId: (programId: string) => readBoardForProgramId(programId),
  programSubtitle: () => 'הנדסת מכונות',
}))

import PlannerPage from './page'

describe('canonical public planner route', () => {
  beforeEach(() => {
    readBoardForProgramId.mockClear()
    notFound.mockClear()
  })

  test('renders the unified React workspace and keeps the legacy iframe out of the public surface', async () => {
    const { container } = render(await PlannerPage({
      searchParams: Promise.resolve({ program: 'mechanical_engineering_2027' }),
    }))

    expect(readBoardForProgramId).toHaveBeenCalledWith('mechanical_engineering_2027')
    // The catalogs load lazily from /api/repository/<boardId>: the page ships
    // only each window's board id and columns, never the courses themselves.
    const workspace = screen.getByTestId('unified-workspace')
    expect(workspace).toHaveTextContent('no-repo')
    expect(workspace).not.toHaveTextContent('MECH-1')
    expect(workspace).toHaveTextContent('mechanical_engineering_years_1_2_2027')
    expect(workspace).toHaveTextContent('year_3_semester_a')
    expect(container.querySelector('iframe')).not.toBeInTheDocument()
  })

  test('fails closed before rendering when a registered archive has no authoritative snapshot', async () => {
    readBoardForProgramId.mockResolvedValueOnce(null)

    await expect(PlannerPage({
      searchParams: Promise.resolve({ program: 'mechanical_engineering_2025' }),
    })).rejects.toThrow('NEXT_NOT_FOUND')

    expect(notFound).toHaveBeenCalledTimes(1)
  })

  test('does not render mechanical data for an explicitly requested unregistered program', async () => {
    await expect(PlannerPage({
      searchParams: Promise.resolve({ program: 'no_such_program' }),
    })).rejects.toThrow('NEXT_NOT_FOUND')

    expect(notFound).toHaveBeenCalledTimes(1)
    expect(readBoardForProgramId).not.toHaveBeenCalled()
  })
})
