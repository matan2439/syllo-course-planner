import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { RepositoryVM } from '../../../lib/repository'
import UnifiedPlannerWorkspace from './UnifiedPlannerWorkspace'
import { OPEN_PROFILE_EVENT } from '../../auth/AccountButton'
import * as authModule from '../../auth/AuthProvider'
import { tourOwnerKey } from '../../tour/SiteTour'

// Persistence has its own integration suite; these tests exercise workspace/rail wiring.
jest.mock('./StudentWorkspaceTools', () => ({ __esModule: true, default: () => null }))

const FOUR_YEAR_COLUMNS = ['year_3_semester_a', 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b']
let mockBoardColumns = FOUR_YEAR_COLUMNS
beforeEach(() => { mockBoardColumns = FOUR_YEAR_COLUMNS })

jest.mock('./NativePlannerJourney', () => ({
  __esModule: true,
  default: ({ programId, manualAddIntent, onManualAddCancelled, onManualAddAttention, onSemestersChange, agentPortalTarget, currentDegreeYear, onCurrentDegreeYearChange }: any) => {
    useEffect(() => {
      // The board reports every column, as the real journey does.
      onSemestersChange?.(mockBoardColumns.map((semesterId, i) => ({ semesterId, courseIds: i ? [] : ['0542-2400'] })))
    }, [onSemestersChange])
    const agent = <aside className="planner-agent-region" aria-label="עוזר אקדמי">עוזר פעיל</aside>
    return (
      <div data-testid="agent-journey" data-program={programId}
        data-manual-course={manualAddIntent?.courseId ?? ''} data-manual-semesters={(manualAddIntent?.semesterIds ?? []).join(',')}>
        <div className="planner-board-region">לוח פעיל</div>
        <select aria-label="השנה שלי בתואר" value={currentDegreeYear ?? ''} onChange={(e) => onCurrentDegreeYearChange(Number(e.target.value))}>
          <option value="" disabled>—</option>
          {[1, 2, 3, 4].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        {manualAddIntent && (
          <button type="button" aria-label="ביטול הוספת קורס" onClick={onManualAddCancelled}>ביטול</button>
        )}
        <button type="button" aria-label="התראת הוספה מהלוח" onClick={() => onManualAddAttention?.()}>התראה</button>
        {agentPortalTarget ? createPortal(agent, agentPortalTarget) : null}
      </div>
    )
  },
}))

jest.mock('../../courses/components/UnifiedCourseRepository', () => ({
  __esModule: true,
  default: ({ repo, activeCourseIds, onSwitchToCompanion, onRequestAdd, onDragStateChange }: any) => <div data-testid="course-repository" data-total={repo?.totalCourses} data-active-ids={[...(activeCourseIds ?? [])].join(',')}>מאגר פעיל
    {onSwitchToCompanion && <button type="button" onClick={onSwitchToCompanion}>מעבר לחלון השני</button>}
    <button type="button" draggable onDragStart={() => onDragStateChange?.({ kind: 'repository', courseId: 'C1', allowedSemesterIds: ['year_3_semester_a'] })} onDragEnd={() => onDragStateChange?.(null)}>גרירה לדוגמה</button>
    <button type="button" onClick={() => onRequestAdd('C1')}>בקש הוספה</button>
    <button type="button" onClick={() => onRequestAdd('C1', 'year_3_semester_a')}>בקש הוספה לסמסטר</button>
  </div>,
}))

jest.mock('../../schedule/components/WeeklyScheduleDrawer', () => ({
  __esModule: true,
  default: ({ semesterDestinations }: any) => (
    <div>
      <div role="tablist" aria-label="בחירת סמסטר">
        {semesterDestinations.map((d: any) => <button key={d.id} type="button" role="tab" data-semester-id={d.id}>{d.label}</button>)}
      </div>
    </div>
  ),
}))

const repo: RepositoryVM = { categories: [], totalCourses: 0 }
const repoWithCourse: RepositoryVM = { totalCourses: 1, categories: [{
  id: 'choice', title: 'בחירה', courses: [{
    id: 'C1', name: 'קורס', weeklyHours: 3, offered: ['A'], difficulty: null, syllabusUrl: null,
  }],
}] }

const renderWorkspace = (props: Partial<Parameters<typeof UnifiedPlannerWorkspace>[0]> = {}) =>
  render(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} {...props} />)

/** The catalog mounts on first open, as it does for a student. */
const openCourses = () => fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))

beforeEach(() => localStorage.clear())

