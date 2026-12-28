-- OFFLINE SYNTHETIC REHEARSAL ONLY. Not registered in any migration runner.
-- No production roles, authorization, actual remittances, model or checkout wiring.
BEGIN;
CREATE TABLE IF NOT EXISTS revenue_evidence_private.exposure_rehearsal_budgets (
  payment_id bigint PRIMARY KEY REFERENCES public.payments(id) ON DELETE RESTRICT,
  max_total_nano_usd bigint NOT NULL CHECK(max_total_nano_usd > 0 AND max_total_nano_usd <= 999999999999999999),
  max_operation_nano_usd bigint NOT NULL CHECK(max_operation_nano_usd > 0 AND max_operation_nano_usd <= max_total_nano_usd),
  minimum_remainder_nano_usd bigint NOT NULL CHECK(minimum_remainder_nano_usd > 0 AND minimum_remainder_nano_usd <= 999999999999999999),
  reserved_nano_usd bigint NOT NULL DEFAULT 0 CHECK(reserved_nano_usd >= 0 AND reserved_nano_usd <= max_total_nano_usd)
);
CREATE TABLE IF NOT EXISTS revenue_evidence_private.exposure_rehearsal_holds (
  -- Opaque operation id; no user/pricing payload, no promise of retention policy.
  operation_id text PRIMARY KEY,
  payment_id bigint NOT NULL REFERENCES revenue_evidence_private.exposure_rehearsal_budgets(payment_id) ON DELETE RESTRICT,
  reserved_nano_usd bigint NOT NULL CHECK(reserved_nano_usd > 0),
  observed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS exposure_rehearsal_holds_payment ON revenue_evidence_private.exposure_rehearsal_holds(payment_id);
DROP TRIGGER IF EXISTS exposure_rehearsal_holds_immutable ON revenue_evidence_private.exposure_rehearsal_holds;
CREATE TRIGGER exposure_rehearsal_holds_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.exposure_rehearsal_holds
FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
ALTER TABLE revenue_evidence_private.exposure_rehearsal_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_evidence_private.exposure_rehearsal_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON revenue_evidence_private.exposure_rehearsal_budgets,revenue_evidence_private.exposure_rehearsal_holds
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
