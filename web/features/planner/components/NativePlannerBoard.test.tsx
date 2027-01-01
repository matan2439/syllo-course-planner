/**
 * Slice 1 — read-only native board (RTL). The board is exercised ONLY through
 * the canonical path: board payload → shared/planner adapter → BoardModel →
 * boardModelToVM → NativePlannerBoard. No hand-built BoardVM data fixtures.
 */
import { createElement } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import NativePlannerBoard from './NativePlannerBoard'
import { boardModelToVM } from '../../../lib/planner/board-vm'
import { boardResponseToModel } from '../../../../shared/planner/adapters'
import { REPOSITORY_COURSE_MIME, writeRepositoryDrag } from '../../../lib/planner/drag-payload'

const BOARD = {
  metadata: { board_data_version: 'rev-1' },
  semesters: [
    {
      semester_id: 'year_3_semester_a',
      courses: [{ course_id: 'C-1', name_he: 'קורס לדוגמה', weekly_hours: 3.5, course_type: 'mandatory', is_mandatory: true }],
    },
    { semester_id: 'year_3_semester_b', courses: [] },
  ],
}
const vmFromPayload = (payload: unknown) => boardModelToVM(boardResponseToModel(payload))

test('mandatory courses can request an offered move by drag or keyboard, and can be removed', () => {
  const onMove = jest.fn()
  const onRemove = jest.fn()
  render(<NativePlannerBoard onMoveCourse={onMove} onRemoveCourse={onRemove} board={vmFromPayload({
    ...BOARD,
    semesters: [
      { ...BOARD.semesters[0], courses: [{ ...BOARD.semesters[0].courses[0], offered_semesters: ['year_3_semester_a', 'year_3_semester_b'] }] },
      BOARD.semesters[1],
    ],
  })} />)
  const card = screen.getByText('קורס לדוגמה').closest('[draggable]')!
  expect(card).toHaveAttribute('draggable', 'true')
  const values = new Map<string, string>()
  const transfer = { setData: (key: string, value: string) => values.set(key, value), getData: (key: string) => values.get(key) ?? '', effectAllowed: '', dropEffect: '' }
  fireEvent.dragStart(card, { dataTransfer: transfer })
  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' }), { dataTransfer: transfer })
  expect(onMove).toHaveBeenCalledWith('C-1', 'year_3_semester_b')
  fireEvent.click(screen.getByText('אפשרויות העברה עבור קורס לדוגמה'))
  fireEvent.click(screen.getByRole('button', { name: 'העבר קורס לדוגמה אל שנה ג׳ — סמסטר ב׳' }))
  expect(onMove).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'הסר קורס לדוגמה מהלוח' }))
  expect(onRemove).toHaveBeenCalledWith('C-1')
})

test('renders semesters and courses from the canonical path', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(screen.getByText('קורס לדוגמה')).toBeInTheDocument()
})

test('3.5 weekly hours render exactly as 3.5 (no rounding)', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(screen.getByText(/3\.5/)).toBeInTheDocument()
})

test('an empty semester shows the truthful "no courses" state', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(screen.getByText('אין קורסים משובצים')).toBeInTheDocument()
})

test('a course with unknown offering can request a server-validated move', () => {
  const boardWithUnknownOffering = {
    metadata: { board_data_version: 'rev-1' },
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{
          course_id: 'E-UNKNOWN',
          name_he: 'קורס ללא זמינות מאומתת',
          weekly_hours: 3,
          course_type: 'elective',
          is_mandatory: false,
        }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }

  const onMoveCourse = jest.fn()
  render(
    <NativePlannerBoard board={vmFromPayload(boardWithUnknownOffering)} onMoveCourse={onMoveCourse} />,
  )

  const card = screen.getByText('קורס ללא זמינות מאומתת').closest('[draggable]')
  expect(card).toHaveAttribute('draggable', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'העבר קורס ללא זמינות מאומתת אל שנה ג׳ — סמסטר ב׳' }))
  expect(onMoveCourse).toHaveBeenCalledWith('E-UNKNOWN', 'year_3_semester_b')
})

