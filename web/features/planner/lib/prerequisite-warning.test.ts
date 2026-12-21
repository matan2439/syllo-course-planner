import { missingPrerequisitesForAdd, type CoursePrerequisiteInfo } from './prerequisite-warning'

const A = 'year_3_semester_a'
const B = 'year_3_semester_b'
const board = (a: string[] = [], b: string[] = []) => [
  { semesterId: A, courseIds: a },
  { semesterId: B, courseIds: b },
]
const verified = (ids: string[]): CoursePrerequisiteInfo => ({
  status: 'verified',
  prerequisites: ids.map((id) => ({ id, name: `קורס ${id}` })),
  expression: { all: ids.map((id) => ({ course: { id, name: `קורס ${id}` } })) },
})

test('a verified prerequisite missing from the board warns, naming the missing course', () => {
  const warning = missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE']), targetSemesterId: B, semesters: board(['OTHER']),
  })
  expect(warning).toEqual({
    courseId: 'NEW', semesterId: B,
    ways: [[{ id: 'PRE', name: 'קורס PRE' }]],
  })
})

test('a prerequisite placed in an earlier semester does not warn', () => {
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE']), targetSemesterId: B, semesters: board(['PRE']),
  })).toBeNull()
})

test('the same semester does not satisfy a prerequisite, and neither does a later one', () => {
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE']), targetSemesterId: B, semesters: board([], ['PRE']),
  })).not.toBeNull()
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE']), targetSemesterId: A, semesters: board([], ['PRE']),
  })).not.toBeNull()
})

test('a completed or currently-taken prerequisite does not warn', () => {
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE']), targetSemesterId: A, semesters: board(),
    completedCourseIds: ['PRE'],
  })).toBeNull()
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE']), targetSemesterId: A, semesters: board(),
    currentlyTakingCourseIds: ['PRE'],
  })).toBeNull()
})

test('unknown prerequisite data never warns — unknown is not missing', () => {
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW',
    info: { status: 'unknown', prerequisites: [], expression: null },
    targetSemesterId: A, semesters: board(),
  })).toBeNull()
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info: undefined, targetSemesterId: A, semesters: board(),
  })).toBeNull()
})

test('verified-none prerequisites never warn', () => {
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW',
    info: { status: 'verified_none', prerequisites: [], expression: null },
    targetSemesterId: A, semesters: board(),
  })).toBeNull()
})

test('only the still-missing prerequisites are named', () => {
  const warning = missingPrerequisitesForAdd({
    courseId: 'NEW', info: verified(['PRE-1', 'PRE-2']), targetSemesterId: B,
    semesters: board(['PRE-1']),
  })
  expect(warning?.ways).toEqual([[{ id: 'PRE-2', name: 'קורס PRE-2' }]])
})

test('an OR prerequisite met by one alternative does not warn; unmet, it offers the alternatives', () => {
  const info: CoursePrerequisiteInfo = {
    status: 'verified',
    prerequisites: [{ id: 'X', name: 'איקס' }, { id: 'Y', name: 'וויי' }],
    expression: { any: [{ course: { id: 'X', name: 'איקס' } }, { course: { id: 'Y', name: 'וויי' } }] },
  }
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info, targetSemesterId: B, semesters: board(['Y']),
  })).toBeNull()
  expect(missingPrerequisitesForAdd({
    courseId: 'NEW', info, targetSemesterId: B, semesters: board(),
  })?.ways).toEqual([[{ id: 'X', name: 'איקס' }], [{ id: 'Y', name: 'וויי' }]])
})

test('AND of an OR keeps the mandatory course in every way', () => {
  const info: CoursePrerequisiteInfo = {
    status: 'verified',
    prerequisites: [],
    expression: { all: [
      { course: { id: 'MUST', name: 'חובה' } },
      { any: [{ course: { id: 'X', name: 'איקס' } }, { course: { id: 'Y', name: 'וויי' } }] },
    ] },
  }
  const warning = missingPrerequisitesForAdd({
    courseId: 'NEW', info, targetSemesterId: B, semesters: board(),
  })
  expect(warning?.ways.map((way) => way.map((p) => p.id))).toEqual([
    ['MUST', 'X'], ['MUST', 'Y'],
  ])
})
