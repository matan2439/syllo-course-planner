import { useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import WeeklyScheduleDrawer from '../schedule/components/WeeklyScheduleDrawer'
import { BiddingPanel } from './BiddingPanel'
import { createEmptyBiddingDraft, type BiddingDraft } from '../../../shared/planner/bidding'
import { defaultTermMapping, type ScheduleGroupsResponse } from '../../../shared/planner/schedule'
import type { BiddingTimetable } from './timetable-import'

const destinations = [{ id: 'year_3_semester_a', label: 'שנה ג׳ סמסטר א׳' }, { id: 'year_3_semester_b', label: 'שנה ג׳ סמסטר ב׳' }]
const semesters = [{ semesterId: destinations[0].id, courseIds: ['0542-1000', '0542-1001'] }, { semesterId: destinations[1].id, courseIds: ['0542-2000'] }]
const year = defaultTermMapping(destinations.map(d => d.id), new Date())[destinations[0].id].year
const group = (id: string, day = 'א') => ({ groupId: id, havura: id, kind: 'ראשית', teachingMode: 'שיעור', lecturer: null, room: null, slots: [{ day, start: '10:00', end: '12:00' }] })
const response: ScheduleGroupsResponse = { semester: 1, source: 'bidit', fetchedAt: '2026-10-01', courses: [{ courseId: '0542-1000', nameHe: 'קורס בחירה', cYear: year, found: true, incompleteData: false, groups: [group('01'), group('02','ב')] }, { courseId: '0542-1001', nameHe: 'קורס משנתון קודם', cYear: year - 1, found: true, incompleteData: false, groups: [group('03', 'ג')] }] }
const pendingSecond = new Promise<ScheduleGroupsResponse>(() => {})
const fetchGroups = jest.fn(async (_ids: string[], term: number) => term === 1 ? response : pendingSecond)
const onChange = jest.fn()
const original = { id: 'original', label: 'בחירה קודמת', kind: 'course' as const, courseId: '0542-1000', group: '01', points: 17, priority: 4, outcome: 'accepted' as const, members: [], effectivePoints: 19 }
const base = (): BiddingDraft => ({ ...createEmptyBiddingDraft(year), budget: 50, rulesConfirmed: true, entries: [original] })
function Harness({ initial = base() }: { initial?: BiddingDraft }) {
  const [draft, setDraft] = useState(initial)
  const [timetable, setTimetable] = useState<BiddingTimetable | null>(null)
  return <><section aria-label="weekly"><WeeklyScheduleDrawer programId="mechanical_engineering_2027" semesterDestinations={destinations} semesterCourses={semesters} fetchScheduleGroupsFn={fetchGroups} onBiddingTimetableChange={setTimetable} /></section>
    <BiddingPanel programId="mechanical_engineering_2027" timetable={timetable} onOpenTimetable={() => {}} courseOptions={[]} draft={draft} onChange={v => { onChange(v); setDraft(v) }} loadHistory={async () => ({ summaries: [], generatedAt: '', minimumContributors: 5 })} onShare={async () => {}} />
  </>
}
beforeEach(() => { window.localStorage.clear(); jest.clearAllMocks() })

test('RTL selected group and timetable grid reach bidding only on explicit append; preserve original bid, result and priority', async () => {
  render(<Harness />)
  const weekly = screen.getByRole('region', { name: 'weekly' })
  fireEvent.click(await within(weekly).findByRole('radio', { name: /קורס בחירה.*קבוצה 02/ }))
  const bidding = screen.getByRole('region', { name: 'מערכת השעות לבידינג' })
  await waitFor(() => expect(within(bidding).getByRole('button', { name: 'הוספת 1 קבוצות חסרות לטיוטה' })).toBeEnabled())
  expect(within(bidding).getByText(/שנת המקור אינה תואמת/)).toBeInTheDocument()
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(within(bidding).getByText('הצגת לוח שעות שבועי'))
  expect(within(bidding).getByRole('gridcell', { name: /קורס בחירה.*10:00/ })).toBeInTheDocument()
  fireEvent.click(within(bidding).getByRole('button', { name: 'הוספת 1 קבוצות חסרות לטיוטה' }))
  expect(onChange.mock.calls.at(-1)?.[0].entries).toEqual([original, expect.objectContaining({ courseId: '0542-1000', group: '02', points: 5, priority: 5, outcome: 'pending' })])
  expect(within(bidding).getByRole('button', { name: 'הוספת 0 קבוצות חסרות לטיוטה' })).toBeDisabled()
  expect(screen.getByText('הקצאה התחלתית: 22 / 50 · יתרה: 28')).toBeInTheDocument()
  fireEvent.click(within(weekly).getByRole('tab', { name: /סמסטר ב/ }))
  await waitFor(() => expect(within(bidding).queryByRole('button', { name: /קבוצות חסרות לטיוטה/ })).toBeNull())
  expect(onChange).toHaveBeenCalledTimes(1)
})

test('empty draft adopts current term only via explicit import and clears rule confirmation', async () => {
  render(<Harness initial={{ ...createEmptyBiddingDraft(year - 1), budget: 50, rulesConfirmed: true }} />)
  fireEvent.click(await within(screen.getByRole('region', { name: 'weekly' })).findByRole('radio', { name: /קורס בחירה.*קבוצה 02/ }))
  const preview = screen.getByRole('region', { name: 'מערכת השעות לבידינג' })
  fireEvent.click(await within(preview).findByRole('button', { name: 'שימוש בסמסטר המוצג והוספת קבוצות' }))
  expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({ academicYear: year, semester: 1, rulesConfirmed: false, entries: [expect.objectContaining({ group: '02' })] })
  expect(screen.getByRole('button', { name: 'העתקת טיוטה להזנה ידנית' })).toBeDisabled()
})
