import { listProgramFamilies } from '../../lib/programs'
import { getUniversity } from '../../lib/universities'
import ProgramsClient from './ProgramsClient'

export const metadata = { title: 'בחירת תוכנית — Syllo' }

// Native program picker: each available card opens the full planner for that
// program. Programs without a shipped board stay visible, marked
// unavailable, instead of silently disappearing or linking to a 404.
// Families and versions come from lib/programs.ts. Rendering is client-side
// (ProgramsClient) so English mode shows English program names and chrome.
export default async function ProgramsPage({
  searchParams,
}: {
  searchParams: Promise<{ program?: string; university?: string }>
}) {
  const { program: programParam, university: universityParam } = await searchParams
  // ponytail: every program is TAU's today; filter families by university when a second one lands.
  const university = getUniversity(universityParam)
  const families = listProgramFamilies()
  // "תוכנית נוכחית" only when the visitor actually arrived with a program;
  // a fresh visitor has no current program, and an unknown id must not
  // silently badge the default program.
  const currentId =
    programParam &&
    families.some(
      (f) =>
        f.defaultProgram.id === programParam ||
        f.archivePrograms.some((p) => p.id === programParam),
    )
      ? programParam
      : null

  return <ProgramsClient university={university} families={families} currentId={currentId} />
}
