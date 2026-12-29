import { courseInsights } from '../../../../api/ai/course-insights'
import { summarizeCourseGrades } from '../../../../api/ai/course_insights/grades'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CourseAiChat, { type CourseAskRequest } from './CourseAiChat'
import { LocaleProvider, LOCALE_STORAGE_KEY } from '../../locale/LocaleProvider'
import type { CourseDetailsVM } from '../../../lib/course-details'

const course: CourseDetailsVM = {
  id: '0542-4241',
  name: 'בקרה מודרנית',
  weeklyHours: 3,
  credits: 3,
  category: 'בקרה ורובוטיקה',
  offered: ['A'],
  prerequisites: [{ id: '0542-2280', name: 'אותות ומערכות' }],
  syllabusUrl: null,
}

test('suggestion chips come from the course data, and a chip asks with course, program and student context', async () => {
  const studentContext = { plan_context: { semesters: [] }, preferences: { max_weekly_hours: 18 } }
  const askFn = jest.fn(async (_request: CourseAskRequest, onChunk: (chunk: string) => void) => {
    onChunk('חלק ')
    onChunk('ראשון')
  })
  render(
    <CourseAiChat
      programId="mechanical_engineering_2027"
      course={course}
      suggestions={['מה אומרים הציונים בבקרה מודרנית (ממוצע 81.2)?']}
      getStudentContext={() => studentContext}
      askFn={askFn}
    />,
  )

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /ממוצע 81.2/ })) })

  expect(askFn).toHaveBeenCalledTimes(1)
  expect(askFn.mock.calls[0][0]).toEqual({
    question: 'מה אומרים הציונים בבקרה מודרנית (ממוצע 81.2)?',
    course,
    programId: 'mechanical_engineering_2027',
    history: [],
    studentContext,
  })
  expect(await screen.findByText('חלק ראשון')).toBeInTheDocument()
  // An asked chip is not offered again.
  expect(screen.queryByRole('button', { name: /ממוצע 81.2/ })).not.toBeInTheDocument()
})

test('a follow-up question carries the earlier turns as history', async () => {
  const askFn = jest.fn(async (request: CourseAskRequest, onChunk: (chunk: string) => void) => {
    onChunk(`תשובה ${request.history.length}`)
  })
  render(<CourseAiChat programId="p" course={course} suggestions={[]} askFn={askFn} />)

  fireEvent.change(screen.getByLabelText('שאלה על הקורס'), { target: { value: 'מה לומדים?' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'שלח ›' })) })
  expect(await screen.findByText('תשובה 0')).toBeInTheDocument()

  fireEvent.change(screen.getByLabelText('שאלה על הקורס'), { target: { value: 'ומה עם המבחן?' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'שלח ›' })) })
  expect(await screen.findByText('תשובה 2')).toBeInTheDocument()
  expect(askFn.mock.calls[1][0].history).toEqual([
    { role: 'user', content: 'מה לומדים?' },
    { role: 'assistant', content: 'תשובה 0' },
  ])
})

test('no chips while suggestions load — nothing generic is shown in their place', () => {
  render(<CourseAiChat programId="p" course={course} suggestions={null} askFn={jest.fn()} />)
  expect(screen.queryAllByRole('button', { name: /💬/ })).toHaveLength(0)
})

test('a failed request shows a Hebrew error and leaves no half-turn in the history', async () => {
  const askFn = jest.fn().mockRejectedValueOnce(new Error('שליחת השאלה נכשלה. נסה שוב.'))
  render(<CourseAiChat programId="p" course={course} suggestions={[]} askFn={askFn} />)

  fireEvent.change(screen.getByLabelText('שאלה על הקורס'), { target: { value: 'מה לומדים בקורס?' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'שלח ›' })) })

  expect(await screen.findByRole('alert')).toHaveTextContent('שליחת השאלה נכשלה. נסה שוב.')
  askFn.mockImplementationOnce(async (_request: CourseAskRequest, onChunk: (chunk: string) => void) => onChunk('בסדר'))
  fireEvent.change(screen.getByLabelText('שאלה על הקורס'), { target: { value: 'שוב' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'שלח ›' })) })
  expect(await screen.findByText('בסדר')).toBeInTheDocument()
  expect(askFn.mock.calls[1][0].history).toEqual([])
})

test.each([false, true])('insights chips send a neutral grading question (earlier catalog: %s)', async earlier => {
  const result = await courseInsights('BETA', 'test_program_intent_2027', {
    grades: async () => summarizeCourseGrades('BETA', [], { recentTerms: 1, passingGrade: 60 }),
    syllabus: async (course_id, board) => ({
      course_id, board: { ...board, topics_he: ['תנודות 62%'], assessment_he: 'בחינה 73%' },
      live: earlier ? { source_url: 'https://example.invalid/catalog', academic_year: 2025, from_earlier_year: true,
        sections: [{ title: 'תוכן', text: 'תנודות' }], assignments_he: ['עבודה 81%'], links: [], lecturers: [], teaching_method: [] } : null,
      live_unavailable_reason: null,
    }),
  })
  const question = 'איך נקבע הציון בבטא?'
  expect(result.suggestions_he).toContain(question)
  expect(result.suggestions_he.filter(text => text.startsWith('מה לומדים'))).toEqual([
    earlier ? 'מה לומדים בבטא לפי הסילבוס של 2025?' : 'מה לומדים בבטא?',
  ])
  expect(result.suggestions_he.join(' ')).not.toMatch(/62%|73%|81%/)
  const context = { plan_context: { semesters: [] } }
  const before = JSON.stringify(context)
  const originalFetch = global.fetch
  const fetchMock = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    ({ ok: false, status: 503, json: async () => ({}) }) as Response)
  global.fetch = fetchMock
  try {
    render(<CourseAiChat programId="test_program_intent_2027" course={{ ...course, id: 'BETA', name: 'בטא' }}
      suggestions={result.suggestions_he} getStudentContext={() => context} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: new RegExp(question.slice(0, -1)) })) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/ai/course-planner')
    expect(JSON.parse(String(init?.body))).toMatchObject({ message: question, course_id: 'BETA', history: [], plan_context: context.plan_context })
    expect(JSON.stringify(context)).toBe(before)
  } finally {
    global.fetch = originalFetch
  }
})


test('English course chat forwards locale and retains previous turns on a follow-up', async () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  try {
    const askFn=jest.fn(async (request:CourseAskRequest,onChunk:(chunk:string)=>void)=>onChunk(request.history.length ? 'Check the source.' : 'The offering is unknown.'))
    render(<LocaleProvider><CourseAiChat programId="p" course={course} suggestions={['מה לומדים?']} askFn={askFn}/></LocaleProvider>)
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/What will I learn in this course/}))})
    expect(await screen.findByText('The offering is unknown.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Course question'),{target:{value:'How is it assessed?'}})
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Send ›'}))})
    expect(await screen.findByText('Check the source.')).toBeInTheDocument()
    expect(askFn.mock.calls[0][0].locale).toBe('en')
    expect(askFn.mock.calls[1][0]).toEqual(expect.objectContaining({locale:'en',history:[{role:'user',content:'What will I learn in this course?'},{role:'assistant',content:'The offering is unknown.'}]}))
  } finally { localStorage.removeItem(LOCALE_STORAGE_KEY) }
})
