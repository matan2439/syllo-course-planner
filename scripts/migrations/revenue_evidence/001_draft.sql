-- OFFLINE DRAFT ONLY. Not in a runner. No hosted migration or spend/grant
-- authority. Apply only to synthetic rehearsals after billing tables exist.
BEGIN;
CREATE SCHEMA IF NOT EXISTS revenue_evidence_private;
REVOKE ALL ON SCHEMA revenue_evidence_private FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS revenue_evidence_private.observations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id bigint NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('sandbox','production')),
  local_fingerprint text NOT NULL CHECK (local_fingerprint ~ '^[0-9a-f]{64}$'),
  -- Fingerprint of the vetted economic projection, never a raw response.
  source_updated_at timestamptz CHECK (isfinite(source_updated_at)),
  source_digest text CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  capture_started_at timestamptz NOT NULL CHECK (isfinite(capture_started_at)),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL CHECK (status IN ('known','unknown')),
  reason text CHECK (reason IN (
    'INELIGIBLE_PAYMENT','TRANSACTION_MISMATCH','MISSING_OR_CONTRADICTORY_TOTALS',
    'ADJUSTMENTS_INCOMPLETE','ADJUSTMENT_REVIEW_REQUIRED','NON_USD_OR_UNVERIFIED_PAYOUT',
    'RETAINED_OR_CHARGEBACK_FEE','NO_POSITIVE_EARNINGS','LOCAL_CHANGED','STALE_SOURCE',
    'SOURCE_CONFLICT','STALE_CAPTURE','UNVERIFIED_SOURCE_REVISION','INELIGIBLE_LOCAL_PAYMENT'
  )),
  adjustments_complete boolean NOT NULL,
  original_earnings_usd_cents bigint,
  adjusted_earnings_usd_cents bigint,
  CHECK ((source_updated_at IS NULL) = (source_digest IS NULL)),
  CHECK (
    (status = 'known' AND reason IS NULL AND environment = 'production' AND adjustments_complete
      AND source_updated_at IS NOT NULL AND original_earnings_usd_cents IS NOT NULL
      AND adjusted_earnings_usd_cents IS NOT NULL AND original_earnings_usd_cents > 0
      AND adjusted_earnings_usd_cents > 0 AND adjusted_earnings_usd_cents <= original_earnings_usd_cents)
    OR (status = 'unknown' AND reason IS NOT NULL AND original_earnings_usd_cents IS NULL
      AND adjusted_earnings_usd_cents IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS revenue_observations_latest ON revenue_evidence_private.observations(payment_id,id DESC);
CREATE INDEX IF NOT EXISTS revenue_observations_source ON revenue_evidence_private.observations(payment_id,source_updated_at DESC,id DESC)
  WHERE source_updated_at IS NOT NULL;
CREATE OR REPLACE FUNCTION revenue_evidence_private.reject_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'Revenue evidence is append-only' USING ERRCODE='42501';
END;
$$;
DROP TRIGGER IF EXISTS revenue_observations_immutable ON revenue_evidence_private.observations;
CREATE TRIGGER revenue_observations_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.observations
FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
ALTER TABLE revenue_evidence_private.observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA revenue_evidence_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA revenue_evidence_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION revenue_evidence_private.reject_mutation() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