test('the board and its semesters expose accessible labels (RTL Hebrew)', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(screen.getByRole('list', { name: 'לוח סמסטרים' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })).toBeInTheDocument()
})

test('informational course cards are not focusable — no fake interactivity (Slice 1)', () => {
  const { container } = render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(container.querySelectorAll('.planner-board-scroll a, .planner-board-scroll button, .planner-board-scroll [tabindex]').length).toBe(0)
})

test('an entirely empty board renders the truthful board-unavailable state', () => {
  render(<NativePlannerBoard board={vmFromPayload({ metadata: { board_data_version: 'x' }, semesters: [] })} />)
  expect(screen.getByText(/עדיין לא זמינים/)).toBeInTheDocument()
})

test('uses a continuous horizontally scrollable semester table', () => {
  const { container } = render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  const list = container.querySelector('[role="list"]') as HTMLElement
  expect(list.parentElement?.className).toMatch(/overflow-x-auto/)
  expect(list.parentElement).toHaveClass('planner-board-scroll')
  // Each year-pair is its own small grid (so an annual course's spanning
  // card can sit between the pair's headers and its two course lists); the
  // outer list itself just lays those pair-grids side by side. Column
  // widths live in globals.css so phones get 82vw snap columns.
  expect(list.querySelectorAll('.planner-year-pair').length).toBeGreaterThan(0)
  // Every semester header/body cell is a phone scroll-snap target.
  expect(list.querySelectorAll('.planner-semester-cell')).toHaveLength(4)
})

test('each year-pair retains the width of both semester columns instead of collapsing into the next pair', () => {
  const fourSemesterBoard = {
    ...BOARD,
    semesters: [
      ...BOARD.semesters,
      { semester_id: 'year_4_semester_a', courses: [] },
      { semester_id: 'year_4_semester_b', courses: [] },
    ],
  }
  const { container } = render(<NativePlannerBoard board={vmFromPayload(fourSemesterBoard)} />)
  const pairs = [...container.querySelectorAll('.planner-year-pair')] as HTMLElement[]

  expect(pairs).toHaveLength(2)
  for (const pair of pairs) {
    // globals.css gives a two-semester pair min-width: 2 x column width,
    // so it never collapses below its two semester columns.
    expect(pair).toHaveClass('planner-year-pair-2')
    expect(pair).toHaveClass('shrink-0')
  }
})

test('year-pairs keep independent heights so an annual band cannot create blank space in the next year', () => {
  const { container } = render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(container.querySelector('[role="list"]')).toHaveClass('items-start')
})

test('a repository drop invokes add and never move', () => {
  const onAddCourse = jest.fn()
  const onMoveCourse = jest.fn()
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  writeRepositoryDrag(transfer, '0542-4120', ['year_3_semester_a'])
  render(
    <NativePlannerBoard
      board={vmFromPayload(BOARD)}
      onAddCourse={onAddCourse}
      onMoveCourse={onMoveCourse}
    />,
  )

  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' }), { dataTransfer: transfer })

  expect(onAddCourse).toHaveBeenCalledWith('0542-4120', 'year_3_semester_a')
  expect(onMoveCourse).not.toHaveBeenCalled()
})

test('clears the shared drag intent when a valid drop is received', () => {
  const onDragStateChange = jest.fn()
  render(
    <NativePlannerBoard
      board={vmFromPayload(BOARD)}
      onAddCourse={jest.fn()}
      activeDrag={{
        kind: 'repository',
        courseId: '0542-4120',
        allowedSemesterIds: ['year_3_semester_a'],
      }}
      onDragStateChange={onDragStateChange}
    />,
  )

  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' }), {
    dataTransfer: { getData: () => '', types: [] },
  })

  expect(onDragStateChange).toHaveBeenCalledWith(null)
})