describe('UnifiedPlannerWorkspace', () => {
  test('catalog and AI have separate toolbar buttons, no duplicate rail tabs, focus returns on Escape', () => {
    renderWorkspace()
    expect(screen.queryByRole('tab', { name: 'עוזר AI' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'קורסים' })).toBeNull()
    expect(screen.getByRole('button', { name: 'פתח עוזר AI' })).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'פתח מאגר הקורסים' })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  test('the visible AI button opens the assistant rail in one click from the board', () => {
    const { container } = renderWorkspace()
    const workbench = container.querySelector('.planner-workbench')
    const ai = screen.getByRole('button', { name: 'פתח עוזר AI' })
    expect(ai).toHaveTextContent('עוזר AI')
    fireEvent.click(ai)
    expect(workbench).toHaveAttribute('data-rail-tab', 'agent')
    expect(container.querySelector('.planner-rail-title')).toHaveTextContent('עוזר AI')
    expect(screen.getByRole('button', { name: 'סגור עוזר AI' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'פתח מאגר הקורסים' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'סגור עוזר AI' }))
    expect(workbench).toHaveAttribute('data-rail-open', 'false')
  })

  test('toolbar buttons switch panels directly; the rail header only titles the open panel', () => {
    const { container } = renderWorkspace()
    const title = () => container.querySelector('.planner-rail-title')?.textContent
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(title()).toBe('מאגר הקורסים')
    fireEvent.click(screen.getByRole('button', { name: 'פתח עוזר AI' }))
    expect(title()).toBe('עוזר AI')
    expect(document.getElementById('workspace-panel-agent')).not.toHaveAttribute('hidden')
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(title()).toBe('מאגר הקורסים')
    expect(document.getElementById('workspace-panel-courses')).not.toHaveAttribute('hidden')
  })

  test('renders one journey, one repository and one rail in one iframe-free RTL workspace', () => {
    const { container } = renderWorkspace()

    expect(screen.getAllByRole('heading', { name: 'מרחב התכנון' })).toHaveLength(1)
    expect(screen.getAllByTestId('agent-journey')).toHaveLength(1)
    // The catalog is not rendered (or shipped) until the courses panel first opens.
    expect(screen.queryByTestId('course-repository')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(screen.getAllByTestId('course-repository')).toHaveLength(1)
    expect(container.querySelectorAll('.planner-rail')).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'מרחב תכנון מאוחד' })).toHaveAttribute('dir', 'rtl')
    expect(container.querySelector('iframe')).not.toBeInTheDocument()
  })

  test('opens one tool at a time in the same rail without hiding the board', () => {
    const { container } = renderWorkspace()
    const workbench = container.querySelector('.planner-workbench')
    const toggle = screen.getByRole('button', { name: 'פתח מאגר הקורסים' })
    expect(workbench).toHaveAttribute('data-rail-open', 'false')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(workbench).toHaveAttribute('data-rail-tab', 'courses')
    expect(container.querySelector('.planner-rail-title')).toHaveTextContent('מאגר הקורסים')

    fireEvent.click(screen.getByRole('button', { name: 'פתח עוזר AI' }))
    // Separate buttons: the catalog button no longer claims the open panel.
    expect(screen.getByRole('button', { name: 'פתח מאגר הקורסים' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'סגור עוזר AI' })).toHaveAttribute('aria-expanded', 'true')
    expect(workbench).toHaveAttribute('data-rail-tab', 'agent')
    expect(screen.getByRole('complementary', { name: 'עוזר אקדמי' })).toBeInTheDocument()
    expect(screen.getAllByTestId('agent-journey')).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'לוח סמסטרים פעיל' })).toBeVisible()

    // The catalog button switches back to the catalog; pressing it again closes.
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(workbench).toHaveAttribute('data-rail-tab', 'courses')
    fireEvent.click(screen.getByRole('button', { name: 'סגור מאגר הקורסים' }))
    expect(workbench).toHaveAttribute('data-rail-open', 'false')
  })

  test('no duplicate AI entry: one AI button, one catalog button, no rail tab strip', () => {
    renderWorkspace()
    // Exact names: the phone bottom bar carries its own short labels in the DOM.
    expect(screen.getAllByRole('button', { name: 'פתח עוזר AI' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'פתח מאגר הקורסים' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(screen.queryByRole('tab', { name: 'עוזר AI' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'קורסים' })).toBeNull()
  })

  test('keeps a stable board shell and active drop surface beside the open rail', () => {
    const { container } = renderWorkspace()

    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))

    const boardCanvas = container.querySelector('.planner-board-canvas')
    expect(boardCanvas).toHaveClass('planner-board-canvas-stable')
    expect(boardCanvas).toHaveAttribute('data-board-layout', 'stable')
    expect(boardCanvas).toHaveAttribute('data-board-surface', 'persistent-drop-target')
    expect(boardCanvas).toHaveAttribute('data-drop-surface', 'semester-table')
    expect(boardCanvas).toHaveAttribute('aria-label', 'לוח סמסטרים פעיל')
    expect(boardCanvas).not.toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('.planner-board-region')).toBeVisible()
  })

  test('passes through a floating rail while a drag is heading for the board', () => {
    const { container } = renderWorkspace()
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))

    const workbench = container.querySelector('.planner-workbench')
    expect(workbench).toHaveAttribute('data-drag-active', 'false')

    fireEvent.dragStart(screen.getByRole('button', { name: 'גרירה לדוגמה' }))

    expect(workbench).toHaveAttribute('data-drag-active', 'true')
    expect(container.querySelector('.planner-rail')).toHaveAttribute('data-drag-pass-through', 'true')

    fireEvent.dragEnd(screen.getByRole('button', { name: 'גרירה לדוגמה' }))
    expect(workbench).toHaveAttribute('data-drag-active', 'false')
  })

  test('closes from inside the rail and moves focus into it when it opens', () => {
    renderWorkspace()

    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(screen.getByRole('button', { name: 'סגור את מאגר הקורסים' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'סגור את מאגר הקורסים' }))
    const toggle = screen.getByRole('button', { name: 'פתח מאגר הקורסים' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  test('closes with Escape without unmounting the board', () => {
    const { container } = renderWorkspace()

    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.getByRole('button', { name: 'פתח מאגר הקורסים' })).toHaveAttribute('aria-expanded', 'false')
    expect(container.querySelector('.planner-board-region')).toBeVisible()
  })

  test('routes a repository add intent to the single journey with authoritative offered semesters', () => {
    renderWorkspace({ repo: repoWithCourse })
    openCourses()
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה', hidden: true }))
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-course', 'C1')
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-semesters', 'year_3_semester_a,year_4_semester_a')
  })

  test('reveals the board confirmation after choosing a course from the phone sheet', () => {
    const previousMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: jest.fn().mockReturnValue({ matches: true }),
    })
    try {
      const { container } = renderWorkspace({ repo: repoWithCourse })
      fireEvent.click(screen.getByRole('button', { name: 'קורסים', hidden: true }))
      expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-open', 'true')
      fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה' }))
      expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-open', 'false')
      expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-course', 'C1')
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: previousMatchMedia })
    }
  })

  test('toolbar actions precede the view tabs in DOM order (drawer side first)', () => {
    const { container } = renderWorkspace()
    const actions = container.querySelector('.planner-toolbar-actions')!
    const tabs = container.querySelector('.planner-main-tabs')!
    expect(actions.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(actions).toHaveTextContent('מאגר הקורסים')
    expect(actions).toHaveTextContent('עוזר AI')
  })

  test('phone: adding to a chosen semester stays in the catalog with an inline confirmation', () => {
    const previousMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: jest.fn().mockReturnValue({ matches: true }),
    })
    try {
      const { container } = renderWorkspace({
        repo: repoWithCourse,
        semesterDestinations: [{ id: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' }],
      })
      // Start away from the board to prove the add does not switch main tabs.
      fireEvent.click(screen.getByRole('button', { name: 'מערכת', hidden: true }))
      fireEvent.click(screen.getByRole('button', { name: 'קורסים', hidden: true }))
      fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה לסמסטר' }))
      // Still in the catalog, still on the timetable tab, intent routed.
      expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-tab', 'courses')
      expect(document.getElementById('workspace-panel-weekly')).not.toHaveAttribute('hidden')
      expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-semesters', 'year_3_semester_a')
      const notice = screen.getByRole('status')
      expect(notice).toHaveTextContent('«קורס» נוסף לשנה ג׳ — סמסטר א׳')
      // "צפייה בלוח" is the explicit way out: rail closes, board shows.
      fireEvent.click(screen.getByRole('button', { name: 'צפייה בלוח' }))
      expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-open', 'false')
      expect(document.getElementById('workspace-panel-journey')).not.toHaveAttribute('hidden')
      expect(screen.queryByText(/נוסף לשנה/)).toBeNull()
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: previousMatchMedia })
    }
  })

  test('phone: a board prompt needing attention pulls the student out of the catalog', () => {
    const previousMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: jest.fn().mockReturnValue({ matches: true }),
    })
    try {
      const { container } = renderWorkspace({
        repo: repoWithCourse,
        semesterDestinations: [{ id: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' }],
      })
      fireEvent.click(screen.getByRole('button', { name: 'קורסים', hidden: true }))
      fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה לסמסטר' }))
      expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-tab', 'courses')
      expect(screen.getByText(/נוסף לשנה/)).toBeInTheDocument()
      // Prerequisite warning / manual-edit error appears on the board.
      fireEvent.click(screen.getByRole('button', { name: 'התראת הוספה מהלוח', hidden: true }))
      expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-open', 'false')
      expect(document.getElementById('workspace-panel-journey')).not.toHaveAttribute('hidden')
      expect(screen.queryByText(/נוסף לשנה/)).toBeNull()
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: previousMatchMedia })
    }
  })

  test('desktop: adding to a chosen semester still switches to the board, no catalog notice', () => {
    const { container } = renderWorkspace({ repo: repoWithCourse })
    openCourses()
    fireEvent.click(screen.getByRole('tab', { name: 'מערכת שעות' }))
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה לסמסטר', hidden: true }))
    expect(screen.getByRole('tab', { name: 'לוח סמסטרים' })).toHaveAttribute('aria-selected', 'true')
    expect(container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-tab', 'courses')
    expect(screen.queryByText(/נוסף ל/)).toBeNull()
  })

  test('clears a pending repository add intent when the student cancels it', () => {
    renderWorkspace({ repo: repoWithCourse })
    openCourses()
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה', hidden: true }))
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-course', 'C1')

    fireEvent.click(screen.getByRole('button', { name: 'ביטול הוספת קורס' }))
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-course', '')
  })

  test('routes add intent against the actual board semester destinations', () => {
    mockBoardColumns = ['year_1_semester_a', 'year_3_semester_a']
    renderWorkspace({
      repo: repoWithCourse,
      semesterDestinations: [
        { id: 'year_1_semester_a', label: 'שנה א׳ — סמסטר א׳' },
        { id: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' },
      ],
    })
    openCourses()
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה', hidden: true }))

    expect(screen.getByTestId('agent-journey')).toHaveAttribute(
      'data-manual-semesters', 'year_1_semester_a,year_3_semester_a',
    )
  })
})

