import type { RepositoryVM } from '../repository'

/**
 * The course catalog for one board, fetched on demand instead of shipped in
 * the /planner HTML: both year windows' catalogs were ~210KB of props plus
 * ~380KB of server-rendered cards for a panel that starts closed.
 */
export async function fetchRepository(
  boardId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RepositoryVM> {
  const res = await fetchImpl(`/api/repository/${encodeURIComponent(boardId)}`)
  if (!res.ok) throw new Error(`repository request failed: ${res.status}`)
  const data = (await res.json()) as RepositoryVM
  if (!data || !Array.isArray(data.categories) || typeof data.totalCourses !== 'number') {
    throw new Error('repository response malformed')
  }
  return data
}
