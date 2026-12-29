-- Review-only extension after EXACT #344 and #270 SQL in disposable database.
-- No runtime roles, ingestion, policy seeds, registered migration or dispatch.
BEGIN;
-- Deliberately only a whole, exclusively attributable, bank-settled USD
-- remittance. Never split an aggregate bank transfer across payments without
-- a separate reviewed allocation model. Fixture rows are not real proof.
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_cash_receipts (
 payment_id bigint PRIMARY KEY REFERENCES public.payments(id),
 transfer_digest text UNIQUE NOT NULL CHECK(transfer_digest ~ '^[a-f0-9]{64}$'),
 payout_digest text UNIQUE NOT NULL CHECK(payout_digest ~ '^[a-f0-9]{64}$'),
 evidence_digest text UNIQUE NOT NULL CHECK(evidence_digest ~ '^[a-f0-9]{64}$'),
 local_fingerprint text NOT NULL CHECK(local_fingerprint ~ '^[a-f0-9]{64}$'),
 source_digest text NOT NULL CHECK(source_digest ~ '^[a-f0-9]{64}$'),
 settled_at timestamptz NOT NULL CHECK(isfinite(settled_at)),
 reconciled_at timestamptz NOT NULL CHECK(isfinite(reconciled_at) AND reconciled_at>=settled_at),
 settled_net_nano_usd bigint NOT NULL CHECK(settled_net_nano_usd BETWEEN 1 AND 999999999999999999)
);
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_cash_invalidations (
 payment_id bigint PRIMARY KEY REFERENCES revenue_evidence_private.future_cash_receipts(payment_id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- The same payment lock serializes reconciliation/invalidation and admission.
CREATE OR REPLACE FUNCTION revenue_evidence_private.lock_future_cash_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM public.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown payment'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_cash_receipt_lock ON revenue_evidence_private.future_cash_receipts;
CREATE TRIGGER future_cash_receipt_lock BEFORE INSERT ON revenue_evidence_private.future_cash_receipts
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.lock_future_cash_payment();
DROP TRIGGER IF EXISTS future_cash_invalidation_lock ON revenue_evidence_private.future_cash_invalidations;
CREATE TRIGGER future_cash_invalidation_lock BEFORE INSERT ON revenue_evidence_private.future_cash_invalidations
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.lock_future_cash_payment();
DROP TRIGGER IF EXISTS future_cash_receipt_immutable ON revenue_evidence_private.future_cash_receipts;
CREATE TRIGGER future_cash_receipt_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_cash_receipts
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
DROP TRIGGER IF EXISTS future_cash_invalidation_immutable ON revenue_evidence_private.future_cash_invalidations;
CREATE TRIGGER future_cash_invalidation_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_cash_invalidations
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();

CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_earned_bindings (
 operation_id text PRIMARY KEY REFERENCES tier_quote_rehearsal.bindings(operation_id),
 quote_id text UNIQUE NOT NULL REFERENCES tier_quote_rehearsal.quotes(quote_id),
 payment_id bigint NOT NULL REFERENCES revenue_evidence_private.future_cash_receipts(payment_id),
 lot_id bigint NOT NULL REFERENCES public.credit_lots(id),
 owner_id uuid NOT NULL, version text NOT NULL,
 burn integer NOT NULL CHECK(burn>0),
 cap bigint NOT NULL CHECK(cap>0),
 observation_id bigint NOT NULL REFERENCES revenue_evidence_private.observations(id)
);
DROP TRIGGER IF EXISTS future_earned_binding_immutable ON revenue_evidence_private.future_earned_bindings;
CREATE TRIGGER future_earned_binding_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_earned_bindings
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();

-- Old #270 function assumes one credit, including a basic future quote that
-- happens to have one credit. It must not insert a future-lot exposure without
-- the new exact binding. Old v2 operations use the original path unchanged.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_future_earned_binding()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings WHERE operation_id=NEW.operation_id)
 OR EXISTS(SELECT 1 FROM public.ai_operation_lots ol JOIN tier_quote_rehearsal.grants g ON g.lot_id=ol.lot_id
    WHERE ol.operation_id=NEW.operation_id) THEN
  IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_earned_bindings x
    JOIN tier_quote_rehearsal.bindings b USING(operation_id)
    JOIN revenue_evidence_private.future_cash_receipts c ON c.payment_id=x.payment_id
    JOIN revenue_evidence_private.observations o ON o.id=x.observation_id AND o.payment_id=x.payment_id
    WHERE x.operation_id=NEW.operation_id AND x.quote_id=b.quote_id AND x.owner_id=b.owner_id
      AND x.payment_id=b.payment_id AND x.lot_id=b.lot_id AND x.version=b.version
      AND x.burn=b.burn AND x.cap=b.cap AND NEW.payment_id=x.payment_id AND NEW.reserved_nano_usd=x.cap
      AND o.status='known' AND o.adjustments_complete
      AND o.id=(SELECT max(id) FROM revenue_evidence_private.observations WHERE payment_id=x.payment_id)
      AND o.source_digest=c.source_digest AND o.local_fingerprint=c.local_fingerprint
      AND o.capture_started_at>=clock_timestamp()-interval '60 seconds'
      AND c.reconciled_at BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_cash_invalidations i WHERE i.payment_id=x.payment_id))
  THEN RAISE EXCEPTION 'future grant requires exact earned binding'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_earned_hold_guard ON revenue_evidence_private.exposure_rehearsal_holds;
CREATE TRIGGER future_earned_hold_guard BEFORE INSERT ON revenue_evidence_private.exposure_rehearsal_holds
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_future_earned_binding();

ALTER TABLE revenue_evidence_private.future_cash_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_evidence_private.future_cash_invalidations ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_evidence_private.future_earned_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON revenue_evidence_private.future_cash_receipts,revenue_evidence_private.future_cash_invalidations,
 revenue_evidence_private.future_earned_bindings FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION revenue_evidence_private.lock_future_cash_payment(),revenue_evidence_private.require_future_earned_binding()
 FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
