import { render,screen,fireEvent,waitFor,within,act } from '@testing-library/react'
import OfficialExamsPanel, { OfficialExamCalendar, officialExamBoardView, useOfficialExamView, type OfficialExamView } from './OfficialExamsPanel'
import { LocaleProvider, LOCALE_STORAGE_KEY } from '../../locale/LocaleProvider'
import type { OfficialExamResponse } from '../../../../shared/planner/official-exams'
const courses=[{courseId:'0542-4220',name:'תנודות'},{courseId:'0542-4123',name:'מעבר חום'}]
const term={year:2026,semester:1 as const}
const response:OfficialExamResponse={institution:'tau',...term,checkedAt:'2026-12-28T09:00:00Z',courses:courses.map((c,i)=>({
  courseId:c.courseId,sourceUrl:'https://ims.tau.ac.il/tal/kr/search_l.aspx?year=2026',status:'published',
  exams:[{courseId:c.courseId,groupIds:['01'],kind:'a',date:i?'2027-02-09':'2027-02-08',start:'09:00',sourceUrls:['https://ims.tau.ac.il/tal/kr/Bhina_L.aspx']},
    {courseId:c.courseId,groupIds:['01'],kind:'b',date:'2027-03-05',start:null,sourceUrls:['https://ims.tau.ac.il/tal/kr/Bhina_L.aspx']}],
}))}
test('shows official calendar with round-specific dates and gaps automatically, not as manual entries', async()=>{
  const f=jest.fn().mockResolvedValue(response)
  render(<OfficialExamsPanel programId="mechanical_engineering_2027" term={term} semesterId="year_3_semester_a" courses={courses} fetchDates={f}/>)
  expect(await screen.findByText(/יום אחד בין התאריכים/)).toBeInTheDocument()
  expect(screen.getByRole('grid',{name:'תצוגת בחינות חודשית'})).toBeInTheDocument()
  expect(f).toHaveBeenCalledWith('mechanical_engineering_2027',term,['0542-4123','0542-4220'])
  fireEvent.click(screen.getByRole('button',{name:'מועד ב׳'}))
  expect(screen.getByText(/באותו יום/)).toBeInTheDocument()
  expect(screen.getByText('מרווח בין זמני ההתחלה אינו ידוע')).toBeInTheDocument()
  expect(screen.getAllByText(/שעה לא ידועה/)).toHaveLength(2)
})
test('does not show the old semester on tab change or silently reuse its response',async()=>{
  const f=jest.fn().mockResolvedValueOnce(response).mockImplementationOnce(()=>new Promise(()=>{}))
  const {rerender}=render(<OfficialExamsPanel programId="mechanical_engineering_2027" term={term} semesterId="year_3_semester_a" courses={courses} fetchDates={f}/>)
  expect(await screen.findByText(/יום אחד בין התאריכים/)).toBeInTheDocument()
  rerender(<OfficialExamsPanel programId="mechanical_engineering_2027" term={{year:2026,semester:2}} semesterId="year_3_semester_b" courses={courses} fetchDates={f}/>)
  expect(screen.queryByText(/יום אחד בין התאריכים/)).not.toBeInTheDocument()
  expect(screen.queryByText('24 שעות בין זמני ההתחלה')).not.toBeInTheDocument()
  expect(await screen.findByText(/בודק מועדים רשמיים/)).toBeInTheDocument()
  await waitFor(()=>expect(f).toHaveBeenCalledTimes(2))
})

function timedResponse(firstStart: string | null, secondStart: string | null, firstDate = '2027-02-07', secondDate = '2027-02-08'): OfficialExamResponse {
  return {...response, courses: response.courses.map((row, i)=>({
    ...row, exams: [{...row.exams[0], date: i ? secondDate : firstDate, start: i ? secondStart : firstStart}],
  }))}
}
function timedPanel(data: OfficialExamResponse) {
  return <OfficialExamsPanel programId="mechanical_engineering_2027" term={term} semesterId="year_3_semester_a" courses={courses} fetchDates={jest.fn().mockResolvedValue(data)} />
}

