/**
 * REVIEW PROTOTYPE ONLY. Never imported by an application handler, migration,
 * or production repository. Uses synthetic tables in a PGlite test database.
 *
 * A canonical degree claim and the actual BoardRepository CAS transition are
 * committed together, under one owner/institution/degree lock. This covers
 * ONLY admission of a verified, single, voluntary elective; not annual
 * courses, compulsory alternatives, removals or cross-window moves.
 */
import {
  nextRecord,
  type BoardRecord,
  type CommitInput,
  type CommittedBoard,
} from '../../../api/ai/board_repository';

export const REVIEW_SCHEMA = `
CREATE TABLE review_degree_windows (
  institution text NOT NULL,
  degree_id text NOT NULL,
  window_id text NOT NULL,
  semesters text[] NOT NULL,
  PRIMARY KEY (institution, degree_id, window_id)
);
CREATE TABLE review_repeat_policy (
  institution text NOT NULL,
  degree_id text NOT NULL,
  course_id text NOT NULL,
  kind text NOT NULL,
  PRIMARY KEY (institution, degree_id, course_id)
);
CREATE TABLE review_degree_status (
  owner_id text NOT NULL,
  institution text NOT NULL,
  degree_id text NOT NULL,
  revision integer NOT NULL,
  verified boolean NOT NULL,
  -- A trusted, already verified prerequisite/eligibility input for this test,
  -- not information a request is allowed to supply or override.
  eligible_placements jsonb NOT NULL,
  PRIMARY KEY (owner_id, institution, degree_id)
);
CREATE TABLE review_window_boards (
  owner_id text NOT NULL,
  institution text NOT NULL,
  degree_id text NOT NULL,
  window_id text NOT NULL,
  board_record jsonb NOT NULL,
  PRIMARY KEY (owner_id, institution, degree_id, window_id),
  FOREIGN KEY (institution, degree_id, window_id)
    REFERENCES review_degree_windows (institution, degree_id, window_id)
);
CREATE TABLE review_elective_claims (
  owner_id text NOT NULL,
  institution text NOT NULL,
  degree_id text NOT NULL,
  course_id text NOT NULL,
  window_id text NOT NULL,
  semester_id text NOT NULL,
  request_fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY (owner_id, institution, degree_id, course_id),
  FOREIGN KEY (institution, degree_id, window_id)
    REFERENCES review_degree_windows (institution, degree_id, window_id)
);
`;

/** Shared by the PGlite proof and the independent disposable PostgreSQL
 * session rehearsal. No production adapter or environment is consulted. */
export interface ReviewTransaction {
  query<T = Record<string, unknown>>(query: string, parameters?: unknown[]): Promise<{ rows: T[] }>;
}
export interface ReviewDatabase {
  transaction<T>(fn: (tx: ReviewTransaction) => Promise<T>): Promise<T>;
}

export interface ReviewAdmission {
  ownerId: string;
  institution: string;
  degreeId: string;
  windowId: string;
  courseId: string;
  semesterId: string;
  expectedStatusRevision: number;
  expectedVersion: string | null;
  proposalId: string;
  candidateId: string;
  idempotencyKey: string;
}

export type ReviewResult =
  | { ok: true; board: CommittedBoard; replayed: boolean }
  | { ok: false; reason: 'scope_unknown' | 'separate_rule_required'
      | 'status_uncertain' | 'status_stale' | 'placement_unverified'
      | 'historical_reconciliation_required' | 'already_claimed'
      | 'BOARD_VERSION_CONFLICT' | 'IDEMPOTENCY_CONFLICT' };

function fingerprint(i: ReviewAdmission): string {
  return JSON.stringify([
    i.ownerId, i.institution, i.degreeId, i.windowId, i.courseId, i.semesterId,
    i.expectedStatusRevision, i.expectedVersion, i.proposalId, i.candidateId, i.idempotencyKey,
  ]);
}

