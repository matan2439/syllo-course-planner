import { readBoardForProgramId } from '../../../../lib/board-data'
import { adaptRepositoryWithSummaries } from '../../../../lib/repository-summaries'
import { isServableProgramId } from '../../../../../shared/programs'

/**
 * GET /api/repository/[boardId] — the course catalog (RepositoryVM) for one
 * board, loaded by the planner only when the courses panel first opens.
 * Shipping both year windows' catalogs in the /planner HTML (props plus
 * server-rendered cards) was most of its ~686KB. Same visibility rule as
 * /api/board: a draft program's catalog stays hidden unless it is an
 * explicitly public/preview planner. The catalog is committed data, so the
 * CDN may serve it like the board itself.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ boardId: string }> },
): Promise<Response> {
  const { boardId } = await params
  const raw = isServableProgramId(boardId) ? await readBoardForProgramId(boardId) : null
  if (!raw) {
    return Response.json({ error: 'Board not found', code: 'NOT_FOUND' }, { status: 404 })
  }
  const repo = await adaptRepositoryWithSummaries(raw)
  return Response.json(repo, {
    headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=86400' },
  })
}