test.each([
  ['14:00', '09:00', '19 שעות בין זמני ההתחלה'],
  ['09:00', '09:00', '24 שעות בין זמני ההתחלה'],
  ['08:00', '09:00', '25 שעות בין זמני ההתחלה'],
  ['14:30', '09:00', '18 שעות ו־30 דקות בין זמני ההתחלה'],
  [null, '09:00', 'מרווח בין זמני ההתחלה אינו ידוע'],
])('separates the calendar-day warning from published starts %s → %s', async (first, second, expected)=>{
  render(timedPanel(timedResponse(first, second)))
  expect(await screen.findByText(expected)).toBeInTheDocument()
  expect(screen.getByText(/יום אחד בין התאריכים/)).toBeInTheDocument()
})

test('same-day comparison reports minutes rather than treating zero calendar days as simultaneous', async()=>{
  render(timedPanel(timedResponse('09:00', '09:45', '2027-02-07', '2027-02-07')))
  expect(await screen.findByText('45 דקות בין זמני ההתחלה')).toBeInTheDocument()
  expect(screen.getByText(/באותו יום/)).toBeInTheDocument()
})

test('all-sittings view never compares alternatives of the same course', async()=>{
  const oneCourse = {...response, courses:[{...response.courses[0], exams:[
    {...response.courses[0].exams[0], date:'2027-02-07', start:'14:00'},
    {...response.courses[0].exams[1], date:'2027-02-08', start:'09:00'},
  ]}]}
  render(<OfficialExamsPanel programId="mechanical_engineering_2027" term={term} semesterId="year_3_semester_a" courses={[courses[0]]} fetchDates={jest.fn().mockResolvedValue(oneCourse)} />)
  await screen.findByRole('button',{name:'כל המועדים'})
  fireEvent.click(screen.getByRole('button',{name:'כל המועדים'}))
  expect(screen.queryByText(/בין זמני ההתחלה/)).not.toBeInTheDocument()
  expect(screen.queryByText(/בין התאריכים/)).not.toBeInTheDocument()
})

test('start interval stays localized in an English LTR UI', async()=>{
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  try {
    render(<LocaleProvider>{timedPanel(timedResponse('14:00', '09:00'))}</LocaleProvider>)
    expect(await screen.findByText('19 hours start to start')).toBeInTheDocument()
    expect(screen.getByText(/1 day between dates/)).toBeInTheDocument()
    expect(document.documentElement.dir).toBe('ltr')
  } finally {
    localStorage.removeItem(LOCALE_STORAGE_KEY)
    document.documentElement.dir = 'rtl'
  }
})

test('alternative groups stay identifiable when their exact intervals differ', async()=>{
  const data = timedResponse('14:00', '09:00')
  const first = data.courses[0].exams[0]
  data.courses[0].exams.push({...first, groupIds:['02'], start:'08:00'})
  render(timedPanel(data))
  const interval19 = await screen.findByText('19 שעות בין זמני ההתחלה')
  const interval25 = await screen.findByText('25 שעות בין זמני ההתחלה')
  expect(interval19.closest('[role=status]')).toHaveTextContent('קבוצות 01')
  expect(interval25.closest('[role=status]')).toHaveTextContent('קבוצות 02')
  expect(screen.getAllByText(/בין זמני ההתחלה/)).toHaveLength(2)
})

test('round switching recalculates the two published times instead of carrying an old gap', async()=>{
  const data=timedResponse('14:00','09:00')
  data.courses.forEach((row,i)=>row.exams.push({...row.exams[0],kind:'b',date:i?'2027-03-05':'2027-03-04'}))
  render(timedPanel(data))
  expect(await screen.findByText('19 שעות בין זמני ההתחלה')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'מועד ב׳'}))
  expect(screen.getByText('19 שעות בין זמני ההתחלה')).toBeInTheDocument()
  expect(screen.queryByText('24 שעות בין זמני ההתחלה')).not.toBeInTheDocument()
})

