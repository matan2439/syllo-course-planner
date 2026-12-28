import { createEmptyBiddingDraft } from '../../../shared/planner/bidding'
import { timetableImport, type BiddingTimetable } from './timetable-import'
const draft = { ...createEmptyBiddingDraft(2026), entries: [{ id: 'existing', label: 'Original', kind: 'course' as const, courseId: 'A', group: '01', points: 15, priority: 4, outcome: 'accepted' as const, members: [] }] }
const row = { courseId: 'A', name: 'Course A', groupId: '1', group: '01', kind: 'lecture', sourceYear: 2026, slots: [{ day: 'א', start: '08:00', end: '10:00' }] }
const week: BiddingTimetable = { semesterId: 'year_3_semester_a', term: { year: 2026, semester: 1 }, source: 'bidit', fetchedAt: '2026-10-01', rows: [row, { ...row, courseId: 'B' }, { ...row, courseId: 'B', groupId: '2', kind: 'tutorial' }, { ...row, courseId: 'C', sourceYear: 2025 }, { ...row, courseId: 'D', sourceYear: null }, { ...row, courseId: 'E', slots: [] }], hasClashes: true }

test('deduplicates only new course/group targets, excludes unknown/stale source years and preserves prior entries', () => {
  expect(timetableImport(draft, week)).toMatchObject({ allowed: true, sameTerm: true, additions: [{ courseId: 'B', name: 'Course A', group: '01' }], skippedUnverified: 3 })
  expect(draft.entries[0]).toMatchObject({ id: 'existing', priority: 4, points: 15, outcome: 'accepted' })
})
test('different term cannot silently replace existing choices; an empty draft can explicitly adopt it', () => {
  const otherTerm = { ...week, term: { ...week.term, semester: 2 as const } }
  expect(timetableImport(draft, otherTerm)).toMatchObject({ allowed: false, canUseTerm: false })
  expect(timetableImport(createEmptyBiddingDraft(2026), otherTerm)).toMatchObject({ allowed: true, sameTerm: false })
})

test('packet preparation deduplicates verified members and never treats stale or clashing groups as a complete packet', () => {
  expect(timetableImport(draft, week).packetAllowed).toBe(false)
  const ready = { ...week, hasClashes: false, rows: [row, { ...row, courseId: 'B' }, { ...row, courseId: 'B', groupId: '2' }] }
  expect(timetableImport(draft, ready)).toMatchObject({ packetAllowed: true, members: [{ courseId: 'A', group: '01' }, { courseId: 'B', group: '01' }] })
})
