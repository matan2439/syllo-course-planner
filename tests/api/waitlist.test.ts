/**
 * Degree waitlist: shared validation, endpoint outcomes (including the
 * fail-closed 503 before the migration is applied) and static guards on
 * the migration SQL, mirroring auth_migration_sql.test.ts.
 */
import fs from 'fs';
import path from 'path';
import { validateWaitlistInput, WAITLIST_CONSENT_VERSION } from '../../shared/waitlist';
import { handleWaitlistSubmission } from '../../api/waitlist';

const VALID = {
  email: '  Student@Example.COM ',
  university: '  הטכניון  ',
  degree: 'הנדסת   חשמל',
  consent: true,
  locale: 'he',
  source: 'programs',
};

describe('validateWaitlistInput', () => {
  it('normalizes a valid Hebrew submission', () => {
    const result = validateWaitlistInput(VALID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.email).toBe('student@example.com');
    expect(result.value.university).toBe('הטכניון');
    expect(result.value.degree).toBe('הנדסת חשמל');
    expect(result.value.degreeNorm).toBe('הנדסת חשמל');
    expect(result.value.locale).toBe('he');
    expect(result.value.source).toBe('programs');
    expect(result.value.consentVersion).toBe(WAITLIST_CONSENT_VERSION);
  });

  it('requires explicit consent — truthy strings do not count', () => {
    for (const consent of [undefined, false, 'true', 1]) {
      const result = validateWaitlistInput({ ...VALID, consent });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.consent).toBe('required');
    }
  });

  it('rejects bad emails, links and overlong text per field', () => {
    const result = validateWaitlistInput({
      email: 'not-an-email',
      university: 'https://spam.example',
      degree: 'x'.repeat(121),
      consent: true,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual({ email: 'invalid', university: 'invalid', degree: 'too_long' });
  });

  it('defaults locale/source safely and tolerates non-object input', () => {
    const result = validateWaitlistInput({ ...VALID, locale: 'fr', source: 'evil' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.locale).toBe('he');
      expect(result.value.source).toBe('waitlist_page');
    }
    expect(validateWaitlistInput(null).ok).toBe(false);
    expect(validateWaitlistInput('nope').ok).toBe(false);
  });
});

describe('handleWaitlistSubmission', () => {
  it('stores a valid entry and reports first vs duplicate signup', async () => {
    const store = jest.fn(async () => ({ alreadyRegistered: false }));
    await expect(handleWaitlistSubmission(VALID, store)).resolves.toEqual({
      status: 200,
      body: { ok: true, already_registered: false },
    });
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ email: 'student@example.com' }));

    const duplicate = jest.fn(async () => ({ alreadyRegistered: true }));
    await expect(handleWaitlistSubmission(VALID, duplicate)).resolves.toEqual({
      status: 200,
      body: { ok: true, already_registered: true },
    });
  });

  it('returns 400 with field errors and never touches the store', async () => {
    const store = jest.fn(async () => ({ alreadyRegistered: false }));
    const outcome = await handleWaitlistSubmission({ ...VALID, consent: false }, store);
    expect(outcome.status).toBe(400);
    expect(outcome.body).toMatchObject({ ok: false, error: 'invalid', errors: { consent: 'required' } });
    expect(store).not.toHaveBeenCalled();
  });

  it('silently drops honeypot submissions without storing', async () => {
    const store = jest.fn(async () => ({ alreadyRegistered: false }));
    const outcome = await handleWaitlistSubmission({ ...VALID, website: 'http://bot.example' }, store);
    expect(outcome.status).toBe(200);
    expect(store).not.toHaveBeenCalled();
  });

  it('fails closed with 503 before the migration exists — never a fake success', async () => {
    const missingTable = jest.fn(async () => {
      throw Object.assign(new Error('relation "public.degree_waitlist" does not exist'), { code: '42P01' });
    });
    await expect(handleWaitlistSubmission(VALID, missingTable)).resolves.toEqual({
      status: 503,
      body: { ok: false, error: 'waitlist_unavailable' },
    });

    const noDatabase = jest.fn(async () => {
      throw Object.assign(new Error('DATABASE_URL not configured'), { code: 'no_database_url' });
    });
    const outcome = await handleWaitlistSubmission(VALID, noDatabase);
    expect(outcome.status).toBe(503);
    expect(outcome.body.ok).toBe(false);
  });
});

describe('004_degree_waitlist.sql', () => {
  const sql = fs
    .readFileSync(path.resolve(__dirname, '../../scripts/migrations/planner/004_degree_waitlist.sql'), 'utf8')
    .replace(/--.*$/gm, '');

  it('creates the table additively with consent + de-duplication', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.degree_waitlist/);
    expect(sql).toMatch(/consent_version text NOT NULL/);
    expect(sql).toMatch(/consent_at timestamptz NOT NULL/);
    expect(sql).toMatch(/UNIQUE \(email, university_norm, degree_norm\)/);
    expect(sql).not.toMatch(/DROP TABLE|ALTER TABLE public\.(?!degree_waitlist)/);
  });

  it('locks the table out of the browser Data API', () => {
    expect(sql).toMatch(/ALTER TABLE public\.degree_waitlist ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON public\.degree_waitlist FROM PUBLIC, anon, authenticated/);
    expect(sql).not.toMatch(/CREATE POLICY/);
    expect(sql).not.toMatch(/GRANT/);
  });

  it('stores no IP address, user agent or account link', () => {
    expect(sql).not.toMatch(/\bip\b|user_agent|auth\.users|user_id/i);
  });
});
