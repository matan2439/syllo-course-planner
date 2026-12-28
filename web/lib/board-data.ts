import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { RawBoard } from './board'
import type { ProgramVM } from './programs'
import { legacyBoardIdentity } from '../../shared/planner/program-identity'

/**
 * Server-side reader for a program's board JSON (same static files the
 * canonical planner falls back to). Returns null when the file is not
 * shipped in this checkout — pages render a calm fallback instead of
 * crashing. Assumes cwd = web/.
 */
export async function readBoardForProgram(
  program: ProgramVM
): Promise<RawBoard | null> {
  if (!legacyBoardIdentity(program.id)) return null
  try {
    const file = path.resolve(
      process.cwd(),
      '..',
      'data',
      'parsed_json',
      program.boardJsonFile
    )
    return JSON.parse(await readFile(file, 'utf8')) as RawBoard
  } catch {
    return null
  }
}

/**
 * Read the exact server-authoritative local snapshot addressed by a program id.
 * Preview fixtures are deliberately not registered as public programs, so
 * resolving them through `getProgram()` would silently substitute the default
 * Mechanical Engineering repository while API mutations validate the fixture.
 * Fail closed for unsafe or missing ids; never fall back to another program.
 */
// Board JSON is committed data: it cannot change within a deployment, so a
// warm server instance parses each board once instead of re-reading and
// re-parsing ~600KB on every planner request (the main TTFB cost on phones).
// Callers must not mutate the returned board (withGatewayPlaceholders and the
// repository adapters already treat it as read-only).
const boardCache = new Map<string, Promise<RawBoard | null>>()

export async function readBoardForProgramId(
  programId: string
): Promise<RawBoard | null> {
  const identity = legacyBoardIdentity(programId)
  if (!identity) return null
  let cached = boardCache.get(programId)
  if (!cached) {
    cached = (async () => {
      try {
        const file = path.resolve(
          process.cwd(),
          '..',
          'data',
          'boards',
          ...identity.segments
        )
        return JSON.parse(await readFile(file, 'utf8')) as RawBoard
      } catch {
        return null
      }
    })()
    boardCache.set(programId, cached)
  }
  return cached
}

/** Shared page subtitle: program identity, as shipped by the registry. */
export function programSubtitle(program: ProgramVM, suffix?: string): string {
  const track = program.track ? ` · ${program.track}` : ''
  return `${program.name}${track} · ${program.year}${suffix ? ` — ${suffix}` : ''}`
}
