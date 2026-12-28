/**
 * Loads the full board_json snapshot for a program from a committed local file.
 * Used when DATABASE_URL is unavailable (dev / CI without DB access).
 *
 * Invariant: the planner must NEVER plan over a client-side subset.
 * loadLocalBoardJson returns the full universe or null — never a subset.
 * The caller must treat null as a hard error (503 NO_UNIVERSE), not a fallback.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { isServableProgramId } from '../../shared/programs';
import { humanitiesReviewOptions } from './tau_humanities_review';
import { withGatewayPlaceholders } from '../../shared/planner/gateway-placeholder';

const BOARDS_DIR = join(__dirname, '..', '..', 'data', 'boards');

export function loadLocalBoardJson(programId: string): any | null {
  if (!isServableProgramId(programId)) return null; // drafts are never served
  const filePath = join(BOARDS_DIR, `${programId}.json`);
  try {
    // Virtual שער רוח placeholder slots ride along with the catalog (never in the data file).
    const board = withGatewayPlaceholders(JSON.parse(readFileSync(filePath, 'utf8')));
    const review = humanitiesReviewOptions(programId);
    return review ? { ...board, metadata: { ...board.metadata, humanities_review: review } } : board;
  } catch {
    return null;
  }
}
