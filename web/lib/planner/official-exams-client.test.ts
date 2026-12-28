import { fetchOfficialExamDates } from './official-exams-client'
const term={year:2026,semester:1 as const}
const source='https://ims.tau.ac.il/tal/kr/search_l.aspx?course_num=05424220&year=2026'
const data={institution:'tau',...term,checkedAt:'2026-12-28T09:00:00Z',courses:[{courseId:'0542-4220',sourceUrl:source,status:'not_published',exams:[]}]}
const reply=(body:unknown)=>jest.fn(async()=>({ok:true,json:async()=>body})) as any
test('requests the actual program term, checks exact course set',async()=>{
 const f=reply(data)
 expect(await fetchOfficialExamDates('mechanical_engineering_2027',term,['0542-4220'],f)).toEqual(data)
 expect(f.mock.calls[0][0]).toContain('year=2026&semester=1&courses=0542-4220')
 await expect(fetchOfficialExamDates('mechanical_engineering_2027',term,['0542-4220'],reply({...data,semester:2}))).rejects.toThrow('EXAM_SCOPE_MISMATCH')
 await expect(fetchOfficialExamDates('mechanical_engineering_2027',term,['0542-4123'],reply(data))).rejects.toThrow('EXAM_SCOPE_MISMATCH')
})

test('foreign school exam requests cannot reuse a TAU response even for identical course numbers', async()=>{
 const f=reply(data)
 for(const program of ['alpha:engineering_2027','beta:engineering_2027']) {
   await expect(fetchOfficialExamDates(program,term,['0542-4220'],f)).rejects.toThrow('EXAMS_UNAVAILABLE')
   await expect(fetchOfficialExamDates(program,term,[],f)).rejects.toThrow('EXAMS_UNAVAILABLE')
 }
 expect(f).not.toHaveBeenCalled()
})
