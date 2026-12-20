/**
 * UI VIEW-MODEL layer (web) — maps the canonical BoardModel (shared/planner)
 * to the existing presentational BoardVM (lib/board.ts), so the read-only
 * native board reuses SemesterColumn/CourseCard without duplicating schemas.
 *
 * Fields NOT carried by the canonical board contract (difficulty, syllabus,
 * per-course warnings, semester totals/averages/warnings) are intentionally
 * deferred (null/[]/false) in Slice 1 per decision D1 — shared/planner is not
 * enlarged speculatively to approximate legacy-card parity.
 *
 * Direct module imports (not the shared barrel): model.ts is pure TS (no zod),
 * so this view-model pulls no runtime schema code into the client bundle.
 */
import { SEMESTER_ORDER, GENERAL_ELECTIVE_CATEGORY_ID, type BoardVM } from '../board'
import { fromHalfHours, isAnnualCourse } from '../../../shared/planner/model'
import type { BoardModel } from '../../../shared/planner/model'
import { duplicateCoursePlacements, duplicateCourseWarningHe } from './duplicate-courses'

const YEAR_HE: Record<string, string> = {
  '1': 'א׳', '2': 'ב׳', '3': 'ג׳', '4': 'ד׳', '5': 'ה׳', '6': 'ו׳',
}
const SEMESTER_HE: Record<string, string> = { a: 'א׳', b: 'ב׳' }

/**
 * Program-agnostic Hebrew title derived from a canonical semester id
 * (e.g. "year_3_semester_a" → "שנה ג׳ — סמסטר א׳"). Falls back to the raw id
 * for any shape it does not recognize — no hard-coded program specifics.
 */
export function semesterTitleHe(semesterId: string): string {
  const m = /^year_(\d+)_semester_([ab])$/.exec(semesterId)
  if (!m) return semesterId
  return `שנה ${YEAR_HE[m[1]] ?? m[1]} — סמסטר ${SEMESTER_HE[m[2]]}`
}

/** Canonical BoardModel → presentational BoardVM (ordered by SEMESTER_ORDER). */
export function boardModelToVM(model: BoardModel): BoardVM {
  const rank = (id: string) => {
    const i = (SEMESTER_ORDER as readonly string[]).indexOf(id)
    return i === -1 ? SEMESTER_ORDER.length : i
  }
  const semesters = [...model.semesters]
    .sort((a, b) => rank(a.semesterId) - rank(b.semesterId))
    .map((s) => ({
      id: s.semesterId,
      title: semesterTitleHe(s.semesterId),
      // Deferred (D1) — canonical board contract carries none of these yet:
      totalWeeklyHours: null,
      averageDifficulty: null,
      warnings: [] as string[],
      courses: s.courses.map((c) => {
        const catalogCourse = model.courseCatalog[c.courseId]
        // Stricter than a bare courseType check (course_type is documented as
        // free-form, never a closed enum): combine it with the authoritative
        // isMandatory boolean, matching the legacy viewer's own combined check.
        const isElectiveLike = c.courseType !== 'mandatory' && !c.isMandatory
        return {
          id: c.courseId,
          name: c.nameHe,
          weeklyHours: c.halfHours == null ? null : fromHalfHours(c.halfHours),
          type: c.courseType,
          difficulty: null, // deferred (D1)
          syllabusUrl: c.syllabusUrl ?? catalogCourse?.syllabusUrl ?? null,
          hasWarnings: false, // deferred (D1)
          ...(catalogCourse?.offeredSemesters !== undefined
            ? { offeredSemesters: [...catalogCourse.offeredSemesters] }
            : {}),
          // A resolved category describes the academic area of a course, not
          // merely its requirement type. Mandatory core courses therefore keep
          // their category too, so the board can use the same visual language
          // as the repository. Only a genuinely uncategorized elective gets
          // the general-elective fallback; placeholders stay unclassified.
          ...(catalogCourse?.programCategoryId
            ? { categoryId: catalogCourse.programCategoryId }
            : catalogCourse && isElectiveLike
              ? { categoryId: GENERAL_ELECTIVE_CATEGORY_ID }
              : {}),
          ...(catalogCourse && isAnnualCourse(catalogCourse) ? { isAnnual: true } : {}),
        }
      }),
    }))
  // A course placed in two semesters (other than an annual course spanning
  // both halves of one year) is a duplicate: flag its cards and semesters so
  // the board warns clearly instead of silently double-counting it.
  const duplicates = duplicateCoursePlacements({ semesters })
  if (duplicates.length === 0) return { semesters }
  const warningByCourse = new Map(duplicates.map((d) => [d.courseId, duplicateCourseWarningHe(d)]))
  return {
    semesters: semesters.map((semester) => ({
      ...semester,
      warnings: duplicates
        .filter((d) => d.semesterIds.includes(semester.id))
        .map((d) => warningByCourse.get(d.courseId)!),
      courses: semester.courses.map((course) =>
        warningByCourse.has(course.id) ? { ...course, hasWarnings: true } : course),
    })),
  }
}