describe('UnifiedPlannerWorkspace — semester window', () => {
  const scheduleTabs = () =>
    Array.from(document.querySelectorAll('#workspace-panel-weekly [role="tab"]')).map((tab) => [
      tab.getAttribute('data-semester-id'), tab.textContent,
    ])

  test('a new visitor (no known year) defaults to Years 1–2, not Years 3+', () => {
    renderWorkspace({ semesterDestinations: [{ id: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' }] })
    expect(scheduleTabs()).toEqual([
      ['year_1_semester_a', 'שנה א׳ — סמסטר א׳'],
      ['year_1_semester_b', 'שנה א׳ — סמסטר ב׳'],
      ['year_2_semester_a', 'שנה ב׳ — סמסטר א׳'],
      ['year_2_semester_b', 'שנה ב׳ — סמסטר ב׳'],
    ])
  })

  const EARLY = ['year_1_semester_a', 'year_1_semester_b', 'year_2_semester_a', 'year_2_semester_b']
  const LATE = ['year_3_semester_a', 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b']
  const tabIds = () => scheduleTabs().map(([id]) => id)

  test.each([[1, EARLY], [2, EARLY], [3, LATE], [4, LATE]])(
    'a student in Year %i sees the matching two-year window', (year, expected) => {
      localStorage.setItem('syllo_current_degree_year', String(year))
      renderWorkspace()
      expect(tabIds()).toEqual(expected)
    })

  test('an unreadable stored year falls back to the new-visitor window (Years 1–2)', () => {
    localStorage.setItem('syllo_current_degree_year', '7')
    renderWorkspace()
    expect(tabIds()).toEqual(EARLY)
  })

  test('the window picks the board: Years 1–2 plan on the program’s window board, Years 3–4 on its own', () => {
    const early = {
      boardId: 'mechanical_engineering_years_1_2_2027', repo,
      semesterDestinations: [{ id: 'year_1_semester_a', label: 'שנה א׳ — סמסטר א׳' }],
    }
    renderWorkspace({ windowBoards: { early } })
    const journey = () => screen.getByTestId('agent-journey')
    // New visitor: Years 1–2 window board first.
    expect(journey()).toHaveAttribute('data-program', 'mechanical_engineering_years_1_2_2027')
    fireEvent.change(screen.getByRole('combobox', { name: 'השנה שלי בתואר' }), { target: { value: '2' } })
    expect(journey()).toHaveAttribute('data-program', 'mechanical_engineering_years_1_2_2027')
    fireEvent.change(screen.getByRole('combobox', { name: 'השנה שלי בתואר' }), { target: { value: '3' } })
    expect(journey()).toHaveAttribute('data-program', 'mechanical_engineering_2027')
  })

  test('changing the year in the profile switches early ↔ late and is remembered', () => {
    renderWorkspace()
    const year = screen.getByRole('combobox', { name: 'השנה שלי בתואר' })
    fireEvent.change(year, { target: { value: '1' } })
    expect(tabIds()).toEqual(EARLY)
    expect(localStorage.getItem('syllo_current_degree_year')).toBe('1')
    fireEvent.change(year, { target: { value: '2' } })
    expect(tabIds()).toEqual(EARLY)
    fireEvent.change(year, { target: { value: '4' } })
    expect(tabIds()).toEqual(LATE)
    expect(localStorage.getItem('syllo_current_degree_year')).toBe('4')
  })
})

describe('UnifiedPlannerWorkspace — weekly schedule tab', () => {
  test('the board is the default view and the schedule is one tab away', () => {
    renderWorkspace()
    expect(screen.getByRole('tab', { name: 'לוח סמסטרים' })).toHaveAttribute('aria-selected', 'true')
    expect(document.getElementById('workspace-panel-journey')).not.toHaveAttribute('hidden')
    expect(document.getElementById('workspace-panel-weekly')).toHaveAttribute('hidden')

    fireEvent.click(screen.getByRole('tab', { name: 'מערכת שעות' }))
    expect(screen.getByRole('tablist', { name: 'בחירת סמסטר' })).toBeVisible()
    expect(document.getElementById('workspace-panel-journey')).toHaveAttribute('hidden')
  })

  test('both views stay mounted so the journey state survives a tab switch', () => {
    renderWorkspace()
    fireEvent.click(screen.getByRole('tab', { name: 'מערכת שעות' }))
    expect(screen.getAllByTestId('agent-journey')).toHaveLength(1)
    fireEvent.click(screen.getByRole('tab', { name: 'לוח סמסטרים' }))
    expect(screen.getAllByTestId('agent-journey')).toHaveLength(1)
    // hidden, not unmounted: the timetable keeps its state (role queries skip hidden panels)
    expect(document.getElementById('workspace-panel-weekly')?.querySelector('[role="tablist"]')).not.toBeNull()
  })

  test('the tools rail can be open beside either view', () => {
    renderWorkspace()
    fireEvent.click(screen.getByRole('tab', { name: 'מערכת שעות' }))
fireEvent.click(screen.getByRole('button', { name: 'פתח עוזר AI' }))
    expect(screen.getByText('עוזר פעיל')).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: 'בחירת סמסטר' })).toBeVisible()
  })

  test('adding a course from the repository switches back to the board where the prompt lives', () => {
    renderWorkspace({ repo: repoWithCourse })
    openCourses()
    fireEvent.click(screen.getByRole('tab', { name: 'מערכת שעות' }))
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה', hidden: true }))
    expect(screen.getByRole('tab', { name: 'לוח סמסטרים' })).toHaveAttribute('aria-selected', 'true')
    expect(document.getElementById('workspace-panel-journey')).not.toHaveAttribute('hidden')
  })
})

describe('UnifiedPlannerWorkspace — first visit and phones', () => {
  test('remembers the program so the landing page can resume it', () => {
    renderWorkspace()
    expect(localStorage.getItem('syllo_last_program')).toBe('mechanical_engineering_2027')
  })

  test('a first visit shows the setup card; "ספרו לעוזר" opens the assistant and the card stays gone', () => {
    const { unmount } = renderWorkspace()
    const card = screen.getByRole('region', { name: 'הגדרה ראשונית' })
    expect(card).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ספרו לעוזר' }))
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull()
    expect(document.querySelector('.planner-rail-title')).toHaveTextContent('עוזר AI')

    unmount()
    renderWorkspace()
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull()
  })

  test('the setup card explains exemptions up front, before a new student chooses how to start', () => {
    renderWorkspace()
    const card = screen.getByRole('region', { name: 'הגדרה ראשונית' })
    expect(card).toHaveTextContent(/יש פטור\? מסמנים אותו בפרופיל/)
    // And the entry point names exemptions, opening the profile where they are entered.
    fireEvent.click(screen.getByRole('button', { name: 'סמנו קורסים ופטורים' }))
    expect(screen.getByRole('dialog', { name: 'הפרופיל שלי' })).not.toHaveAttribute('hidden')
  })

  test('"מתחיל/ה שנה א׳" needs no assistant: Year 1 + Years 1–2 view, card gone', () => {
    renderWorkspace()
    fireEvent.click(screen.getByRole('button', { name: 'מתחיל/ה שנה א׳ — הצג שלד שנים א׳–ב׳' }))
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull()
    expect(localStorage.getItem('syllo_current_degree_year')).toBe('1')
    expect(localStorage.getItem('syllo_years_view_mechanical_engineering_2027')).toBe('early')
  })

  test('applying the Years 1–2 skeleton shows a visible confirmation that dismisses', () => {
    jest.useFakeTimers()
    try {
      renderWorkspace()
      fireEvent.click(screen.getByRole('button', { name: 'מתחיל/ה שנה א׳ — הצג שלד שנים א׳–ב׳' }))
      const notice = screen.getByRole('status')
      expect(notice).toHaveTextContent('מוצג שלד שנים א׳–ב׳')
      // Auto-dismisses so it never becomes permanent clutter over the board.
      act(() => { jest.advanceTimersByTime(8000) })
      expect(screen.queryByText(/מוצג שלד שנים א׳–ב׳/)).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  test('the skeleton confirmation can be closed by hand', () => {
    renderWorkspace()
    fireEvent.click(screen.getByRole('button', { name: 'מתחיל/ה שנה א׳ — הצג שלד שנים א׳–ב׳' }))
    expect(screen.getByText(/מוצג שלד שנים א׳–ב׳/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'סגירת האישור' }))
    expect(screen.queryByText(/מוצג שלד שנים א׳–ב׳/)).toBeNull()
  })

  test('profile panel opened while scrolled stays inside the viewport (dvh height, internal scroll)', () => {
    // Header avatar above the viewport, as when the page is scrolled down and
    // the panel opens from the setup card / assistant prompt.
    const avatar = document.createElement('div')
    avatar.dataset.tour = 'profile-button'
    avatar.getBoundingClientRect = () => ({ top: -540, bottom: -500, left: 900, right: 940, width: 40, height: 40, x: 900, y: -540, toJSON: () => ({}) }) as DOMRect
    document.body.appendChild(avatar)
    try {
      renderWorkspace()
      fireEvent.click(screen.getByRole('button', { name: 'סמנו קורסים ופטורים' }))
      const panel = screen.getByRole('dialog', { name: 'הפרופיל שלי' })
      expect(panel).not.toHaveAttribute('hidden')
      expect(panel.style.top).toBe('8px')
      expect(panel.style.maxHeight).toContain('100dvh')
      expect(panel.style.maxHeight).toContain('8px')
    } finally {
      avatar.remove()
    }
  })

  test('"סמנו קורסים ופטורים" opens the profile and "לא עכשיו" just dismisses', () => {
    const { unmount } = renderWorkspace()
    fireEvent.click(screen.getByRole('button', { name: 'סמנו קורסים ופטורים' }))
    expect(screen.getByRole('dialog', { name: 'הפרופיל שלי' })).not.toHaveAttribute('hidden')
    unmount()

    localStorage.clear()
    const second = renderWorkspace()
    fireEvent.click(screen.getByRole('button', { name: 'לא עכשיו' }))
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull()
    expect(second.container.querySelector('.planner-workbench')).toHaveAttribute('data-rail-open', 'false')
  })

  test('the phone bottom bar reaches the working views and the header event opens the profile', () => {
    const { container } = renderWorkspace()
    const bar = screen.getByRole('navigation', { name: 'ניווט תכנון' })
    expect(Array.from(bar.querySelectorAll('button')).map(button => button.dataset.view)).toEqual(['schedule','courses','board','agent','bidding'])
    const workbench = container.querySelector('.planner-workbench')!
    const tab = (name: string) => Array.from(bar.querySelectorAll('button')).find((b) => b.textContent === name)!

    fireEvent.click(tab('עוזר'))
    expect(workbench).toHaveAttribute('data-rail-tab', 'agent')
    fireEvent.click(tab('קורסים'))
    expect(workbench).toHaveAttribute('data-rail-tab', 'courses')
    fireEvent.click(tab('בידינג'))
    expect(workbench).toHaveAttribute('data-rail-open', 'false')
    expect(document.getElementById('workspace-panel-bidding')).not.toHaveAttribute('hidden')
    expect(tab('בידינג')).toHaveAttribute('aria-current', 'page')
    // The profile has one entry point: the header button's event opens a popover, never the rail.
    act(() => { window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { cancelable: true })) })
    expect(screen.getByRole('dialog', { name: 'הפרופיל שלי' })).toBeVisible()
    expect(workbench).toHaveAttribute('data-rail-open', 'false')
    // The catalog button opens the catalog (never the profile) and closes the popover.
    fireEvent.click(screen.getByRole('button', { name: 'פתח מאגר הקורסים' }))
    expect(workbench).toHaveAttribute('data-rail-tab', 'courses')
    expect(screen.queryByRole('dialog', { name: 'הפרופיל שלי' })).toBeNull()
    // The header button toggles the popover.
    act(() => { window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { cancelable: true })) })
    act(() => { window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { cancelable: true })) })
    expect(screen.queryByRole('dialog', { name: 'הפרופיל שלי' })).toBeNull()
    fireEvent.click(tab('מערכת'))
    expect(workbench).toHaveAttribute('data-rail-open', 'false')
    expect(document.getElementById('workspace-panel-weekly')).not.toHaveAttribute('hidden')
    expect(tab('מערכת')).toHaveAttribute('aria-current', 'page')
    fireEvent.click(tab('שנים'))
    expect(document.getElementById('workspace-panel-journey')).not.toHaveAttribute('hidden')
    expect(tab('שנים')).toHaveAttribute('aria-current', 'page')
  })
})