test('an allowed repository drag visibly marks the semester drop target', () => {
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  writeRepositoryDrag(transfer, '0542-4120', ['year_3_semester_a'])
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onAddCourse={jest.fn()} />)

  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  fireEvent.dragOver(target, { dataTransfer: transfer })
  expect(target).toHaveClass('planner-drop-target-active')
  expect(screen.getByRole('status')).toHaveTextContent('ניתן לשחרר כאן')

  fireEvent.drop(target, { dataTransfer: transfer })
  expect(target).not.toHaveClass('planner-drop-target-active')
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

test('an ineligible repository drag visibly marks the semester as unavailable', () => {
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  writeRepositoryDrag(transfer, '0542-4120', ['year_3_semester_a'])
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onAddCourse={jest.fn()} />)

  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' })
  fireEvent.dragOver(target, { dataTransfer: transfer })

  expect(target).toHaveClass('planner-drop-target-invalid')
  expect(within(target).getByRole('status')).toHaveTextContent('לא ניתן לשחרר כאן')
})

test('an allowed repository drag marks the target as soon as it enters the semester', () => {
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  writeRepositoryDrag(transfer, '0542-4120', ['year_3_semester_a'])
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onAddCourse={jest.fn()} />)

  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  fireEvent.dragEnter(target, { dataTransfer: transfer })

  expect(target).toHaveClass('planner-drop-target-active')
  expect(screen.getByRole('status')).toHaveTextContent('ניתן לשחרר כאן')
})

test('a browser that hides drag data during dragover still activates a known repository drop target', () => {
  const transfer = {
    types: [REPOSITORY_COURSE_MIME],
    getData: () => '',
    effectAllowed: '',
    dropEffect: '',
  }
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onAddCourse={jest.fn()} />)

  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  fireEvent.dragOver(target, { dataTransfer: transfer })

  expect(target).toHaveClass('planner-drop-target-pending')
  expect(screen.getByRole('status')).toHaveTextContent('בודקים אם ניתן לשחרר כאן')
  expect(transfer.dropEffect).toBe('copy')
})

test('uses the repository drag intent when the browser hides data and marks an illegal semester', () => {
  const transfer = {
    types: [REPOSITORY_COURSE_MIME],
    getData: () => '',
    effectAllowed: '',
    dropEffect: '',
  }
  const onAddCourse = jest.fn()
  render(createElement(NativePlannerBoard as any, {
    board: vmFromPayload(BOARD),
    onAddCourse,
    activeDrag: {
      kind: 'repository',
      courseId: '0542-4120',
      allowedSemesterIds: ['year_3_semester_a'],
    },
  }))

  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' })
  fireEvent.dragOver(target, { dataTransfer: transfer })

  expect(target).toHaveClass('planner-drop-target-invalid')
  expect(within(target).getByRole('status')).toHaveTextContent('לא ניתן לשחרר כאן')

  fireEvent.drop(target, { dataTransfer: transfer })
  expect(onAddCourse).not.toHaveBeenCalled()
})

test('previews every semester against the active drag before pointer hover', () => {
  render(createElement(NativePlannerBoard as any, {
    board: vmFromPayload(BOARD),
    onAddCourse: jest.fn(),
    activeDrag: {
      kind: 'repository',
      courseId: '0542-4120',
      allowedSemesterIds: ['year_3_semester_a'],
    },
  }))

  const allowedTarget = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  const invalidTarget = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' })

  expect(allowedTarget).toHaveClass('planner-drop-target-active')
  expect(invalidTarget).toHaveClass('planner-drop-target-invalid')
  expect(screen.getAllByRole('status').map((status) => status.textContent)).toEqual([
    '✓ ניתן לשחרר כאן',
    '× לא ניתן לשחרר כאן',
  ])
})

