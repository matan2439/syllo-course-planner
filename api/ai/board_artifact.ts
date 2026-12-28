import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardIdentity, matchesBoardArtifactScope } from '../../shared/planner/program-identity';

/** Internal offline reader, not an authorization or publication boundary.
 * Reads only the exact artifact named by the typed ID, with no TAU fallback. */
export function readBoardArtifact(boardId: string, boardsRoot: string): Record<string, unknown> | null {
  const identity = boardIdentity(boardId);
  if (!identity) return null;
  try {
    const candidate = JSON.parse(readFileSync(join(boardsRoot, ...identity.segments), 'utf8'));
    return matchesBoardArtifactScope(candidate, identity) ? candidate : null;
  } catch {
    return null;
  }
}