/** One projected elective claim, not a statement of earned credits or admission to class. */
export async function reviewAdmit(
  pg: ReviewDatabase, i: ReviewAdmission,
  opts: { failAfterClaim?: boolean; now?: number; afterClaim?: () => Promise<void> } = {},
): Promise<ReviewResult> {
  return pg.transaction(async (tx): Promise<ReviewResult> => {
    const scope = [i.ownerId, i.institution, i.degreeId];
    // An existing status/scope row is the canonical mutation lock. A missing
    // row is NOT a first-writer shortcut; all status and board writers would
    // have to acquire this same lock in real integration.
    const status = (await tx.query<{
      revision: number; verified: boolean;
      eligible_placements: Array<{ courseId: string; semesterId: string }>;
    }>(`SELECT revision, verified, eligible_placements FROM review_degree_status
        WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 FOR UPDATE`, scope)).rows[0];
    if (!status || !status.verified) return { ok: false, reason: 'status_uncertain' };
    if (status.revision !== i.expectedStatusRevision) return { ok: false, reason: 'status_stale' };

    const window = (await tx.query<{ semesters: string[] }>(`
      SELECT semesters FROM review_degree_windows
      WHERE institution=$1 AND degree_id=$2 AND window_id=$3`,
    [i.institution, i.degreeId, i.windowId])).rows[0];
    if (!window) return { ok: false, reason: 'scope_unknown' };

    const policy = (await tx.query<{ kind: string }>(`
      SELECT kind FROM review_repeat_policy WHERE institution=$1 AND degree_id=$2 AND course_id=$3`,
    [i.institution, i.degreeId, i.courseId])).rows[0];
    if (policy?.kind !== 'single_voluntary_elective') {
      return { ok: false, reason: 'separate_rule_required' };
    }
    if (!window.semesters.includes(i.semesterId) || !Array.isArray(status.eligible_placements)
      || !status.eligible_placements.some(p => p.courseId === i.courseId && p.semesterId === i.semesterId)) {
      return { ok: false, reason: 'placement_unverified' };
    }

    const boards = (await tx.query<{ window_id: string; board_record: BoardRecord }>(`
      SELECT window_id, board_record FROM review_window_boards
      WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 FOR UPDATE`, scope)).rows;
    const claim = (await tx.query<{
      window_id: string; semester_id: string; request_fingerprint: string; receipt: CommittedBoard;
    }>(`SELECT window_id, semester_id, request_fingerprint, receipt FROM review_elective_claims
       WHERE owner_id=$1 AND institution=$2 AND degree_id=$3 AND course_id=$4 FOR UPDATE`,
    [...scope, i.courseId])).rows[0];

    // Inspect saved boards rather than pretending a newly created claim index
    // is complete. Never repair, delete, choose a historical window or infer
    // an earned credit from a missing or inconsistent index.
    const occurrences = boards.flatMap(row => row.board_record.board.semesters.flatMap(
      semester => semester.courseIds.filter(cid => cid === i.courseId).map(() => ({
        windowId: row.window_id, semesterId: semester.semesterId,
      }))));
    if (occurrences.length > 1 || (!claim && occurrences.length > 0)
      || (claim && (occurrences.length !== 1 || claim.window_id !== occurrences[0].windowId
        || claim.semester_id !== occurrences[0].semesterId))) {
      return { ok: false, reason: 'historical_reconciliation_required' };
    }
    if (claim) {
      if (claim.request_fingerprint === fingerprint(i)) {
        return { ok: true, board: claim.receipt, replayed: true };
      }
      return { ok: false, reason: 'already_claimed' };
    }

    const target = boards.find(row => row.window_id === i.windowId)?.board_record;
    // Preserve unrelated courses and columns. This narrow add never accepts
    // an arbitrary replacement board from the request, nor edits another window.
    const semesters = target
      ? structuredClone(target.board.semesters)
      : window.semesters.map(semesterId => ({ semesterId, courseIds: [] as string[] }));
    const selected = semesters.find(semester => semester.semesterId === i.semesterId);
    if (!selected) return { ok: false, reason: 'placement_unverified' };
    selected.courseIds.push(i.courseId);

    const input: CommitInput = {
      ownerId: i.ownerId, programId: i.windowId, expectedVersion: i.expectedVersion,
      semesters, proposalId: i.proposalId, candidateId: i.candidateId, idempotencyKey: i.idempotencyKey,
    };
    // Use the real BoardRepository CAS transition rather than invent a second
    // versioning algorithm. A replay without an indexed claim is uncertain.
    const transition = nextRecord(target, input, opts.now ?? 1_800_000_000_000);
    if (!transition.result.ok) return { ok: false, reason: transition.result.reason };
    if (!transition.record || transition.result.replayed) {
      return { ok: false, reason: 'historical_reconciliation_required' };
    }
    const inserted = await tx.query(`
      INSERT INTO review_elective_claims
      (owner_id,institution,degree_id,course_id,window_id,semester_id,request_fingerprint,receipt)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text::jsonb)
      ON CONFLICT (owner_id,institution,degree_id,course_id) DO NOTHING RETURNING course_id`,
    [...scope, i.courseId, i.windowId, i.semesterId, fingerprint(i), JSON.stringify(transition.result.board)]);
    if (inserted.rows.length !== 1) return { ok: false, reason: 'already_claimed' };
    // Test-only barrier holds the real database transaction while a separate
    // backend attempts the same canonical scope lock.
    if (opts.afterClaim) await opts.afterClaim();
    if (opts.failAfterClaim) throw new Error('synthetic failure after canonical claim');
    await tx.query(`
      INSERT INTO review_window_boards (owner_id,institution,degree_id,window_id,board_record)
      VALUES ($1,$2,$3,$4,$5::text::jsonb)
      ON CONFLICT (owner_id,institution,degree_id,window_id)
      DO UPDATE SET board_record=EXCLUDED.board_record`,
    [...scope, i.windowId, JSON.stringify(transition.record)]);
    return { ok: true, board: transition.result.board, replayed: false };
  });
}