test('drop feedback exposes a distinct visual state for legal and illegal destinations', () => {
  render(createElement(NativePlannerBoard as any, {
    board: vmFromPayload(BOARD),
    onAddCourse: jest.fn(),
    activeDrag: {
      kind: 'repository',
      courseId: '0542-4120',
      allowedSemesterIds: ['year_3_semester_a'],
    },
  }))

  const allowedTarget = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  const invalidTarget = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' })

  expect(allowedTarget).toHaveAttribute('data-drop-state', 'allowed')
  expect(invalidTarget).toHaveAttribute('data-drop-state', 'invalid')
  expect(within(allowedTarget).getByRole('status')).toHaveAttribute('data-feedback-state', 'allowed')
  expect(within(allowedTarget).getByRole('status')).toHaveTextContent('✓ ניתן לשחרר כאן')
  expect(within(invalidTarget).getByRole('status')).toHaveAttribute('data-feedback-state', 'invalid')
  expect(within(invalidTarget).getByRole('status')).toHaveTextContent('× לא ניתן לשחרר כאן')
})

test('clears a hovered drop target when the shared drag intent ends', () => {
  const payload = {
    kind: 'repository' as const,
    courseId: '0542-4120',
    allowedSemesterIds: ['year_3_semester_a'],
  }
  const { rerender } = render(
    <NativePlannerBoard
      board={vmFromPayload(BOARD)}
      onAddCourse={jest.fn()}
      activeDrag={payload}
    />,
  )
  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }

  fireEvent.dragOver(target, { dataTransfer: transfer })
  expect(within(target).getByRole('status')).toHaveTextContent('ניתן לשחרר כאן')

  rerender(
    <NativePlannerBoard
      board={vmFromPayload(BOARD)}
      onAddCourse={jest.fn()}
      activeDrag={null}
    />,
  )

  expect(within(target).queryByRole('status')).toBeNull()
  expect(target).not.toHaveClass('planner-drop-target-active')
})

test('a repository drop outside its offering fails closed', () => {
  const onAddCourse = jest.fn()
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  writeRepositoryDrag(transfer, '0542-4120', ['year_3_semester_a'])
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onAddCourse={onAddCourse} />)

  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' }), { dataTransfer: transfer })

  expect(onAddCourse).not.toHaveBeenCalled()
})

test('mandatory courses explicitly unavailable this year do not advertise a move', () => {
  const onMoveCourse = jest.fn()
  render(<NativePlannerBoard board={vmFromPayload({ ...BOARD, semesters: [
    { ...BOARD.semesters[0], courses: [{ ...BOARD.semesters[0].courses[0], offered_in_year: false }] },
    BOARD.semesters[1],
  ] })} onMoveCourse={onMoveCourse} />)
  const card = screen.getByText('קורס לדוגמה').closest('[draggable]')
  expect(screen.getByText('קורס לדוגמה').closest('[draggable="true"]')).toBeNull()
  // Scoped to the card itself — the board also renders an unrelated <details>
  // (CategoryLegend's color key), which must not be mistaken for this card's
  // own "move options" details dropdown.
  expect(card?.querySelector('details')).toBeNull()
})

test('dragging an elective onto another semester invokes the same authoritative move intent', () => {
  const onMoveCourse = jest.fn()
  const electiveBoard = {
    ...BOARD,
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'קורס בחירה', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false, offered_semesters: ['year_3_semester_a', 'year_3_semester_b'] }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }
  const { container } = render(<NativePlannerBoard board={vmFromPayload(electiveBoard)} onMoveCourse={onMoveCourse} />)
  const card = screen.getByText('קורס בחירה').closest('[draggable="true"]') as HTMLElement
  const target = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' })
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  expect(card).not.toBeNull()
  fireEvent.dragStart(card, { dataTransfer: transfer })
  fireEvent.dragOver(target, { dataTransfer: transfer })
  fireEvent.drop(target, { dataTransfer: transfer })
  expect(onMoveCourse).toHaveBeenCalledWith('E-1', 'year_3_semester_b')
  expect(container.querySelector('details')).toBeInTheDocument() // non-drag keyboard alternative remains
})