describe('UnifiedPlannerWorkspace — lazy course catalog', () => {
  const windowBoards = {
    early: {
      boardId: 'mechanical_engineering_years_1_2_2027',
      semesterDestinations: [{ id: 'year_1_semester_a', label: 'שנה א׳ — סמסטר א׳' }],
    },
    late: {
      boardId: 'mechanical_engineering_2027',
      semesterDestinations: [{ id: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' }],
    },
  }
  const course = (id: string, semester: string) => ({ id, name: id, weeklyHours: 3, offered: ['A'], allowedSemesterIds: [semester], difficulty: null, syllabusUrl: null })
  const common = 'gateway'
  const earlyRepo: RepositoryVM = { totalCourses: 2, categories: [{ id: 'shaar_ruach', title: 'שער הרוח', courses: [course(common, 'year_1_semester_a')] }, { id: 'early', title: 'בחירה מוקדמת', courses: [course('E1', 'year_1_semester_a')] }] }
  const lateRepo: RepositoryVM = { totalCourses: 2, categories: [{ id: 'professional', title: 'התמחות', courses: [course('C1', 'year_3_semester_a')] }, { id: 'shaar_ruach', title: 'שער הרוח', courses: [course(common, 'year_3_semester_a')] }] }
  const catalog = (repo: RepositoryVM) => ({ ok: true, status: 200, json: async () => repo })
  const originalFetch = global.fetch
  afterEach(() => { global.fetch = originalFetch })

  test('loads both windows lazily for whole-degree discovery without making late courses early-placeable', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (!url.startsWith('/api/repository/')) throw new Error('unmocked')
      return catalog(url.includes('years_1_2') ? earlyRepo : lateRepo)
    })
    const catalogCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/repository/'))
    global.fetch = fetchMock as never
    renderWorkspace({ repo: undefined, windowBoards })
    expect(catalogCalls()).toHaveLength(0)
    expect(screen.queryByTestId('course-repository')).toBeNull()

    openCourses()
    expect(screen.getByRole('status')).toHaveTextContent('טוען את מאגר הקורסים')
    expect(await screen.findByText('כל קורסי הבחירה בתואר.', { exact: false })).toBeInTheDocument()
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '3')
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-active-ids', 'gateway,E1')
    expect(catalogCalls()).toEqual([['/api/repository/mechanical_engineering_years_1_2_2027'], ['/api/repository/mechanical_engineering_2027']])
    // Even a direct callback cannot send a late-only course to the early board.
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה לסמסטר' }))
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-course', '')
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-program', 'mechanical_engineering_years_1_2_2027')

    fireEvent.click(screen.getByRole('button', { name: 'מעבר לחלון השני' }))
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '3')
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-active-ids', 'C1,gateway')
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-program', 'mechanical_engineering_2027')
    fireEvent.click(screen.getByRole('button', { name: 'בקש הוספה לסמסטר' }))
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-course', 'C1')
    expect(screen.getByTestId('agent-journey')).toHaveAttribute('data-manual-semesters', 'year_3_semester_a')
    const years = screen.getByRole('combobox', { name: 'שנים מוצגות' })
    fireEvent.change(years, { target: { value: 'all' } })
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '3')
    fireEvent.change(years, { target: { value: 'early' } })
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '3')
    expect(catalogCalls()).toHaveLength(2)
  })

  test('a failed companion catalog is visibly partial and can be retried, without losing the active board', async () => {
    let lateAttempts = 0
    global.fetch = jest.fn(async (url: string) => {
      if (!url.startsWith('/api/repository/')) throw new Error('unmocked')
      if (url.includes('years_1_2')) return catalog(earlyRepo)
      if (++lateAttempts === 1) throw new Error('offline')
      return catalog(lateRepo)
    }) as never
    renderWorkspace({ repo: undefined, windowBoards })
    openCourses()
    expect(await screen.findByRole('alert')).toHaveTextContent('מאגר השנים הנוספות לא נטען')
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '2')
    expect(screen.getByTestId('agent-journey')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'נסו שוב' }))
    expect(await screen.findByText('כל קורסי הבחירה בתואר.', { exact: false })).toBeInTheDocument()
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '3')
    expect(lateAttempts).toBe(2)
  })

  test('a failed active catalog leaves the board usable and offers a retry', async () => {
    let earlyAttempts = 0
    global.fetch = jest.fn(async (url: string) => {
      if (!url.startsWith('/api/repository/')) throw new Error('unmocked')
      if (!url.includes('years_1_2')) return catalog(lateRepo)
      if (++earlyAttempts === 1) throw new Error('offline')
      return catalog(earlyRepo)
    }) as never
    renderWorkspace({ repo: undefined, windowBoards })
    openCourses()
    expect(await screen.findByRole('alert')).toHaveTextContent('לא הצלחנו לטעון את מאגר הקורסים')
    expect(screen.getByTestId('agent-journey')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'נסו שוב' }))
    expect(await screen.findByText('כל קורסי הבחירה בתואר.', { exact: false })).toBeInTheDocument()
    expect(screen.getByTestId('course-repository')).toHaveAttribute('data-total', '3')
    expect(earlyAttempts).toBe(2)
  })

  test('does not load an unrelated companion board', async () => {
    const fetchMock = jest.fn(async (url: string) => { if (!url.startsWith('/api/repository/')) throw new Error('unmocked'); return catalog(earlyRepo) })
    global.fetch = fetchMock as never
    renderWorkspace({ repo: undefined, windowBoards: { ...windowBoards, late: { ...windowBoards.late, boardId: 'electrical_engineering_2027' } } })
    openCourses()
    expect(await screen.findByTestId('course-repository')).toHaveAttribute('data-total', '2')
    expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/repository/'))).toEqual([['/api/repository/mechanical_engineering_years_1_2_2027']])
  })
})

