/** @jest-environment node */
import { GET } from '../../app/api/repository/[boardId]/route'
import { PROGRAM_REGISTRY, isServableProgramId } from '../../../shared/programs'
import { windowBoardId } from '../../../shared/planner/window_board'
import { isProgramAvailable, listProgramFamilies, resolveProgram } from '../programs'
import type { RepoCourseVM, RepositoryVM } from '../repository'
import { allowedRepositoryDestinations, mergeDegreeRepositories } from './degree-repository'

const course = (id: string, allowedSemesterIds: string[]): RepoCourseVM => ({ id, name: id, weeklyHours: 3, offered: ['A'], difficulty: null, syllabusUrl: null, allowedSemesterIds })
const deck = (category: string, courses: RepoCourseVM[]): RepositoryVM => ({ totalCourses: courses.length, categories: [{ id: category, title: category, courses }] })

test('joins unique course IDs, preserves memberships and the active-window offering policy, puts gateway last', () => {
  const early = course('shared', ['year_1_semester_a'])
  const late = course('shared', ['year_3_semester_a'])
  const active = deck('shaar_ruach', [early])
  const companion = { totalCourses: 2, categories: [...deck('shaar_ruach', [late]).categories, ...deck('professional', [late, course('late', ['year_3_semester_a'])]).categories] }
  const combined = mergeDegreeRepositories(active, companion)
  expect(combined.totalCourses).toBe(2)
  expect(combined.categories.map(category => category.id)).toEqual(['professional', 'shaar_ruach'])
  expect(combined.categories[0].courses[0]).toBe(early)
  expect(combined.categories[1].courses).toEqual([early])
  expect(allowedRepositoryDestinations(early, [{ id: 'year_1_semester_a' }, { id: 'year_3_semester_a' }])).toEqual([{ id: 'year_1_semester_a' }])
  expect(active.categories[0].courses).toEqual([early])
})

const served = PROGRAM_REGISTRY.filter(entry => isServableProgramId(entry.id) && isProgramAvailable(entry.id))
const read = async (boardId: string): Promise<RepositoryVM> => {
  const res = await GET(new Request('http://localhost/'), { params: Promise.resolve({ boardId }) })
  expect(res.status).toBe(200)
  return res.json()
}
const ids = (repo: RepositoryVM) => new Set(repo.categories.flatMap(c => c.courses.map(course => course.id)))
const professional = (repo: RepositoryVM) => new Set(repo.categories.filter(c => c.id !== 'shaar_ruach').flatMap(c => c.courses.filter(course => !course.isPlaceholder).map(course => course.id)))

test('the test covers all currently shipped public planners', () => {
  expect(served.map(entry => entry.id)).toEqual(expect.arrayContaining(['mechanical_engineering_2027', 'electrical_engineering_2027', 'computer_science_2027']))
})

test.each(served.map(entry => entry.id))('%s: actual repository GET responses yield a full professional catalog for either active window', async id => {
  const activeEarly = await read(windowBoardId(id, 1))
  const activeLate = await read(id)
  // This catches a new public degree with just a general-education catalog.
  const expectedProfessional = new Set([...professional(activeEarly), ...professional(activeLate)])
  expect(expectedProfessional.size).toBeGreaterThan(0)
  for (const [active, other] of [[activeEarly, activeLate], [activeLate, activeEarly]]) {
    const merged = mergeDegreeRepositories(active, other)
    expect(ids(merged)).toEqual(new Set([...ids(active), ...ids(other)]))
    expect(professional(merged)).toEqual(expectedProfessional)
    expect(merged.totalCourses).toBe(ids(merged).size)
    expect(merged.categories.at(-1)?.id).toBe('shaar_ruach')
    const activeRows = new Map(active.categories.flatMap(c => c.courses.map(course => [course.id, course])))
    for (const row of merged.categories.flatMap(c => c.courses)) {
      if (activeRows.has(row.id)) expect(row).toBe(activeRows.get(row.id))
    }
  }
})


test('all unseeded hidden draft degrees remain absent from the picker and production repository routes', async () => {
  const previous = process.env.VERCEL_ENV
  process.env.VERCEL_ENV = 'production'
  try {
    const hidden = PROGRAM_REGISTRY.filter(entry => entry.status === 'draft' && !entry.publicPlanner && !entry.capabilities.length)
    const visible = listProgramFamilies().flatMap(family => [family.defaultProgram.id, ...family.archivePrograms.map(p => p.id)])
    for (const entry of hidden) {
      expect(visible).not.toContain(entry.id)
      expect(resolveProgram(entry.id)).toBeNull()
      expect(isProgramAvailable(entry.id)).toBe(false)
      for (const boardId of [entry.id, windowBoardId(entry.id, 1)]) {
        const response = await GET(new Request('http://localhost/'), { params: Promise.resolve({ boardId }) })
        expect(response.status).toBe(404)
      }
    }
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = previous
  }
})