test('does not hijack a drag that starts on a board card control', () => {
  const electiveBoard = {
    ...BOARD,
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'קורס בחירה', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false, offered_semesters: ['year_3_semester_a', 'year_3_semester_b'] }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  const onDragStateChange = jest.fn()
  render(
    <NativePlannerBoard
      board={vmFromPayload(electiveBoard)}
      onMoveCourse={jest.fn()}
      onDragStateChange={onDragStateChange}
    />,
  )

  fireEvent.dragStart(screen.getByText('אפשרויות העברה עבור קורס בחירה'), { dataTransfer: transfer })

  expect(onDragStateChange).not.toHaveBeenCalled()
  expect(transfer.values.size).toBe(0)
})

test('an elective drag source visibly enters and leaves its dragging state', () => {
  const electiveBoard = {
    ...BOARD,
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'קורס בחירה', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false, offered_semesters: ['year_3_semester_a', 'year_3_semester_b'] }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }
  const { container } = render(<NativePlannerBoard board={vmFromPayload(electiveBoard)} onMoveCourse={jest.fn()} />)
  const card = screen.getByText('קורס בחירה').closest('[draggable="true"]') as HTMLElement
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }

  fireEvent.dragStart(card, { dataTransfer: transfer })
  expect(container.querySelector('[data-dragging="true"]')).toBe(card)

  fireEvent.dragEnd(card)
  expect(card).not.toHaveAttribute('data-dragging')
})

test('an elective card exposes a clear drag affordance alongside keyboard controls', () => {
  const electiveBoard = {
    ...BOARD,
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'קורס בחירה', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false, offered_semesters: ['year_3_semester_a', 'year_3_semester_b'] }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }

  render(<NativePlannerBoard board={vmFromPayload(electiveBoard)} onMoveCourse={jest.fn()} />)

  expect(screen.getByLabelText('גרור את קורס בחירה לסמסטר אחר')).toHaveTextContent('גרור להעברה')
  expect(screen.getByRole('button', { name: 'העבר קורס בחירה אל שנה ג׳ — סמסטר ב׳' })).toBeInTheDocument()
})

test('the board drag affordance waits for native dragstart before publishing a move preview', () => {
  const electiveBoard = {
    ...BOARD,
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'קורס בחירה', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false, offered_semesters: ['year_3_semester_a', 'year_3_semester_b'] }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
    ],
  }
  const onDragStateChange = jest.fn()
  render(<NativePlannerBoard board={vmFromPayload(electiveBoard)} onMoveCourse={jest.fn()} onDragStateChange={onDragStateChange} />)

  const handle = screen.getByLabelText('גרור את קורס בחירה לסמסטר אחר')
  expect(handle).toHaveAttribute('draggable', 'true')
  fireEvent.pointerDown(handle)

  expect(onDragStateChange).not.toHaveBeenCalled()

  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }
  fireEvent.dragStart(handle, { dataTransfer: transfer })

  expect(onDragStateChange).toHaveBeenCalledWith({
    kind: 'board',
    courseId: 'E-1',
    allowedSemesterIds: ['year_3_semester_b'],
  })
})

test('an elective advertises only semesters listed by the authoritative catalog', () => {
  const payload = {
    metadata: {
      board_data_version: 'rev-1',
      program_repository_courses: [{
        course_id: 'E-1', name_he: 'בחירה מוגבלת', weekly_hours: 3.5,
        is_mandatory: false, offered_semesters: ['year_3_semester_b'],
      }],
    },
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'בחירה מוגבלת', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
      { semester_id: 'year_4_semester_a', courses: [] },
    ],
  }

  render(<NativePlannerBoard board={vmFromPayload(payload)} onMoveCourse={jest.fn()} />)

  expect(screen.getByRole('button', { name: 'העבר בחירה מוגבלת אל שנה ג׳ — סמסטר ב׳' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'העבר בחירה מוגבלת אל שנה ד׳ — סמסטר א׳' })).toBeNull()
})

