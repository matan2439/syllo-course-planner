import { programIdOfBoard } from './window_board';

/**
 * Canonical logical board identity, independent of the host filesystem.
 * Legacy IDs keep their existing flat names. A foreign namespace maps to a
 * directory, not a colon-containing filename (invalid on Windows).
 * This is an offline artifact contract, not permission to publish a board.
 */
export type BoardIdentity = {
  boardId: string;
  programId: string;
  institutionId: string | null;
  databaseProgramKey: string;
  academicYear: number;
  segments: string[];
};

export function boardIdentity(id: string): BoardIdentity | null {
  if (typeof id !== 'string' || id.length > 128) return null;
  const m = /^(?:([a-z0-9_]+):)?([A-Za-z0-9_-]+)_(\d{4})$/.exec(id);
  if (!m || m[0] !== id) return null;
  const [, namespace, base, year] = m;
  // Namespaced entries follow the registry's portable, lowercase slug syntax.
  if (namespace && !/^[a-z0-9_]+$/.test(base)) return null;
  const file = `${base}_${year}.json`;
  return {
    boardId: id,
    programId: programIdOfBoard(id),
    institutionId: namespace ?? null,
    databaseProgramKey: namespace ? `${namespace}:${base}` : base,
    academicYear: Number(year),
    // "i-" also avoids Windows reserved directory names such as CON and AUX.
    segments: namespace ? ['by-institution', `i-${namespace}`, file] : [file],
  };
}

/** Before exposing namespaced boards to production, the catalog and session
 * isolation contracts must be complete. An unknown namespace never becomes
 * a legacy TAU catalog or accesses its DB key. */
export function legacyBoardIdentity(id: string): BoardIdentity | null {
  const identity = boardIdentity(id);
  return identity?.institutionId === null ? identity : null;
}

/** Require explicit scope on new-style artifacts so a renamed/copied snapshot
 * cannot accidentally be read under a different institution or window. */
export function matchesBoardArtifactScope(value: unknown, identity: BoardIdentity): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (identity.institutionId === null) return true; // historical TAU snapshots unchanged
  const scope = (value as { metadata?: { catalog_scope?: Record<string, unknown> } }).metadata?.catalog_scope;
  return scope?.institution_id === identity.institutionId
    && scope?.program_id === identity.programId
    && scope?.board_id === identity.boardId;
}
