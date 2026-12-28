/**
 * POST /api/waitlist — degree waitlist ("הרשמה מוקדמת").
 *
 * A student whose university/degree is not in Syllo yet leaves an email plus
 * the requested university and degree, with explicit consent to one launch
 * update. Rows live in public.degree_waitlist
 * (scripts/migrations/planner/004_degree_waitlist.sql, docs/waitlist.md).
 *
 * Fail-closed until that migration is applied: with no DATABASE_URL, or
 * while the table does not exist yet, this returns 503
 * `waitlist_unavailable` and stores nothing — the form then offers an email
 * fallback instead of pretending the signup was saved. There is deliberately
 * no GET/list endpoint: entries are personal data, readable only from the
 * database by the operator.
 *
 * Responses (JSON, no-store):
 *   200 { ok: true, already_registered: boolean }
 *   400 { ok: false, error: 'invalid', errors: { field: code } }
 *   405 { ok: false, error: 'method_not_allowed' }
 *   413 { ok: false, error: 'too_large' }
 *   503 { ok: false, error: 'waitlist_unavailable' }
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import postgres from 'postgres';
import { databaseUrl } from './db_env';
import { validateWaitlistInput, type WaitlistEntry } from '../shared/waitlist';

export interface WaitlistStoreResult {
  alreadyRegistered: boolean;
}

/** Injectable for tests; the default store writes to Postgres. */
export type WaitlistStore = (entry: WaitlistEntry) => Promise<WaitlistStoreResult>;

export interface WaitlistOutcome {
  status: number;
  body: Record<string, unknown>;
}

const MAX_BODY_BYTES = 8 * 1024;

/**
 * Pure request logic (no HTTP, no DB) so tests cover every branch.
 * A filled honeypot (`website`) is a bot: answer as if it worked and store
 * nothing, so the bot learns nothing.
 */
export async function handleWaitlistSubmission(
  input: unknown,
  store: WaitlistStore,
): Promise<WaitlistOutcome> {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return { status: 200, body: { ok: true, already_registered: false } };
  }

  const validation = validateWaitlistInput(input);
  if (!validation.ok) {
    return { status: 400, body: { ok: false, error: 'invalid', errors: validation.errors } };
  }

  try {
    const { alreadyRegistered } = await store(validation.value);
    return { status: 200, body: { ok: true, already_registered: alreadyRegistered } };
  } catch (error) {
    // 42P01 = undefined_table: the migration has not been applied yet.
    // Either way the honest answer is "unavailable", never a fake success.
    // Log only the error code — never the submitted email/university/degree.
    const code = (error as { code?: string } | null)?.code;
    console.error(`[waitlist] store failed${code ? ` (${code})` : ''}`);
    return { status: 503, body: { ok: false, error: 'waitlist_unavailable' } };
  }
}

async function storeInPostgres(entry: WaitlistEntry): Promise<WaitlistStoreResult> {
  const url = databaseUrl();
  if (!url) throw Object.assign(new Error('DATABASE_URL not configured'), { code: 'no_database_url' });
  const sql = postgres(url, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 10,
    prepare: false, // PgBouncer transaction mode forbids prepared statements
  });
  try {
    const rows = await sql<Array<{ inserted: boolean }>>`
      INSERT INTO public.degree_waitlist
        (email, university, degree, university_norm, degree_norm, locale, source,
         consent_version, consent_at)
      VALUES
        (${entry.email}, ${entry.university}, ${entry.degree},
         ${entry.universityNorm}, ${entry.degreeNorm}, ${entry.locale}, ${entry.source},
         ${entry.consentVersion}, now())
      ON CONFLICT (email, university_norm, degree_norm) DO UPDATE SET
        university = EXCLUDED.university,
        degree = EXCLUDED.degree,
        locale = EXCLUDED.locale,
        source = EXCLUDED.source,
        consent_version = EXCLUDED.consent_version,
        consent_at = now(),
        updated_at = now()
      RETURNING (created_at = updated_at) AS inserted
    `;
    return { alreadyRegistered: rows[0]?.inserted === false };
  } finally {
    await sql.end({ timeout: 5 }).catch(() => undefined);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }
  const contentLength = Number(req.headers['content-length'] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    res.status(413).json({ ok: false, error: 'too_large' });
    return;
  }

  let input: unknown = req.body;
  if (typeof input === 'string') {
    if (input.length > MAX_BODY_BYTES) {
      res.status(413).json({ ok: false, error: 'too_large' });
      return;
    }
    try {
      input = JSON.parse(input);
    } catch {
      res.status(400).json({ ok: false, error: 'invalid', errors: {} });
      return;
    }
  }

  const outcome = await handleWaitlistSubmission(input, storeInPostgres);
  res.status(outcome.status).json(outcome.body);
}
