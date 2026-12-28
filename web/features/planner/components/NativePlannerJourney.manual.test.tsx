import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import NativePlannerJourney from './NativePlannerJourney'
import { boardResponseToModel } from '../../../../shared/planner/adapters'
import type { ManualBoardEditResult } from '../../../../shared/planner/api-client'
import type { ConversationResponse } from '../../../../shared/planner/conversation-wire'
import { writeRepositoryDrag } from '../../../lib/planner/drag-payload'

const A = 'year_3_semester_a'
const B = 'year_3_semester_b'
const PROGRAM = 'mechanical_engineering_2027'
const baseBoard = () => boardResponseToModel({
  metadata: { board_data_version: 'rev-1', program_repository_courses: [
    { course_id: 'NEW', name_he: 'קורס חדש', weekly_hours: 3, is_mandatory: false },
  ] },
  semesters: [
    { semester_id: A, courses: [{ course_id: 'BASE', name_he: 'קורס קיים', weekly_hours: 3, course_type: 'elective', is_mandatory: false }] },
    { semester_id: B, courses: [] },
  ],
})
const success = (a: string[], b: string[]): ManualBoardEditResult => ({
  ok: true, replayed: false, operationId: 'edit_test',
  board: { programId: PROGRAM, version: 'bv_1', semesters: [
    { semesterId: A, courseIds: a }, { semesterId: B, courseIds: b },
  ] },
})
const deps = () => ({
  programId: PROGRAM,
  getBoardFn: async () => baseBoard(),
  committedBoardFn: async () => null,
  planningContextFn: async () => null,
  establishPlanningContextFn: async () => ({ academicStatusDigest: 'as_current' }),
})
const proposal = (): ConversationResponse => ({
  outcome: 'proposal', message_he: 'הצעה', events: [],
  proposal: {
    proposal_id: 'prop_test', candidate_ids: ['cand_test'], recommended_candidate_id: 'cand_test',
    base_board_version: null, profile_version: 1, academic_status_digest: 'as_current', expires_at: Date.now() + 3_600_000,
    alternatives: [{
      candidate_id: 'cand_test', normalized_identity: 'identity', recommended: true, applyable: true,
      semesters: [{ semester_id: A, course_ids: ['BASE'] }, { semester_id: B, course_ids: ['NEW'] }],
      constraint_fingerprint: 'cf', profile_version: 1, snapshot_id: 'snap', non_dominated: true,
      composed_utility: 0, objective_scores: [], label_he: 'המומלצת', differences_he: [],
      workload: { peak_hours: 3, total_hours: 6, active_periods: 2 },
    }],
  },
} as unknown as ConversationResponse)
const ask = async () => {
  fireEvent.change(screen.getByRole('textbox', { name: 'הודעה לעוזר האקדמי' }), { target: { value: 'בנה תוכנית' } })
  fireEvent.click(screen.getByRole('button', { name: 'שלח לעוזר' }))
  await screen.findByLabelText('טיוטת תוכנית')
}

test('a chosen single destination saves once without a second confirmation, including StrictMode effect replay', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE', 'NEW'], []))
  const settled = jest.fn()
  const intent = { courseId: 'NEW', semesterIds: [A] }
  const view = render(<NativePlannerJourney {...deps()} manualAddIntent={intent} editBoardFn={editBoardFn} onManualAddSettled={settled} />, { reactStrictMode: true })
  await waitFor(() => expect(settled).toHaveBeenCalledTimes(1))
  expect(editBoardFn).toHaveBeenCalledTimes(1)
  expect(editBoardFn).toHaveBeenCalledWith(expect.objectContaining({ operation: 'add_course', course_id: 'NEW', semester_id: A }))
  expect(screen.queryByRole('button', { name: /הוסף אל/ })).toBeNull()
  view.rerender(<NativePlannerJourney {...deps()} manualAddIntent={intent} editBoardFn={editBoardFn} onManualAddSettled={settled} />)
  expect(editBoardFn).toHaveBeenCalledTimes(1)
})

