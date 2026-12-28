/** @jest-environment node */
import { GET } from '../../app/api/repository/[boardId]/route'
import { windowBoardId } from '../../../shared/planner/window_board'
import { mergeDegreeRepositories, allowedRepositoryDestinations } from './degree-repository'
import type { RepositoryVM } from '../repository'
import spec from '../../../data/degrees/tau/industrial_engineering/2027/spec.json'

const id = 'industrial_engineering_2027'
const early = windowBoardId(id,1)
const lateDestinations = ['year_3_semester_a','year_3_semester_b','year_4_semester_a','year_4_semester_b'].map(id=>({id}))
const earlyDestinations = ['year_1_semester_a','year_1_semester_b','year_2_semester_a','year_2_semester_b'].map(id=>({id}))
const request = (boardId: string) => GET(new Request('http://localhost/'), {params:Promise.resolve({boardId})})
const read = async (boardId: string): Promise<RepositoryVM> => {
  const response = await request(boardId)
  expect(response.status).toBe(200)
  return response.json()
}
const professional = (repo: RepositoryVM) => new Set(repo.categories.filter(c=>c.id!=='shaar_ruach').flatMap(c=>c.courses.map(course=>course.id)))
const previous = {...process.env}
afterEach(()=>{process.env={...previous}})

test('IE full degree repository exposes all 26 verified professional courses in both windows only in the test preview', async()=>{
  delete process.env.VERCEL_ENV
  delete process.env.NEXT_PUBLIC_VERCEL_ENV
  process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS=id
  const a=await read(early), b=await read(id)
  const expected = new Set(spec.categories.flatMap(c=>c.course_ids))
  expect(expected.size).toBe(26)
  for (const [active, other] of [[a,b],[b,a]]) {
    const merged=mergeDegreeRepositories(active,other)
    expect(professional(merged)).toEqual(expected)
    expect(merged.categories.at(-1)?.id).toBe('shaar_ruach')
    const realIds=new Set(merged.categories.flatMap(c=>c.courses.filter(row=>!row.isPlaceholder).map(row=>row.id)))
    expect(realIds).toEqual(new Set([...expected,...spec.general_requirement.course_ids]))
    const actual = merged.categories.flatMap(c=>c.courses).find(c=>c.id==='0571-4159')!
    expect(allowedRepositoryDestinations(actual,earlyDestinations)).toEqual([])
    expect(allowedRepositoryDestinations(actual,lateDestinations).length).toBeGreaterThan(0)
  }
  process.env.VERCEL_ENV='production'
  expect((await request(id)).status).toBe(404)
  expect((await request(early)).status).toBe(404)
})
