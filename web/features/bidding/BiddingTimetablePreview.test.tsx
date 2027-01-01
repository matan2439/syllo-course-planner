import { fireEvent, render, screen, within } from '@testing-library/react'
import BiddingTimetablePreview from './BiddingTimetablePreview'
import { timetableImport, type BiddingTimetable } from './timetable-import'
import { createEmptyBiddingDraft } from '../../../shared/planner/bidding'

let mockLocale: 'he' | 'en' = 'he'
jest.mock('../locale/LocaleProvider', () => ({
  useLocale: () => ({ locale: mockLocale, dir: mockLocale === 'en' ? 'ltr' : 'rtl',
    t: (he: string, en: string) => mockLocale === 'en' ? en : he }),
}))

test('selected group list and grid relocalize without changing source import names', () => {
  const row = { courseId: '0542-1800', name: 'מבוא להנדסה מכנית', groupId: '01', group: 'A',
    kind: 'הרצאה', slots: [{ day: 'ג', start: '13:00', end: '15:00' }], sourceYear: 2026 }
  const unknown = { ...row, courseId: '9999-9999', name: 'שם קורס ללא תרגום', groupId: '02' }
  const timetable: BiddingTimetable = { semesterId: 'year_1_semester_a',
    term: { year: 2026, semester: 1 }, source: 'bidit', fetchedAt: '2026-12-31T00:00:00Z',
    rows: [row, unknown], hasClashes: false }
  const draft = createEmptyBiddingDraft(2026)
  const onImport = jest.fn()
  const props = { timetable, draft, onImport, onImportPacket: jest.fn() }
  mockLocale = 'he'
  const view = render(<BiddingTimetablePreview {...props} />)
  expect(within(screen.getByRole('list', { name: 'קבוצות שנבחרו במערכת' })).getByText(row.name)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'הצגת לוח שעות שבועי' }))
  expect(screen.getByRole('gridcell', { name: /מבוא להנדסה מכנית/ })).toBeInTheDocument()
  mockLocale = 'en'
  view.rerender(<BiddingTimetablePreview {...props} />)
  const selected = within(screen.getByRole('list', { name: 'Selected timetable groups' }))
  expect(selected.getByText('Introduction to Mechanical Engineering')).toBeInTheDocument()
  expect(selected.queryByText(row.name)).not.toBeInTheDocument()
  expect(selected.getByText('Course 9999-9999')).toBeInTheDocument()
  expect(selected.getByText('Original name:')).toBeInTheDocument()
  expect(selected.getByText(unknown.name)).toHaveAttribute('dir', 'rtl')
  expect(screen.getByRole('gridcell', { name: /Introduction to Mechanical Engineering/ })).toBeInTheDocument()
  expect(screen.getByRole('gridcell', { name: /Course 9999-9999/ })).toBeInTheDocument()
  expect(timetableImport(draft, timetable).additions).toEqual([
    { courseId: row.courseId, name: row.name, group: row.group },
    { courseId: unknown.courseId, name: unknown.name, group: unknown.group },
  ])
  expect(onImport).not.toHaveBeenCalled()
  mockLocale = 'he'
  view.rerender(<BiddingTimetablePreview {...props} />)
  expect(within(screen.getByRole('list', { name: 'קבוצות שנבחרו במערכת' })).getByText(row.name)).toBeInTheDocument()
  expect(screen.queryByText('Original name:')).not.toBeInTheDocument()
})
