import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { BiddingPanel } from './BiddingPanel'
import { createEmptyBiddingDraft, type BiddingDraft } from '../../../shared/planner/bidding'
import type { BiddingTimetable } from './timetable-import'
const change = jest.fn()
const timetable: BiddingTimetable = { semesterId: 'year_1_semester_a', term: { year: 2026, semester: 1 }, source: 'bidit', fetchedAt: '2026-09-01', hasClashes: false, rows: [{ courseId: 'C1', name: 'חדו״א', kind: 'שיעור', groupId: '1', group: '01', sourceYear: 2026, slots: [{ day: 'א', start: '08:00', end: '10:00' }] }] }
function Harness() {
  const [draft, setDraft] = useState<BiddingDraft>({ ...createEmptyBiddingDraft(2026), budget: 50, rulesConfirmed: true })
  return <BiddingPanel programId="mechanical_engineering_2027" timetable={timetable} courseOptions={[{ id: 'C1', name: 'חדו״א' }]} draft={draft} onChange={v => { change(v); setDraft(v) }} loadHistory={async () => ({ summaries: [], minimumContributors: 5, generatedAt: '' })} onShare={async () => {}} />
}
test('prepares a packet with selected members but needs the official identifier before export', () => {
  render(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'יצירת טיוטת מנה מהקבוצות' }))
  expect(change.mock.calls.at(-1)?.[0].entries[0]).toMatchObject({ kind: 'bundle', group: '', members: [{ courseId: 'C1', group: '01' }] })
  expect(screen.getByRole('button', { name: 'העתקת טיוטה להזנה ידנית' })).toBeDisabled()
  fireEvent.change(within(screen.getByRole('group', { name: '1. מנה 1' })).getByLabelText('קבוצה/מזהה מנה'), { target: { value: 'M-01' } })
  expect(screen.getByRole('button', { name: 'העתקת טיוטה להזנה ידנית' })).toBeEnabled()
})
