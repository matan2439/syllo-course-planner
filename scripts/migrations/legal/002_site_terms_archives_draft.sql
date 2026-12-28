-- DRAFT ONLY. No approved text, active release or receipt is inserted.
-- Reviewed operator registration must archive the exact approved UTF-8 bytes.
BEGIN;
CREATE TABLE IF NOT EXISTS site_terms_private.document_archives (
  version text PRIMARY KEY REFERENCES site_terms_private.documents(version) ON DELETE RESTRICT,
  content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 524288)
);
DROP TRIGGER IF EXISTS archives_immutable ON site_terms_private.document_archives;
CREATE TRIGGER archives_immutable BEFORE UPDATE OR DELETE ON site_terms_private.document_archives
  FOR EACH ROW EXECUTE FUNCTION site_terms_private.reject_mutation();
ALTER TABLE site_terms_private.document_archives ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_terms_private.document_archives FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
