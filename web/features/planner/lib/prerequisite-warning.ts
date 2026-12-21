import type {
  PrerequisiteExpressionVM, PrerequisiteStatusVM, RepositoryPrerequisite,
} from '../../../lib/repository'

/** The verified prerequisite facts for one course, as the repository VM carries them. */
export interface CoursePrerequisiteInfo {
  status: PrerequisiteStatusVM
  prerequisites: readonly RepositoryPrerequisite[]
  expression?: PrerequisiteExpressionVM | null
}

export interface MissingPrerequisites {
  courseId: string
  semesterId: string
  /**
   * The ways the requirement could still be met: taking every course of ANY
   * one way satisfies it. One way = a plain missing list; several ways = an
   * OR the student can choose between. Never empty.
   */
  ways: RepositoryPrerequisite[][]
}

const semesterRank = (id: string): number | null => {
  const m = /^year_(\d+)_semester_([ab])$/.exec(id)
  return m ? Number(m[1]) * 2 + (m[2] === 'b' ? 1 : 0) : null
}

/** Course ids placed in a semester strictly earlier than the target. */
function placedEarlier(
  semesters: readonly { semesterId: string; courseIds: readonly string[] }[],
  targetSemesterId: string,
): Set<string> {
  const targetRank = semesterRank(targetSemesterId)
  const targetIndex = semesters.findIndex((s) => s.semesterId === targetSemesterId)
  const earlier = new Set<string>()
  semesters.forEach((semester, index) => {
    const rank = semesterRank(semester.semesterId)
    const isEarlier = targetRank !== null && rank !== null
      ? rank < targetRank
      : targetIndex >= 0 && index < targetIndex
    if (isEarlier) for (const id of semester.courseIds) earlier.add(id)
  })
  return earlier
}

/** Every minimal set of still-missing courses whose completion satisfies `expr`. */
function waysToSatisfy(
  expr: PrerequisiteExpressionVM,
  satisfied: ReadonlySet<string>,
): RepositoryPrerequisite[][] {
  if ('course' in expr) {
    return satisfied.has(expr.course.id) ? [[]] : [[expr.course]]
  }
  if ('any' in expr) {
    const ways = expr.any.flatMap((child) => waysToSatisfy(child, satisfied))
    return ways.some((way) => way.length === 0) ? [[]] : ways
  }
  let ways: RepositoryPrerequisite[][] = [[]]
  for (const child of expr.all) {
    const childWays = waysToSatisfy(child, satisfied)
    ways = ways.flatMap((way) => childWays.map((childWay) => {
      const seen = new Set(way.map((p) => p.id))
      return [...way, ...childWay.filter((p) => !seen.has(p.id))]
    }))
  }
  return ways
}

/** Drop duplicate ways and any way that strictly contains another. */
function minimalWays(ways: RepositoryPrerequisite[][]): RepositoryPrerequisite[][] {
  const unique = [...new Map(ways.map((way) => [way.map((p) => p.id).sort().join(','), way])).values()]
  return unique.filter((way) => !unique.some((other) =>
    other.length < way.length && other.every((p) => way.some((q) => q.id === p.id))))
}

/**
 * The prerequisite warning for adding `courseId` to `targetSemesterId` by
 * hand, or null when there is nothing verified to warn about.
 *
 * Only a 'verified' prerequisite answer can warn: 'unknown' (no verified
 * data) and 'verified_none' never do — unknown is not missing. A prerequisite
 * counts as met when it sits on the board in an earlier semester, or the
 * student already completed it or is currently taking it. The same semester
 * does not count: the prerequisite must come first.
 */
export function missingPrerequisitesForAdd(input: {
  courseId: string
  info: CoursePrerequisiteInfo | null | undefined
  targetSemesterId: string
  semesters: readonly { semesterId: string; courseIds: readonly string[] }[]
  completedCourseIds?: readonly string[]
  currentlyTakingCourseIds?: readonly string[]
}): MissingPrerequisites | null {
  const { courseId, info, targetSemesterId, semesters } = input
  if (!info || info.status !== 'verified') return null
  const expression = info.expression
    ?? (info.prerequisites.length
      ? { all: info.prerequisites.map((course) => ({ course })) }
      : null)
  if (!expression) return null
  const satisfied = placedEarlier(semesters, targetSemesterId)
  for (const id of input.completedCourseIds ?? []) satisfied.add(id)
  for (const id of input.currentlyTakingCourseIds ?? []) satisfied.add(id)
  const ways = minimalWays(waysToSatisfy(expression, satisfied))
  if (!ways.length || ways.some((way) => way.length === 0)) return null
  return { courseId, semesterId: targetSemesterId, ways }
}
