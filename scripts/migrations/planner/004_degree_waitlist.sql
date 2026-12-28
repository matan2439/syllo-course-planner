-- Degree waitlist ("הרשמה מוקדמת"): a student whose university/degree is not
-- in Syllo yet asks to be told when it opens. Additive; no existing table
-- changes. NOT applied by merging this file — apply on staging first, then
-- production, only with the owner's approval (see docs/waitlist.md).
-- Until it is applied, POST /api/waitlist returns 503 waitlist_unavailable
-- and the form offers an email fallback; nothing is stored.
--
-- Minimal data: email + requested university/degree + locale + consent.
-- No name, IP address, user agent or account link is stored.
BEGIN;
CREATE TABLE IF NOT EXISTS public.degree_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL
    CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254
           AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'),
  university text NOT NULL CHECK (char_length(university) BETWEEN 2 AND 120),
  degree text NOT NULL CHECK (char_length(degree) BETWEEN 2 AND 120),
  -- Lower-cased, whitespace-collapsed copies for de-duplication/demand counts.
  university_norm text NOT NULL CHECK (char_length(university_norm) BETWEEN 2 AND 120),
  degree_norm text NOT NULL CHECK (char_length(degree_norm) BETWEEN 2 AND 120),
  locale text NOT NULL DEFAULT 'he' CHECK (locale IN ('he', 'en')),
  source text NOT NULL DEFAULT 'waitlist_page'
    CHECK (source IN ('waitlist_page', 'programs', 'footer', 'other')),
  -- Version of the consent wording the student agreed to (shared/waitlist.ts).
  consent_version text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 64),
  consent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- One row per student per requested degree; re-registering refreshes consent.
  UNIQUE (email, university_norm, degree_norm)
);
-- Demand aggregation ("which degree should we add next?") without reading emails.
CREATE INDEX IF NOT EXISTS degree_waitlist_demand_idx
  ON public.degree_waitlist (university_norm, degree_norm, created_at);
ALTER TABLE public.degree_waitlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.degree_waitlist FROM PUBLIC, anon, authenticated;
-- No browser policies: only the server endpoint (DATABASE_URL) writes, and
-- only the operator reads. Entries are never exposed through the Data API.
COMMIT;
