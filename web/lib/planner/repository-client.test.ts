import { fetchRepository } from './repository-client'

const repo = { categories: [], totalCourses: 0 }

test('fetches the catalog for exactly the requested board', async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, json: async () => repo }))
  await expect(fetchRepository('mechanical_engineering_years_1_2_2027', fetchImpl as never)).resolves.toEqual(repo)
  expect(fetchImpl).toHaveBeenCalledWith('/api/repository/mechanical_engineering_years_1_2_2027')
})

test('rejects on a failed or malformed response instead of rendering an empty catalog', async () => {
  const failed = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
  await expect(fetchRepository('nope_2027', failed as never)).rejects.toThrow('404')
  const malformed = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ categories: 'x' }) }))
  await expect(fetchRepository('mechanical_engineering_2027', malformed as never)).rejects.toThrow('malformed')
})