test('first authenticated planner visit starts the tour once, not while auth is pending or for guests', () => {
  const auth: authModule.AuthState = {
    enabled: true, loading: true, user: null, profile: null, creditBalance: null, hasPurchased: null,
    refreshCreditBalance: jest.fn(), signIn: async () => null, signUp: async () => ({ error: null, needsConfirmation: false }),
    requestPasswordReset: async () => null, signInWithGoogle: async () => null, signOut: async () => {},
    deleteAccount: async () => null, updateProfile: async () => {},
  }
  const spy = jest.spyOn(authModule, 'useAuth').mockImplementation(() => auth)
  try {
    const { rerender } = renderWorkspace()
    expect(screen.queryByRole('dialog', { name: 'ברוכים הבאים ל־Syllo' })).toBeNull()
    auth.loading = false
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.queryByRole('dialog', { name: 'ברוכים הבאים ל־Syllo' })).toBeNull()
    auth.user = { id: 'owner-a', email: null }
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.getByRole('dialog', { name: 'ברוכים הבאים ל־Syllo' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'דלג' }))
    expect(localStorage.getItem(tourOwnerKey('owner-a'))).toBe('1')
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.queryByRole('dialog', { name: 'ברוכים הבאים ל־Syllo' })).toBeNull()
    auth.user = { id: 'owner-b', email: null }
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.getByRole('dialog', { name: 'ברוכים הבאים ל־Syllo' })).toBeInTheDocument()
  } finally {
    spy.mockRestore()
  }
})