test('two read-only calendar presenters share one query, board-only bidding dates and refresh', async()=>{
  const extra = {courseId:'0542-1510',name:'Exploratory course'}
  const allCourses = [...courses, extra]
  const extraResponse: OfficialExamResponse = {...response,courses:[...response.courses,{
    courseId:extra.courseId,sourceUrl:'https://ims.tau.ac.il/tal/kr/search_l.aspx?year=2026',status:'not_published',exams:[],
  }]}
  const f = jest.fn().mockResolvedValue(extraResponse)
  function Linked({ bidding }: { bidding: boolean }) {
    const view=useOfficialExamView({programId:'mechanical_engineering_2027',term,semesterId:'year_3_semester_a',
      courses:allCourses,fetchDates:f})
    return <><div aria-label="weekly" hidden={bidding}><OfficialExamCalendar view={view}/></div>
      <div aria-label="bidding" hidden={!bidding}><OfficialExamCalendar view={officialExamBoardView(view,courses.map(c=>c.courseId))} showCalendar={false}/></div></>
  }
  const {rerender}=render(<Linked bidding={false}/>)
  const weekly=within(screen.getByLabelText('weekly'))
  expect(await weekly.findByText(/יום אחד בין התאריכים/)).toBeInTheDocument()
  expect(weekly.getByText(/1 קורסים עם מידע חסר/)).toBeInTheDocument()
  rerender(<Linked bidding/>)
  const bidding=within(screen.getByLabelText('bidding'))
  expect(bidding.getByText(/יום אחד בין התאריכים/)).toBeInTheDocument()
  expect(bidding.queryByText(/קורסים עם מידע חסר/)).toBeNull()
  expect(bidding.queryByRole('grid')).toBeNull()
  expect(f).toHaveBeenCalledTimes(1)
  fireEvent.click(bidding.getByRole('button',{name:'רענון מועדים'}))
  await waitFor(()=>expect(f).toHaveBeenCalledTimes(2))
  expect(await bidding.findByText(/יום אחד בין התאריכים/)).toBeInTheDocument()
})

test('shared query rejects late responses and same-term owner-scope changes', async()=>{
  let oldResolve!: (value: OfficialExamResponse)=>void
  let newResolve!: (value: OfficialExamResponse)=>void
  const f=jest.fn().mockImplementationOnce(()=>new Promise(resolve=>{oldResolve=resolve}))
    .mockImplementationOnce(()=>new Promise(resolve=>{newResolve=resolve}))
  function Linked({ scope }: { scope: string }) {
    const view=useOfficialExamView({programId:'mechanical_engineering_2027',term,semesterId:'year_3_semester_a',
      courses,fetchDates:f,scopeIdentity:scope})
    return <OfficialExamCalendar view={view}/>
  }
  const {rerender}=render(<Linked scope="guest"/>)
  rerender(<Linked scope="new-owner:1"/>)
  await waitFor(()=>expect(f).toHaveBeenCalledTimes(2))
  await act(async()=>oldResolve(response))
  expect(screen.queryByText(/יום אחד בין התאריכים/)).toBeNull()
  expect(screen.getByText(/בודק מועדים רשמיים/)).toBeInTheDocument()
  await act(async()=>newResolve(timedResponse('14:00','09:00')))
  expect(await screen.findByText('19 שעות בין זמני ההתחלה')).toBeInTheDocument()
})

test('placeholder-only board stays unqueryable even when an exploratory course has official dates', ()=>{
  const extra = courses[0]
  const placeholder = {courseId:'unfilled-elective',name:'Elective placeholder'}
  const view: OfficialExamView = {programId:'mechanical_engineering_2027',term,semesterId:'year_3_semester_a',
    courses:[placeholder,extra],status:'ready',data:{...response,courses:[response.courses[0]]},refresh:jest.fn()}
  const board = officialExamBoardView(view,[placeholder.courseId])
  expect(board.status).toBe('empty')
  expect(board.courses).toEqual([placeholder])
  expect(board.data).toBeNull()
  expect(officialExamBoardView(view,[]).courses).toEqual([])
})