test('multiple destinations ask only for the missing semester choice', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE'], ['NEW']))
  render(<NativePlannerJourney {...deps()} manualAddIntent={{ courseId: 'NEW', semesterIds: [A, B] }} editBoardFn={editBoardFn} />)
  await screen.findByText('קורס קיים')
  expect(editBoardFn).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /הוסף אל.*סמסטר ב׳/ }))
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
})

test('an agent preview allows a direct repository drop and leaves unapplied draft courses out of the committed edit', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE', 'NEW'], []))
  render(<NativePlannerJourney {...deps()} editBoardFn={editBoardFn} sendConversationFn={async () => proposal()} />)
  await screen.findByText('קורס קיים')
  await ask()
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
  }
  writeRepositoryDrag(transfer, 'NEW', [A])
  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' }), { dataTransfer: transfer })
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
  expect(editBoardFn).toHaveBeenCalledWith(expect.objectContaining({ operation: 'add_course', course_id: 'NEW', semester_id: A, expected_board_version: null }))
  await waitFor(() => expect(within(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })).getByText('קורס חדש')).toBeInTheDocument())
  expect(within(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' })).queryByText('קורס חדש')).toBeNull()
  expect(screen.getByRole('button', { name: 'החל תוכנית' })).toBeDisabled()
})

test('an agent preview keeps existing committed courses movable and does not make preview-only courses editable', async () => {
  const editBoardFn = jest.fn(async () => success([], ['BASE']))
  render(<NativePlannerJourney {...deps()} editBoardFn={editBoardFn} sendConversationFn={async () => proposal()} />)
  await screen.findByText('קורס קיים')
  await ask()
  expect(screen.queryByRole('button', { name: 'הסר קורס חדש מהלוח' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'העבר קורס קיים אל שנה ג׳ — סמסטר ב׳' }))
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
  expect(editBoardFn).toHaveBeenCalledWith(expect.objectContaining({ operation: 'move_course', course_id: 'BASE', semester_id: B }))
  await waitFor(() => expect(within(screen.getByLabelText('התוכנית הנוכחית')).queryByText('קורס חדש')).toBeNull())
})

test('manual edits synchronize changed profile inputs instead of validating against the context loaded on mount', async () => {
  const establishPlanningContextFn = jest.fn(async (_request: unknown) => ({ academicStatusDigest: 'as_changed' }))
  const editBoardFn = jest.fn(async () => success(['BASE', 'NEW'], []))
  render(<NativePlannerJourney {...deps()} planningContextFn={async () => ({
    academicStatusDigest: 'as_old', preferenceDigest: 'pref_old',
    personalStatus: {
      completed: [{ course_id: '0509-1821' }],
      currently_taking: [{ course_id: '0542-4422', semester_id: A, hours: 4 }],
      planned: [{ course_id: '0542-4455', semester_id: B }],
      completed_knowledge: { status: 'known' },
    },
    preferences: { max_weekly_hours: 6 },
  })} establishPlanningContextFn={establishPlanningContextFn} editBoardFn={editBoardFn} />)
  await screen.findByText('קורס קיים')
  fireEvent.change(screen.getByRole('textbox', { name: 'מגבלת שעות שבועיות' }), { target: { value: '12' } })
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
  }
  writeRepositoryDrag(transfer, 'NEW', [A])
  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' }), { dataTransfer: transfer })
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
  expect(establishPlanningContextFn).toHaveBeenCalledWith(expect.objectContaining({ preferences: expect.objectContaining({ max_weekly_hours: 12 }) }))
  expect(establishPlanningContextFn).toHaveBeenCalledWith(expect.objectContaining({
    plan_context: expect.objectContaining({ personal_status: expect.objectContaining({
      completed: [{ course_id: '0509-1821' }],
      currently_taking: [{ course_id: '0542-4422', semester_id: A, hours: 4 }],
      planned: [{ course_id: '0542-4455', semester_id: B }],
    }) }),
  }))
  expect(editBoardFn).toHaveBeenCalledWith(expect.objectContaining({ academic_status_digest: 'as_changed' }))
})