test('setup card completion is per account: a new account on a shared device gets clean onboarding', () => {
  // Legacy flags from a previous user/guest on this device, tour already seen.
  localStorage.setItem('syllo_setup_done', '1')
  localStorage.setItem('syllo_setup_done_mechanical_engineering_2027', '1')
  localStorage.setItem(tourOwnerKey('owner-a'), '1')
  localStorage.setItem(tourOwnerKey('owner-b'), '1')
  const auth: authModule.AuthState = {
    enabled: true, loading: true, user: null, profile: null, creditBalance: null, hasPurchased: null,
    refreshCreditBalance: jest.fn(), signIn: async () => null, signUp: async () => ({ error: null, needsConfirmation: false }),
    requestPasswordReset: async () => null, signInWithGoogle: async () => null, signOut: async () => {},
    deleteAccount: async () => null, updateProfile: async () => {},
  }
  const spy = jest.spyOn(authModule, 'useAuth').mockImplementation(() => auth)
  try {
    const { rerender } = renderWorkspace()
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull() // auth pending: no flash
    auth.loading = false
    auth.user = { id: 'owner-a', email: null }
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.getByRole('region', { name: 'הגדרה ראשונית' })).toBeInTheDocument() // legacy flags are not owner-a's
    fireEvent.click(screen.getByRole('button', { name: 'לא עכשיו' }))
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull()
    expect(localStorage.getItem('syllo_setup_done:account:owner-a')).toBe('1')
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.queryByRole('region', { name: 'הגדרה ראשונית' })).toBeNull() // owner-a: stays gone
    auth.user = { id: 'owner-b', email: null }
    rerender(<UnifiedPlannerWorkspace programId="mechanical_engineering_2027" repo={repo} />)
    expect(screen.getByRole('region', { name: 'הגדרה ראשונית' })).toBeInTheDocument() // owner-b: clean onboarding
  } finally {
    spy.mockRestore()
  }
})
