import type { BiddingDraft } from '../../../shared/planner/bidding'
import type { SemesterTerm, TimeSlot } from '../../../shared/planner/schedule'

/** Read-only view of selections from the single mounted weekly timetable. */
export interface BiddingTimetable {
  semesterId: string
  term: SemesterTerm
  source: 'bidit'
  fetchedAt: string
  rows: Array<{
    courseId: string; name: string; groupId: string; group: string;
    kind: string; slots: TimeSlot[]; sourceYear: number | null
  }>
  /** Selected meetings can overlap, including fixed singleton groups. */
  hasClashes: boolean
}

/** No guessed group numbers or out-of-year data; append only missing course/group targets. */
export function timetableImport(draft: BiddingDraft, timetable: BiddingTimetable) {
  const sameTerm = draft.academicYear === timetable.term.year && draft.semester === timetable.term.semester
  const canUseTerm = sameTerm || draft.entries.length === 0
  const existing = new Set(draft.entries.filter(e => e.kind === 'course').map(e => `${e.courseId}\u0000${e.group.trim()}`))
  const additions: Array<{ courseId: string; name: string; group: string }> = []
  const packetMembers = new Map<string, { courseId: string; group: string }>()
  let skippedUnverified = 0
  for (const row of timetable.rows) {
    if (row.sourceYear !== timetable.term.year || !row.slots.length || !row.group.trim() || row.group.length > 100) { skippedUnverified++; continue }
    const key = `${row.courseId}\u0000${row.group.trim()}`
    packetMembers.set(key, { courseId: row.courseId, group: row.group.trim() })
    if (existing.has(key)) continue
    existing.add(key)
    additions.push({ courseId: row.courseId, name: row.name.slice(0, 200), group: row.group.trim() })
  }
  const members = [...packetMembers.values()]
  return { sameTerm, canUseTerm, additions, skippedUnverified, members,
    packetAllowed: canUseTerm && !timetable.hasClashes && skippedUnverified === 0 && members.length > 0 && members.length <= 50 && draft.entries.length < 200,
    allowed: canUseTerm && additions.length > 0 && draft.entries.length + additions.length <= 200 }
}