test('an annual course renders once, as one card spanning both of its year\'s semester columns, styled like any other card and never draggable', () => {
  const annualBoard = {
    metadata: { board_data_version: 'rev-1' },
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'ANN-1', name_he: 'קורס שנתי', weekly_hours: 4, course_type: 'mandatory', is_mandatory: true, is_annual: true }],
      },
      {
        semester_id: 'year_3_semester_b',
        courses: [{ course_id: 'ANN-1', name_he: 'קורס שנתי', weekly_hours: 4, course_type: 'mandatory', is_mandatory: true, is_annual: true }],
      },
      { semester_id: 'year_4_semester_a', courses: [] },
      { semester_id: 'year_4_semester_b', courses: [] },
    ],
  }
  render(<NativePlannerBoard board={vmFromPayload(annualBoard)} onMoveCourse={jest.fn()} />)
  // Rendered once (not once per semester) — a single wide card, using the
  // exact same CourseCard as everything else, spanning both columns of its
  // year, positioned right under the headers rather than in a separate block.
  expect(screen.getAllByText('קורס שנתי')).toHaveLength(1)
  // The band carries the class globals.css caps at one 82vw column on
  // phones, so the card is never 164vw wide there.
  expect(screen.getByText('קורס שנתי').closest('.planner-annual-band')).not.toBeNull()
  expect(screen.getByText('שנתי (א׳+ב׳)')).toBeInTheDocument()
  expect(screen.getByText('קורס שנתי').closest('[draggable]')).toHaveAttribute('draggable', 'false')
})

test('dropping an elective outside its catalog offering does not send a move intent', () => {
  const onMoveCourse = jest.fn()
  const payload = {
    metadata: {
      board_data_version: 'rev-1',
      program_repository_courses: [{
        course_id: 'E-1', name_he: 'בחירה מוגבלת', weekly_hours: 3.5,
        is_mandatory: false, offered_semesters: ['year_3_semester_b'],
      }],
    },
    semesters: [
      {
        semester_id: 'year_3_semester_a',
        courses: [{ course_id: 'E-1', name_he: 'בחירה מוגבלת', weekly_hours: 3.5, course_type: 'elective', is_mandatory: false }],
      },
      { semester_id: 'year_3_semester_b', courses: [] },
      { semester_id: 'year_4_semester_a', courses: [] },
    ],
  }
  render(<NativePlannerBoard board={vmFromPayload(payload)} onMoveCourse={onMoveCourse} />)
  const card = screen.getByText('בחירה מוגבלת').closest('[draggable="true"]') as HTMLElement
  const invalidTarget = screen.getByRole('region', { name: 'שנה ד׳ — סמסטר א׳' })
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
    effectAllowed: '', dropEffect: '',
  }

  fireEvent.dragStart(card, { dataTransfer: transfer })
  fireEvent.dragOver(invalidTarget, { dataTransfer: transfer })
  fireEvent.drop(invalidTarget, { dataTransfer: transfer })

  expect(onMoveCourse).not.toHaveBeenCalled()
})

test('added semesters: the board offers adding one, and removal only where allowed', () => {
  const onAdd = jest.fn()
  const onRemoveSemester = jest.fn()
  const board = vmFromPayload({ ...BOARD, semesters: [...BOARD.semesters, { semester_id: 'year_4_semester_a', courses: [] }] })
  render(<NativePlannerBoard board={board} onAddSemester={onAdd}
    removableSemesterIds={new Set(['year_4_semester_a'])} onRemoveSemester={onRemoveSemester} />)
  const addSemester = screen.getByRole('button', { name: /הוספת סמסטר/ })
  // 44px touch target, like the other planner controls on mobile.
  expect(addSemester.className).toContain('h-11')
  expect(addSemester.className).toContain('w-11')
  fireEvent.click(addSemester)
  expect(onAdd).toHaveBeenCalledTimes(1)
  // Only the empty added column offers removal; the board's own empty column does not.
  const remove = screen.getAllByRole('button', { name: /^הסרת / })
  expect(remove).toHaveLength(1)
  fireEvent.click(remove[0])
  expect(onRemoveSemester).toHaveBeenCalledWith('year_4_semester_a')
})

test('a board without added semesters shows no semester controls', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} />)
  expect(screen.queryByRole('button', { name: /הוספת סמסטר/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /^הסרת / })).toBeNull()
})

