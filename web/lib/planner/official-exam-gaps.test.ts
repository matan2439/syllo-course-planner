import { officialExamStartMinute, officialExamStartGapMinutes, formatOfficialStartGap } from './official-exam-gaps'

const minute = (date: string, start: string | null) => officialExamStartMinute({date,start})

test('actual elapsed hours handle Israel DST, not browser timezone or date-only subtraction', ()=>{
  expect(officialExamStartGapMinutes(minute('2026-03-26','09:00'), minute('2026-03-27','09:00'))).toBe(23*60)
  expect(officialExamStartGapMinutes(minute('2026-10-24','09:00'), minute('2026-10-25','09:00'))).toBe(25*60)
})

test('missing or ambiguous/skipped official wall times are unknown, not invented', ()=>{
  expect(minute('2026-03-27','02:30')).toBeNull()
  expect(minute('2026-10-25','01:30')).toBeNull()
  expect(officialExamStartGapMinutes(minute('2026-03-26',null), minute('2026-03-27','09:00'))).toBeNull()
  expect(formatOfficialStartGap(null,'en')).toEqual('Start-to-start interval unknown')
})

test('separate start interval preserves zero, minute precision, and order independence', ()=>{
  const a=minute('2027-02-07','09:00')
  const b=minute('2027-02-07','09:01')
  expect(officialExamStartGapMinutes(a,a)).toBe(0)
  expect(officialExamStartGapMinutes(b,a)).toBe(1)
  expect(formatOfficialStartGap(0,'en')).toBe('0 minutes start to start')
  expect(formatOfficialStartGap(1,'en')).toBe('1 minute start to start')
  expect(formatOfficialStartGap(61,'he')).toBe('שעה אחת ו־דקה אחת בין זמני ההתחלה')
})