test('a network retry keeps its key while a different edit receives its own key', async () => {
  const editBoardFn = jest.fn()
    .mockRejectedValueOnce(new Error('response lost'))
    .mockRejectedValueOnce(new Error('retry response lost'))
    .mockResolvedValue(success(['BASE'], ['NEW']))
  render(<NativePlannerJourney {...deps()} editBoardFn={editBoardFn} />)
  await screen.findByText('קורס קיים')
  const transfer = {
    values: new Map<string, string>(),
    setData(type: string, value: string) { this.values.set(type, value) },
    getData(type: string) { return this.values.get(type) ?? '' },
  }
  writeRepositoryDrag(transfer, 'NEW', [A, B])
  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' }), { dataTransfer: transfer })
  await screen.findByRole('alert')
  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' }), { dataTransfer: transfer })
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(2))
  await screen.findByRole('alert')
  fireEvent.drop(screen.getByRole('region', { name: 'שנה ג׳ — סמסטר ב׳' }), { dataTransfer: transfer })
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(3))
  expect(editBoardFn.mock.calls[0][0].operation_id).toBe(editBoardFn.mock.calls[1][0].operation_id)
  expect(editBoardFn.mock.calls[1][0].operation_id).not.toBe(editBoardFn.mock.calls[2][0].operation_id)
})

const prereqInfo = {
  NEW: {
    status: 'verified' as const,
    prerequisites: [{ id: 'PRE', name: 'קורס קדם' }],
    expression: { all: [{ course: { id: 'PRE', name: 'קורס קדם' } }] },
  },
}