test('whole-degree view: the companion and the + tile share the scrolling row, in degree order', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onAddSemester={() => undefined}
    companion={{ placement: 'before', node: <div data-testid="earlier-years" /> }} />)
  const row = screen.getByRole('list', { name: 'לוח סמסטרים' })
  const earlier = screen.getByTestId('earlier-years')
  const add = screen.getByRole('button', { name: /הוספת סמסטר/ })
  expect(row).toContainElement(earlier)
  expect(row).toContainElement(add)
  // earlier years → this board's columns → the + tile after the latest semester
  expect(row.firstElementChild).toBe(earlier)
  expect(row.lastElementChild).toContainElement(add)
})

test('the same course in two semesters shows a clear Hebrew duplicate warning', () => {
  const dup = { course_id: 'C-1', name_he: 'קורס לדוגמה', weekly_hours: 3.5, course_type: 'elective' }
  render(<NativePlannerBoard board={vmFromPayload({
    ...BOARD,
    semesters: [
      { semester_id: 'year_3_semester_a', courses: [dup] },
      { semester_id: 'year_3_semester_b', courses: [] },
      { semester_id: 'year_4_semester_a', courses: [dup] },
      { semester_id: 'year_4_semester_b', courses: [] },
    ],
  })} />)
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('אזהרה: הקורס ״קורס לדוגמה״ (C-1) מופיע יותר מפעם אחת על הלוח')
  expect(alert).toHaveTextContent('שנה ג׳ — סמסטר א׳')
  expect(alert).toHaveTextContent('שנה ד׳ — סמסטר א׳')
  expect(alert).toHaveTextContent('נספר פעם אחת בלבד במכסת השעות')
})

test('an annual course in both halves of one year shows no duplicate warning', () => {
  const annual = { course_id: 'ANN-1', name_he: 'קורס שנתי', weekly_hours: 4, course_type: 'mandatory', is_annual: true, placement_policy: 'annual' }
  render(<NativePlannerBoard board={vmFromPayload({
    ...BOARD,
    semesters: [
      { semester_id: 'year_3_semester_a', courses: [annual] },
      { semester_id: 'year_3_semester_b', courses: [annual] },
    ],
  })} />)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('an empty semester offers an add-course CTA that reports its semester', () => {
  const onRequestAddCourse = jest.fn()
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} onRequestAddCourse={onRequestAddCourse} />)
  fireEvent.click(screen.getByRole('button', { name: 'הוספת קורס לשנה ג׳ — סמסטר ב׳' }))
  expect(onRequestAddCourse).toHaveBeenCalledWith('year_3_semester_b')
})

test('a read-only board shows no add-course CTA', () => {
  render(<NativePlannerBoard board={vmFromPayload(BOARD)} readOnly onRequestAddCourse={jest.fn()} />)
  expect(screen.queryByRole('button', { name: /הוספת קורס/ })).toBeNull()
})

