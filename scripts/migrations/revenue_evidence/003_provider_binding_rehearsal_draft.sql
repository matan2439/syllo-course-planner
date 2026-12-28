-- OFFLINE ONLY: apply AFTER exact #265 draft 006 and #270 drafts 001/002,
-- only in a synthetic DB. No migration runner, public roles or dispatch.
BEGIN;
CREATE TABLE IF NOT EXISTS revenue_evidence_private.provider_run_rehearsal_bindings (
  operation_id text PRIMARY KEY REFERENCES revenue_evidence_private.exposure_rehearsal_holds(operation_id) ON DELETE RESTRICT
    REFERENCES public.provider_reply_budgets(operation_id) ON DELETE RESTRICT,
  run_id uuid NOT NULL UNIQUE,
  account_key text NOT NULL CHECK(account_key ~ '^[0-9a-f]{64}$'),
  payment_id bigint NOT NULL,
  lot_id bigint NOT NULL,
  limit_nano_usd bigint NOT NULL CHECK(limit_nano_usd BETWEEN 1 AND 300000000),
  payment_environment text NOT NULL CHECK(payment_environment='production'),
  rate_version text NOT NULL CHECK(rate_version='sol-standard-2026-12-27-cushion-v1'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DROP TRIGGER IF EXISTS provider_run_rehearsal_immutable ON revenue_evidence_private.provider_run_rehearsal_bindings;
CREATE TRIGGER provider_run_rehearsal_immutable BEFORE UPDATE OR DELETE
ON revenue_evidence_private.provider_run_rehearsal_bindings
FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
ALTER TABLE revenue_evidence_private.provider_run_rehearsal_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON revenue_evidence_private.provider_run_rehearsal_bindings FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
