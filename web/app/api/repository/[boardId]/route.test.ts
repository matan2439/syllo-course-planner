/**
 * @jest-environment node
 */
const readBoardForProgramId = jest.fn()
const adaptRepositoryWithSummaries = jest.fn()

jest.mock('../../../../lib/board-data', () => ({
  readBoardForProgramId: (boardId: string) => readBoardForProgramId(boardId),
}))
jest.mock('../../../../lib/repository-summaries', () => ({
  adaptRepositoryWithSummaries: (raw: unknown) => adaptRepositoryWithSummaries(raw),
}))

import { GET } from './route'

const get = (boardId: string) => GET(new Request('http://localhost/'), { params: Promise.resolve({ boardId }) })

beforeEach(() => {
  readBoardForProgramId.mockReset()
  adaptRepositoryWithSummaries.mockReset()
})

test('serves the adapted catalog for a window board, CDN-cacheable like the board', async () => {
  const raw = { semesters: [], metadata: {} }
  const repo = { categories: [], totalCourses: 91 }
  readBoardForProgramId.mockResolvedValue(raw)
  adaptRepositoryWithSummaries.mockResolvedValue(repo)

  const res = await get('mechanical_engineering_years_1_2_2027')

  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toContain('s-maxage=300')
  await expect(res.json()).resolves.toEqual(repo)
  expect(readBoardForProgramId).toHaveBeenCalledWith('mechanical_engineering_years_1_2_2027')
  expect(adaptRepositoryWithSummaries).toHaveBeenCalledWith(raw)
})

test('a board with no committed snapshot is a 404, never another program’s catalog', async () => {
  readBoardForProgramId.mockResolvedValue(null)
  const res = await get('no_such_program_2027')
  expect(res.status).toBe(404)
  expect(adaptRepositoryWithSummaries).not.toHaveBeenCalled()
})