test('adding a course with an unmet verified prerequisite warns first and adds only on "add anyway"', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE', 'NEW'], []))
  render(<NativePlannerJourney {...deps()} manualAddIntent={{ courseId: 'NEW', semesterIds: [A] }}
    prerequisiteInfoByCourseId={prereqInfo} editBoardFn={editBoardFn} />)
  const warning = await screen.findByRole('alertdialog', { name: /אזהרת דרישות קדם/ })
  expect(within(warning).getByText(/קורס קדם \(PRE\)/)).toBeInTheDocument()
  expect(editBoardFn).not.toHaveBeenCalled()
  fireEvent.click(within(warning).getByRole('button', { name: 'הוסף בכל זאת' }))
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
  expect(editBoardFn).toHaveBeenCalledWith(expect.objectContaining({ operation: 'add_course', course_id: 'NEW', semester_id: A }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
})

test('cancelling the prerequisite warning adds nothing and clears the add intent', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE', 'NEW'], []))
  const cancelled = jest.fn()
  render(<NativePlannerJourney {...deps()} manualAddIntent={{ courseId: 'NEW', semesterIds: [A] }}
    prerequisiteInfoByCourseId={prereqInfo} editBoardFn={editBoardFn} onManualAddCancelled={cancelled} />)
  const warning = await screen.findByRole('alertdialog', { name: /אזהרת דרישות קדם/ })
  fireEvent.click(within(warning).getByRole('button', { name: 'ביטול הוספת קורס' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(editBoardFn).not.toHaveBeenCalled()
  expect(cancelled).toHaveBeenCalledTimes(1)
})

test('no warning when the prerequisite is already on the board in an earlier semester', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE'], ['NEW']))
  render(<NativePlannerJourney {...deps()} manualAddIntent={{ courseId: 'NEW', semesterIds: [B] }}
    prerequisiteInfoByCourseId={{ NEW: { ...prereqInfo.NEW,
      prerequisites: [{ id: 'BASE', name: 'קורס קיים' }],
      expression: { all: [{ course: { id: 'BASE', name: 'קורס קיים' } }] } } }}
    editBoardFn={editBoardFn} />)
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

test('cancelling the warning after picking among several semesters returns to the semester choice', async () => {
  const editBoardFn = jest.fn(async () => success(['BASE'], ['NEW']))
  const cancelled = jest.fn()
  render(<NativePlannerJourney {...deps()} manualAddIntent={{ courseId: 'NEW', semesterIds: [A, B] }}
    prerequisiteInfoByCourseId={prereqInfo} editBoardFn={editBoardFn} onManualAddCancelled={cancelled} />)
  fireEvent.click(await screen.findByRole('button', { name: /הוסף אל.*סמסטר ב׳/ }))
  const warning = await screen.findByRole('alertdialog', { name: /אזהרת דרישות קדם/ })
  expect(editBoardFn).not.toHaveBeenCalled()
  fireEvent.click(within(warning).getByRole('button', { name: 'ביטול הוספת קורס' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.getByRole('button', { name: /הוסף אל.*סמסטר ב׳/ })).toBeInTheDocument()
  expect(editBoardFn).not.toHaveBeenCalled()
  expect(cancelled).not.toHaveBeenCalled()
})

test('IE real board asks for reported cohort before sending one group move; cancellation sends nothing', async () => {
  const board = require('../../../../data/boards/industrial_engineering_2027.json')
  const { IE_COHORT_COURSES, IE_COHORT_RULE } = require('../../../../shared/planner/ie-cohort-pair')
  const group = new Set<string>(IE_COHORT_COURSES)
  const initial = boardResponseToModel(board)
  const target = A
  const program = 'industrial_engineering_2027'
  const semesters = initial.semesters.map(s => ({
    semesterId: s.semesterId, courseIds: [
      ...s.courses.map(c => c.courseId).filter(id => !group.has(id)),
      ...(s.semesterId === target ? IE_COHORT_COURSES : []),
    ],
  }))
  const editBoardFn = jest.fn(async (): Promise<ManualBoardEditResult> => ({
    ok: true, replayed: false, operationId: 'ie_edit', board: { programId: program, version: 'bv_1', semesters },
  }))
  render(<NativePlannerJourney {...deps()} programId={program} getBoardFn={async () => initial}
    degreeRules={board.metadata.degree_rules} editBoardFn={editBoardFn} />)
  const move = await screen.findByRole('button', { name: 'העבר מערכות ייצור ממוחשבות אל שנה ג׳ — סמסטר א׳' })
  fireEvent.click(move)
  expect(await screen.findByRole('alertdialog', { name: 'אישור שיוך מחזור' })).toBeInTheDocument()
  expect(editBoardFn).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'לא יודע / ביטול' }))
  expect(screen.queryByRole('alertdialog', { name: 'אישור שיוך מחזור' })).toBeNull()
  expect(editBoardFn).not.toHaveBeenCalled()
  fireEvent.click(move)
  fireEvent.click(await screen.findByRole('button', { name: 'כן, זה הסמסטר שהוקצה לי' }))
  await waitFor(() => expect(editBoardFn).toHaveBeenCalledTimes(1))
  expect(editBoardFn).toHaveBeenCalledWith(expect.objectContaining({
    operation: 'move_course', program_id: program, course_id: IE_COHORT_COURSES[0], semester_id: target,
    cohort_confirmation: { rule_id: IE_COHORT_RULE, assigned_semester_id: target, source: 'student_reported_faculty_assignment' },
  }))
  const destination = screen.getByRole('region', { name: 'שנה ג׳ — סמסטר א׳' })
  await waitFor(() => expect(within(destination).getByText('מערכות ייצור ממוחשבות')).toBeInTheDocument())
  expect(within(destination).getByText('מעבדה בייצור משולב מחשב (Cim)')).toBeInTheDocument()
})
