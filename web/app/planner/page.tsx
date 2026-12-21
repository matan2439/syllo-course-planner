import { notFound } from 'next/navigation'
import { readBoardForProgramId } from '../../lib/board-data'
import { resolveProgram } from '../../lib/programs'
import { semesterTitleHe } from '../../lib/planner/board-vm'
import { SEMESTER_WINDOWS, windowBoardIdFor } from '../../lib/planner/semester-window'
import type { RawBoard } from '../../lib/board'
import ProductShell from '../../features/shell/components/ProductShell'
import UnifiedPlannerWorkspace from '../../features/planner/components/UnifiedPlannerWorkspace'
import { isEditableDegreePreview, isPublicDraftPlanner } from '../../../shared/programs'
import type { DegreeRule } from '../../../shared/planner/degree-rules'
import { adaptRequirements } from '../../lib/requirements'

export const metadata = { title: 'מרחב התכנון — Syllo' }
export const dynamic = 'force-dynamic'

// Canonical public planner: one React workspace owns the board, repository and
// Academic Decision Agent. The course catalogs are NOT shipped here: both year
// windows' catalogs plus their server-rendered cards were most of this page's
// ~686KB HTML, for a panel that starts closed. The workspace loads the visible
// window's catalog from /api/repository/<boardId> when the panel first opens.
export default async function PlannerPage({
  searchParams,
}: {
  searchParams: Promise<{ program?: string; panel?: string }>
}) {
  const { program: programParam, panel } = await searchParams
  const program = resolveProgram(programParam)
  if (!program) notFound()
  const initialPanel = panel === 'courses' || panel === 'agent' ? panel : null
  const raw = await readBoardForProgramId(program.id)
  if (!raw) notFound()
  const destinationsOf = (board: RawBoard) => board.semesters.map((semester) => ({
    id: semester.semester_id,
    label: semesterTitleHe(semester.semester_id),
  }))
  // Each two-year window plans over its own published board; a window with no board is left out.
  const windowBoards = Object.fromEntries((await Promise.all(SEMESTER_WINDOWS.map(async (window) => {
    const boardId = windowBoardIdFor(program.id, window, raw.metadata?.start_year)
    const board = boardId === program.id ? raw : await readBoardForProgramId(boardId)
    return board ? [[window, { boardId, semesterDestinations: destinationsOf(board) }]] : []
  }))).flat())

  return (
    <ProductShell
      width="full"
      programId={program.id}
      preferLightweightBackground={false}
    >
      {(isPublicDraftPlanner(program.id) || isEditableDegreePreview(program.id)) && <p role="status" className="mx-4 my-3 rounded border border-amber-500 p-3" dir="rtl">
        ניתן לערוך ולשמור תוכניות. חלק מכללי התואר עדיין אינם נבדקים אוטומטית, ולכן יש לאמת את העמידה בדרישות מול הידיעון.
      </p>}
      <UnifiedPlannerWorkspace
        key={`${program.id}:${initialPanel ?? 'board'}`}
        initialPanel={initialPanel}
        degreeRequirements={adaptRequirements(raw)}
        degreeRules={(raw.metadata as { degree_rules?: DegreeRule[] })?.degree_rules}
        programId={program.id}
        semesterDestinations={destinationsOf(raw)}
        windowBoards={windowBoards}
      />
    </ProductShell>
  )
}
