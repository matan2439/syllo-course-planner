import type { BoardVM } from '../board'

export type DuplicateCoursePlacement = {
  courseId: string
  name: string
  /** Semester ids the course is placed in, in board order, de-duplicated. */
  semesterIds: string[]
  /** Display titles matching semesterIds. */
  semesterTitles: string[]
  /** Total placements, including a repeat inside one semester. */
  placementCount: number
}

/**
 * A year-long (annual) course legitimately occupies both halves of one
 * academic year — that is one placement, not a duplicate. Any other repeat
 * (another year, a third semester, or twice in one semester) is a duplicate.
 */
function isLegitimateAnnualPair(semesterIds: string[], allAnnual: boolean): boolean {
  if (!allAnnual || semesterIds.length !== 2) return false
  const [first, second] = semesterIds.map((id) => /^year_(\d+)_semester_([ab])$/.exec(id))
  return Boolean(first && second && first[1] === second[1] && first[2] !== second[2])
}

/** Courses placed more than once on the board, excluding annual a+b pairs. */
export function duplicateCoursePlacements(board: BoardVM): DuplicateCoursePlacement[] {
  const byCourse = new Map<string, {
    name: string
    semesterIds: string[]
    semesterTitles: string[]
    placementCount: number
    allAnnual: boolean
  }>()
  for (const semester of board.semesters) {
    for (const course of semester.courses) {
      const entry = byCourse.get(course.id) ?? {
        name: course.name, semesterIds: [], semesterTitles: [], placementCount: 0, allAnnual: true,
      }
      entry.placementCount += 1
      entry.allAnnual = entry.allAnnual && course.isAnnual === true
      if (!entry.semesterIds.includes(semester.id)) {
        entry.semesterIds.push(semester.id)
        entry.semesterTitles.push(semester.title)
      }
      byCourse.set(course.id, entry)
    }
  }
  return [...byCourse.entries()]
    .filter(([, entry]) => entry.placementCount > 1 && !isLegitimateAnnualPair(entry.semesterIds, entry.allAnnual))
    .map(([courseId, entry]) => ({
      courseId,
      name: entry.name,
      semesterIds: entry.semesterIds,
      semesterTitles: entry.semesterTitles,
      placementCount: entry.placementCount,
    }))
}

/** The clear Hebrew warning shown for one duplicated course. */
export function duplicateCourseWarningHe(duplicate: DuplicateCoursePlacement): string {
  const where = duplicate.semesterTitles.join(' וגם ב')
  return `אזהרה: הקורס ״${duplicate.name}״ (${duplicate.courseId}) מופיע יותר מפעם אחת על הלוח — ב${where}. ` +
    'הוא נספר פעם אחת בלבד במכסת השעות; הסירו את אחד השיבוצים.'
}
