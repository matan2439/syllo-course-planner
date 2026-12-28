import { render,screen,fireEvent,waitFor } from '@testing-library/react'
import WeeklyScheduleDrawer from './WeeklyScheduleDrawer'
import {fetchOfficialExamDates} from '../../../lib/planner/official-exams-client'
import type {SemesterTerm,ScheduleGroupsResponse} from '../../../../shared/planner/schedule'

jest.mock('../../../lib/planner/official-exams-client',()=>({fetchOfficialExamDates:jest.fn()}))
const mockDates=fetchOfficialExamDates as jest.Mock
test('weekly timetable watches its active semester and shows only the corresponding official exam course',async()=>{
  mockDates.mockImplementation(async (_program:string,term:SemesterTerm,ids:string[])=>({
    institution:'tau',...term,checkedAt:new Date().toISOString(),courses:ids.map(courseId=>({
      courseId,status:'published',sourceUrl:'https://ims.tau.ac.il/tal/kr/search_l.aspx',
      exams:[{courseId,groupIds:['01'],kind:'a',date:`${term.year+1}-02-08`,start:'09:00',sourceUrls:['https://ims.tau.ac.il/tal/kr/Bhina_L.aspx']}],
    }))
  }))
  const groups = jest.fn(async(ids:string[],semester:1|2):Promise<ScheduleGroupsResponse>=>({source:'bidit',semester,fetchedAt:new Date().toISOString(),courses:ids.map(courseId=>({courseId,nameHe:courseId==='0542-4220'?'תנודות':'מעבר חום',cYear:new Date().getFullYear(),found:true,incompleteData:false,groups:[]}))}))
  render(<WeeklyScheduleDrawer programId="mechanical_engineering_2027" currentDegreeYear={3}
    semesterDestinations={[{id:'year_3_semester_a',label:'א'},{id:'year_3_semester_b',label:'ב'}]}
    semesterCourses={[{semesterId:'year_3_semester_a',courseIds:['0542-4220']},{semesterId:'year_3_semester_b',courseIds:['0542-4123']}]}
    fetchScheduleGroupsFn={groups}/>)
  // Force first tab irrespective of current date, then switch to the second.
  fireEvent.click(screen.getAllByRole('tab')[0])
  await waitFor(()=>expect(mockDates).toHaveBeenLastCalledWith('mechanical_engineering_2027',expect.objectContaining({semester:1}),['0542-4220']))
  const panel=screen.getByRole('region',{name:'לוח בחינות רשמי'})
  await waitFor(()=>expect(panel).toHaveTextContent('תנודות'))
  fireEvent.click(screen.getAllByRole('tab')[1])
  await waitFor(()=>expect(mockDates).toHaveBeenLastCalledWith('mechanical_engineering_2027',expect.objectContaining({semester:2}),['0542-4123']))
  await waitFor(()=>expect(panel).toHaveTextContent('מעבר חום'))
  expect(panel).not.toHaveTextContent('תנודות')
})
