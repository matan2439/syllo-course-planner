import { render,screen,fireEvent,waitFor } from '@testing-library/react'
import OfficialExamsPanel from './OfficialExamsPanel'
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
  expect(await screen.findByText(/מרווח של 1 ימים/)).toBeInTheDocument()
  expect(screen.getByRole('grid',{name:'תצוגת בחינות חודשית'})).toBeInTheDocument()
  expect(f).toHaveBeenCalledWith('mechanical_engineering_2027',term,['0542-4123','0542-4220'])
  fireEvent.click(screen.getByRole('button',{name:'מועד ב׳'}))
  expect(screen.getByText(/באותו יום/)).toBeInTheDocument()
  expect(screen.getAllByText(/שעה לא ידועה/)).toHaveLength(2)
})
test('does not show the old semester on tab change or silently reuse its response',async()=>{
  const f=jest.fn().mockResolvedValueOnce(response).mockImplementationOnce(()=>new Promise(()=>{}))
  const {rerender}=render(<OfficialExamsPanel programId="mechanical_engineering_2027" term={term} semesterId="year_3_semester_a" courses={courses} fetchDates={f}/>)
  expect(await screen.findByText(/מרווח של 1 ימים/)).toBeInTheDocument()
  rerender(<OfficialExamsPanel programId="mechanical_engineering_2027" term={{year:2026,semester:2}} semesterId="year_3_semester_b" courses={courses} fetchDates={f}/>)
  expect(screen.queryByText(/מרווח של 1 ימים/)).not.toBeInTheDocument()
  expect(await screen.findByText(/בודק מועדים רשמיים/)).toBeInTheDocument()
  await waitFor(()=>expect(f).toHaveBeenCalledTimes(2))
})
