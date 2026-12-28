/**
 * Local dev API server — serves the REAL root serverless handlers over plain
 * Node HTTP so the Next app (`next dev`) can exercise the true generation
 * pipeline without `vercel dev` or a live database.
 *
 * Runs from the repo ROOT (via tsx) so board_loader's __dirname/data-path and
 * the planner modules resolve exactly as they do in the deployed function.
 * Point Next at it with PLANNER_API_ORIGIN=http://localhost:3002 (next.config
 * already proxies /api/* to that origin) and run:
 *
 *   AI_DEV_MODE=true AI_DEV_BYPASS_QUOTA=true npx tsx scripts/dev_api_server.ts
 *
 * DEV ONLY. Never part of the deployed surface (prod serves the functions
 * directly via vercel.json). No auth/quota — bypass flags are required.
 */
import { createServer, type ServerResponse } from 'node:http'
import generatePlanHandler from '../api/ai/generate-plan'
import applyPlanHandler from '../api/ai/apply-plan'
import editBoardHandler from '../api/ai/edit-board'
import planningContextHandler from '../api/ai/planning-context'
import studentWorkspaceHandler from '../api/ai/student-workspace'
import conversationHandler from '../api/ai/conversation'
import coursePlannerHandler from '../api/ai/course-planner'
import scheduleGroupsHandler from '../api/ai/schedule-groups'
import officialExamsHandler from '../api/ai/official-exams'
import courseInsightsHandler from '../api/ai/course-insights'
import billingHandler from '../api/billing'
import { loadLocalBoardJson } from '../api/ai/board_loader'

// Local secrets (OPENAI_API_KEY, DATABASE_URL…) from the git-ignored .env.local;
// variables already set in the shell win.
try { process.loadEnvFile('.env.local') } catch { /* no .env.local — fine */ }

type Handler = (req: never, res: never) => unknown
// POST/GET handlers that take a parsed JSON body + query string, like Vercel gives them.
const ROUTES: Record<string, Handler> = {
  '/api/ai/apply-plan': applyPlanHandler as Handler,
  '/api/ai/edit-board': editBoardHandler as Handler,
  '/api/ai/planning-context': planningContextHandler as Handler,
  '/api/ai/student-workspace': studentWorkspaceHandler as Handler,
  '/api/ai/generate-plan': generatePlanHandler as Handler,
  '/api/ai/conversation': conversationHandler as Handler,
  '/api/ai/course-planner': coursePlannerHandler as Handler,
  '/api/ai/schedule-groups': scheduleGroupsHandler as Handler,
  '/api/ai/official-exams': officialExamsHandler as Handler,
  '/api/ai/course-insights': courseInsightsHandler as Handler,
}

const PORT = Number(process.env.DEV_API_PORT ?? 3002)

function decorate(res: ServerResponse) {
  const r = res as ServerResponse & { status: (c: number) => typeof r; json: (o: unknown) => void; send: (b: unknown) => void }
  r.status = (code: number) => { r.statusCode = code; return r }
  r.json = (obj: unknown) => { r.setHeader('content-type', 'application/json; charset=utf-8'); r.end(JSON.stringify(obj)) }
  r.send = (body: unknown) => { r.end(typeof body === 'string' ? body : JSON.stringify(body)) }
  return r
}

const server = createServer(async (req, res) => {
  const r = decorate(res)
  r.setHeader('Access-Control-Allow-Origin', '*')
  r.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  r.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') { r.status(204).end(); return }

  const path = (req.url ?? '/').split('?')[0]
  try {
    if (req.method === 'GET' && path.startsWith('/api/board/')) {
      const programId = decodeURIComponent(path.slice('/api/board/'.length))
      const board = loadLocalBoardJson(programId)
      if (!board) { r.status(404).json({ error: `Program "${programId}" not found locally.`, code: 'NOT_FOUND' }); return }
      r.status(200).json(board)
      return
    }
    const handler = ROUTES[path] ?? (path.startsWith('/api/billing/') ? (billingHandler as Handler) : undefined)
    if (handler) {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const raw = Buffer.concat(chunks).toString('utf8')
      // Billing webhooks verify the exact signed bytes.
      ;(req as unknown as { rawBody: string }).rawBody = raw
      ;(req as unknown as { body: unknown }).body = raw ? JSON.parse(raw) : {}
      ;(req as unknown as { query: unknown }).query = Object.fromEntries(new URL(req.url ?? '/', 'http://localhost').searchParams)
      await handler(req as never, r as never)
      return
    }
    r.status(404).json({ error: `No dev route for ${req.method} ${path}` })
  } catch (e) {
    console.error('[dev-api] error:', e)
    if (!r.headersSent) r.status(500).json({ error: e instanceof Error ? e.message : String(e) })
  }
})

server.listen(PORT, () => {
  console.log(`[dev-api] real handlers on http://localhost:${PORT}`)
  console.log(`[dev-api] AI_DEV_MODE=${process.env.AI_DEV_MODE} AI_DEV_BYPASS_QUOTA=${process.env.AI_DEV_BYPASS_QUOTA} DATABASE_URL=${process.env.DATABASE_URL ? 'set' : 'unset'} OPENAI_API_KEY=${process.env.OPENAI_API_KEY ? 'set' : 'unset'}`)
})
