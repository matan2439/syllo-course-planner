import { duplicateCoursePlacements, duplicateCourseWarningHe } from './duplicate-courses'
import { boardModelToVM } from './board-vm'
import { boardResponseToModel } from '../../../shared/planner/adapters'

const vm = (semesters: unknown[]) => boardModelToVM(boardResponseToModel({
  metadata: { board_data_version: 'rev-1' }, semesters,
}))
const course = (over: Record<string, unknown> = {}) => ({
  course_id: 'C-1', name_he: 'קורס כפול', weekly_hours: 3, course_type: 'elective', ...over,
})

test('the same course in two semesters is reported once, with both semesters', () => {
  const board = vm([
    { semester_id: 'year_3_semester_a', courses: [course()] },
    { semester_id: 'year_3_semester_b', courses: [] },
    { semester_id: 'year_4_semester_a', courses: [course()] },
    { semester_id: 'year_4_semester_b', courses: [] },
  ])
  const duplicates = duplicateCoursePlacements(board)
  expect(duplicates).toEqual([{
    courseId: 'C-1', name: 'קורס כפול',
    semesterIds: ['year_3_semester_a', 'year_4_semester_a'],
    semesterTitles: ['שנה ג׳ — סמסטר א׳', 'שנה ד׳ — סמסטר א׳'],
    placementCount: 2,
  }])
  const warning = duplicateCourseWarningHe(duplicates[0])
  expect(warning).toContain('אזהרה')
  expect(warning).toContain('קורס כפול')
  expect(warning).toContain('נספר פעם אחת בלבד במכסת השעות')
  // The duplicated cards and their semesters carry the warning too.
  expect(board.semesters[0].courses[0].hasWarnings).toBe(true)
  expect(board.semesters[2].courses[0].hasWarnings).toBe(true)
  expect(board.semesters[0].warnings).toEqual([warning])
  expect(board.semesters[1].warnings).toEqual([])
})

test('an annual course spanning both halves of one year is not a duplicate', () => {
  const annual = course({ course_id: 'ANN-1', name_he: 'קורס שנתי', is_annual: true, placement_policy: 'annual' })
  const board = vm([
    { semester_id: 'year_3_semester_a', courses: [annual] },
    { semester_id: 'year_3_semester_b', courses: [annual] },
    { semester_id: 'year_4_semester_a', courses: [] },
    { semester_id: 'year_4_semester_b', courses: [] },
  ])
  expect(duplicateCoursePlacements(board)).toEqual([])
  expect(board.semesters[0].warnings).toEqual([])
  expect(board.semesters[0].courses[0].hasWarnings).toBe(false)
})

test('an annual course also placed in another year is a duplicate', () => {
  const annual = course({ course_id: 'ANN-1', name_he: 'קורס שנתי', is_annual: true, placement_policy: 'annual' })
  const board = vm([
    { semester_id: 'year_3_semester_a', courses: [annual] },
    { semester_id: 'year_3_semester_b', courses: [annual] },
    { semester_id: 'year_4_semester_a', courses: [annual] },
    { semester_id: 'year_4_semester_b', courses: [] },
  ])
  expect(duplicateCoursePlacements(board)).toHaveLength(1)
  expect(duplicateCoursePlacements(board)[0].placementCount).toBe(3)
})

test('distinct courses are not duplicates', () => {
  const board = vm([
    { semester_id: 'year_3_semester_a', courses: [course()] },
    { semester_id: 'year_3_semester_b', courses: [course({ course_id: 'C-2', name_he: 'אחר' })] },
  ])
  expect(duplicateCoursePlacements(board)).toEqual([])
})
