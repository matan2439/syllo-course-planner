/**
 * Degree waitlist ("הרשמה מוקדמת") input contract, shared by the web form
 * (web/app/waitlist) and the API endpoint (api/waitlist.ts) so both sides
 * validate identically. Storage lives in public.degree_waitlist — see
 * scripts/migrations/planner/004_degree_waitlist.sql and docs/waitlist.md.
 *
 * Minimal data by design: email + requested university + requested degree +
 * locale + consent. No name, no IP address, no user agent, no account link.
 */

/** Bump when the consent wording shown in the form changes materially. */
export const WAITLIST_CONSENT_VERSION = '2026-12-28-v1';

export const WAITLIST_LIMITS = {
  emailMax: 254,
  universityMin: 2,
  universityMax: 120,
  degreeMin: 2,
  degreeMax: 120,
} as const;

export const WAITLIST_SOURCES = ['waitlist_page', 'programs', 'footer', 'other'] as const;
export type WaitlistSource = (typeof WAITLIST_SOURCES)[number];

export interface WaitlistEntry {
  email: string;
  university: string;
  degree: string;
  /** Lower-cased, whitespace-collapsed copies used for de-duplication. */
  universityNorm: string;
  degreeNorm: string;
  locale: 'he' | 'en';
  source: WaitlistSource;
  consentVersion: string;
}

export type WaitlistField = 'email' | 'university' | 'degree' | 'consent';
export type WaitlistValidation =
  | { ok: true; value: WaitlistEntry }
  | { ok: false; errors: Partial<Record<WaitlistField, 'required' | 'invalid' | 'too_long'>> };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Control characters and markup have no place in a university/degree name.
const FORBIDDEN_TEXT_RE = /[\u0000-\u001f\u007f<>]/;
// A waitlist entry is a name, not a link farm.
const URL_RE = /(https?:\/\/|www\.)/i;

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function normalizeWaitlistText(value: string): string {
  return value.normalize('NFKD').replace(/\s+/g, ' ').trim().toLowerCase();
}

function checkText(
  value: string,
  min: number,
  max: number,
): 'required' | 'invalid' | 'too_long' | null {
  if (!value) return 'required';
  if (value.length > max) return 'too_long';
  if (value.length < min || FORBIDDEN_TEXT_RE.test(value) || URL_RE.test(value)) return 'invalid';
  return null;
}

/**
 * Validate an untrusted waitlist submission. The honeypot field (`website`)
 * is handled by the endpoint, not here: a filled honeypot is a bot signal,
 * not a user-facing validation error.
 */
export function validateWaitlistInput(input: unknown): WaitlistValidation {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const errors: Partial<Record<WaitlistField, 'required' | 'invalid' | 'too_long'>> = {};

  const email = cleanText(body.email).toLowerCase();
  if (!email) errors.email = 'required';
  else if (email.length > WAITLIST_LIMITS.emailMax) errors.email = 'too_long';
  else if (!EMAIL_RE.test(email)) errors.email = 'invalid';

  const university = cleanText(body.university);
  const universityError = checkText(university, WAITLIST_LIMITS.universityMin, WAITLIST_LIMITS.universityMax);
  if (universityError) errors.university = universityError;

  const degree = cleanText(body.degree);
  const degreeError = checkText(degree, WAITLIST_LIMITS.degreeMin, WAITLIST_LIMITS.degreeMax);
  if (degreeError) errors.degree = degreeError;

  // Consent must be an explicit true from the checkbox — never inferred.
  if (body.consent !== true) errors.consent = 'required';

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const source = WAITLIST_SOURCES.includes(body.source as WaitlistSource)
    ? (body.source as WaitlistSource)
    : 'waitlist_page';

  return {
    ok: true,
    value: {
      email,
      university,
      degree,
      universityNorm: normalizeWaitlistText(university),
      degreeNorm: normalizeWaitlistText(degree),
      locale: body.locale === 'en' ? 'en' : 'he',
      source,
      consentVersion: WAITLIST_CONSENT_VERSION,
    },
  };
}
