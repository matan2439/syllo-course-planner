import {
  listProgramFamilies,
  resolveProgram,
} from '../../lib/programs'
import { resolveUniversity } from '../../lib/universities'
import ProgramsClient from './ProgramsClient'

export const metadata = { title: 'בחירת תוכנית — Syllo' }

// Native program picker: each available card opens the full planner for that
// program. Programs without a shipped board stay visible, marked
// unavailable, instead of silently disappearing or linking to a 404.
// Families and versions come from lib/programs.ts.
export default async function ProgramsPage({
  searchParams,
}: {
  searchParams: Promise<{ program?: string; university?: string }>
}) {
  const { program: programParam, university: universityParam } = await searchParams
  const selectedProgram = programParam ? resolveProgram(programParam) : null
  // A stale namespaced program link may refer to a program that is no longer
  // visible. Keep the explicit institution boundary instead of silently showing TAU.
  const programInstitution = selectedProgram?.institution
    ?? (programParam?.includes(':') ? programParam.split(':', 1)[0] : undefined)
  const university = resolveUniversity(universityParam ?? programInstitution)
  const families = university ? listProgramFamilies(university.id) : []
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
