-- DRAFT / OFFLINE REHEARSAL ONLY. Not in a migration runner.
-- Do NOT apply on hosted databases, register releases or activate customer
-- acceptance before legal sign-off, archive verification and DB review.
-- No release, approval or receipt is inserted by this migration.
BEGIN;

CREATE SCHEMA IF NOT EXISTS site_terms_private;
REVOKE ALL ON SCHEMA site_terms_private FROM PUBLIC, anon, authenticated, service_role;

-- Version-pinned manifest metadata only. Actual document bytes MUST be
-- archived and served unchanged by a separately reviewed publication process.
CREATE TABLE IF NOT EXISTS site_terms_private.documents (
  version text PRIMARY KEY CHECK (version ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$' AND version !~* 'draft'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$')
);

-- Registration is a separate, privileged, reviewed publication step. The
-- application runtime must never promote drafts or register releases itself.
CREATE TABLE IF NOT EXISTS site_terms_private.approved_releases (
  fingerprint text PRIMARY KEY CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  release_id text NOT NULL UNIQUE CHECK (release_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$' AND release_id !~* 'draft'),
  terms_version text NOT NULL REFERENCES site_terms_private.documents(version) ON DELETE RESTRICT,
  privacy_version text NOT NULL REFERENCES site_terms_private.documents(version) ON DELETE RESTRICT,
  presentation_version text NOT NULL CHECK (presentation_version = 'site-terms-checkbox-v1'),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(approved_at)),
  CHECK (terms_version <> privacy_version)
);

-- A separate publication pointer fences stale workers that still carry a
-- previously approved manifest. No row means no currently active release.
-- Only a reviewed operator may change it; the runtime can at most read it.
CREATE TABLE IF NOT EXISTS site_terms_private.active_release (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  fingerprint text NOT NULL REFERENCES site_terms_private.approved_releases(fingerprint) ON DELETE RESTRICT
);

-- No raw user UUID, email, IP, user agent, cookie, signature, challenge or
-- foreign key back to auth.users. Owner keys are pseudonymous, not anonymous.
CREATE TABLE IF NOT EXISTS site_terms_private.receipts (
  owner_key text NOT NULL CHECK (owner_key ~ '^[0-9a-f]{64}$'),
  release_fingerprint text NOT NULL REFERENCES site_terms_private.approved_releases(fingerprint) ON DELETE RESTRICT,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(accepted_at)),
  method text NOT NULL DEFAULT 'affirmative_checkbox_submit' CHECK (method = 'affirmative_checkbox_submit'),
  PRIMARY KEY (owner_key, release_fingerprint)
);

-- A runtime operation can insert, never overwrite. Retention and erasure
-- must be approved and implemented separately; this draft does NOT establish
-- a lawful retention period or authorize indefinite post-deletion storage.
CREATE OR REPLACE FUNCTION site_terms_private.reject_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Site terms archive and receipts are append-only' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS documents_immutable ON site_terms_private.documents;
CREATE TRIGGER documents_immutable BEFORE UPDATE OR DELETE ON site_terms_private.documents
  FOR EACH ROW EXECUTE FUNCTION site_terms_private.reject_mutation();
DROP TRIGGER IF EXISTS releases_immutable ON site_terms_private.approved_releases;
CREATE TRIGGER releases_immutable BEFORE UPDATE OR DELETE ON site_terms_private.approved_releases
  FOR EACH ROW EXECUTE FUNCTION site_terms_private.reject_mutation();
DROP TRIGGER IF EXISTS receipts_immutable ON site_terms_private.receipts;
CREATE TRIGGER receipts_immutable BEFORE UPDATE OR DELETE ON site_terms_private.receipts
  FOR EACH ROW EXECUTE FUNCTION site_terms_private.reject_mutation();

ALTER TABLE site_terms_private.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_terms_private.approved_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_terms_private.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_terms_private.active_release ENABLE ROW LEVEL SECURITY;
-- No policies/grants for browser roles, including bypass-RLS service_role.
REVOKE ALL ON ALL TABLES IN SCHEMA site_terms_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION site_terms_private.reject_mutation() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