test('mobile: all actual semester tiles summarize known hours and open the exact editable semester, then restore focus', () => {
  const prior = window.matchMedia
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: jest.fn().mockReturnValue({ matches: true }) })
  try {
    const onRemove = jest.fn(), onAdd = jest.fn(), onEdit = jest.fn()
    const early = vmFromPayload({ ...BOARD, semesters: [
      { semester_id: 'year_1_semester_a', courses: [{ course_id: 'EARLY', name_he: 'מוקדם', weekly_hours: null, course_type: 'mandatory' }] },
      { semester_id: 'year_1_semester_b', courses: [] },
    ] })
    const { container } = render(<NativePlannerBoard board={vmFromPayload(BOARD)} onRemoveCourse={onRemove} onRequestAddCourse={onAdd}
      companion={{ placement: 'before', node: <NativePlannerBoard board={early} chrome={false} readOnly onEditWindow={onEdit} /> }} />)
    const tiles = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-semester-tile]'))
    expect(tiles.map(t => t.dataset.semesterTile)).toEqual(['year_1_semester_a','year_1_semester_b','year_3_semester_a','year_3_semester_b'])
    expect(tiles[0]).toHaveTextContent('— ש״ש')
    expect(tiles[0]).toHaveAccessibleName(/שעות שבועיות אינן ידועות/)
    expect(tiles[0]).toHaveTextContent('לצפייה')
    expect(tiles[2]).toHaveTextContent('3.5 ש״ש')
    expect(tiles[2]).toHaveAccessibleName(/3\.5 שעות שבועיות/)
    expect(tiles[2]).not.toHaveTextContent('נק״ז')
    fireEvent.click(tiles[2])
    expect(screen.getByRole('region', {name:'שנה ג׳ — סמסטר א׳'})).toBeVisible()
    expect(screen.queryByRole('region', {name:'שנה ג׳ — סמסטר ב׳'})).toBeNull()
    expect(screen.getByRole('button', { name: 'הסר קורס לדוגמה מהלוח' })).toBeVisible()
    expect(onRemove).not.toHaveBeenCalled()
    expect(onAdd).not.toHaveBeenCalled()
    const back = screen.getByRole('button', {name: /כל הסמסטרים/})
    expect(back).toHaveFocus()
    fireEvent.click(back)
    expect(container.querySelector('[data-semester-tile="year_3_semester_a"]')).toHaveFocus()
    fireEvent.click(container.querySelector('[data-semester-tile="year_1_semester_a"]')!)
    expect(screen.getByRole('region', {name:'שנה א׳ — סמסטר א׳'})).toBeVisible()
    expect(screen.queryByRole('button', {name:/הסר מוקדם/})).toBeNull()
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', {name:'עריכת השנים האלה'}))
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onRemove).not.toHaveBeenCalled()
    expect(onAdd).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: prior })
  }
})

test('mobile tile keeps warnings/projected in its label, year envelope, no course-name text', () => {
  const prior = window.matchMedia
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: jest.fn().mockReturnValue({ matches: true }) })
  try {
    const board = vmFromPayload(BOARD)
    board.semesters[0].warnings = ['אזהרה']
    const { container } = render(<NativePlannerBoard board={board} projectedSemesterIds={new Set([board.semesters[0].id])} />)
    const tile = container.querySelector('[data-semester-tile]')!
    expect(tile.getAttribute('aria-label')).toContain('אזהרות')
    expect(tile.getAttribute('aria-label')).toContain('צפי')
    expect(tile).toHaveTextContent('סמסטר א׳')
    expect(tile).toHaveTextContent('ש״ש')
    expect(tile).not.toHaveTextContent('נק״ז')
    expect(tile).toHaveTextContent('צפי')
    expect(tile.querySelector('.planner-tile-warning')).not.toBeNull()
    expect(tile.textContent).not.toContain('קורס לדוגמה')
    expect(container.querySelector('.planner-overview-year-label')).toHaveTextContent('שנה ג׳')
  } finally {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: prior })
  }
})

test('mobile mixed known and unknown placement hours are a lower bound, not credits', () => {
  const prior = window.matchMedia
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: jest.fn().mockReturnValue({ matches: true }) })
  try {
    const board = vmFromPayload({ ...BOARD, semesters: [
      { ...BOARD.semesters[0], courses: [...BOARD.semesters[0].courses, { course_id: 'U-1', name_he: 'לא ידוע', weekly_hours: null, course_type: 'mandatory', is_mandatory: true }] },
      BOARD.semesters[1],
    ] })
    const { container } = render(<NativePlannerBoard board={board} />)
    const tile = container.querySelector('[data-semester-tile="year_3_semester_a"]')!
    expect(tile).toHaveTextContent('≥3.5 ש״ש')
    expect(tile).toHaveAccessibleName(/לפחות 3\.5 שעות שבועיות; חלק מהשעות אינן ידועות/)
    expect(tile).toHaveTextContent('חלקי')
    expect(container.querySelector('[data-semester-tile="year_3_semester_b"]')).toHaveTextContent('0 ש״ש')
  } finally {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: prior })
  }
})
