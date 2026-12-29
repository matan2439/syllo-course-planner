-- REVIEW ONLY after exact #351. No registered migration, runtime roles or data.
BEGIN;
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_active_runs (
 operation_id text PRIMARY KEY REFERENCES revenue_evidence_private.future_earned_bindings(operation_id),
 run_id uuid UNIQUE NOT NULL, quote_id text NOT NULL REFERENCES tier_quote_rehearsal.quotes(quote_id),
 owner_id uuid NOT NULL, lot_id bigint NOT NULL, payment_id bigint NOT NULL,
 version text NOT NULL, mode text NOT NULL, endpoint text NOT NULL, digest text NOT NULL,
 burn integer NOT NULL CHECK(burn>0), cap bigint NOT NULL CHECK(cap>0),
 lease_expires_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','ready','delivered','released','reconcile')),
 result_digest text CHECK(result_digest ~ '^[a-f0-9]{64}$'),
 settlement_open boolean NOT NULL DEFAULT false,
 CHECK(state NOT IN ('ready','delivered') OR result_digest IS NOT NULL)
);
CREATE OR REPLACE FUNCTION revenue_evidence_private.future_active_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'active run immutable identity'; END IF;
 IF (to_jsonb(NEW)-ARRAY['state','result_digest','settlement_open'])<>(to_jsonb(OLD)-ARRAY['state','result_digest','settlement_open'])
 OR (OLD.result_digest IS NOT NULL AND NEW.result_digest IS DISTINCT FROM OLD.result_digest)
 OR (OLD.result_digest IS NULL AND NEW.result_digest IS NOT NULL AND NOT(OLD.state='open' AND NEW.state='ready'))
 OR NOT(OLD.state=NEW.state OR (OLD.state='open' AND NEW.state IN ('ready','released','reconcile'))
   OR (OLD.state='ready' AND NEW.state IN ('delivered','reconcile')))
 THEN RAISE EXCEPTION 'active run immutable identity or terminal state'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_active_identity ON revenue_evidence_private.future_active_runs;
CREATE TRIGGER future_active_identity BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_active_runs
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.future_active_identity();

-- Actual #351 inserts only for the exact already-open run; no restart after
-- ready/closed/reconcile or after lease expiry. Same global lock in claim RPC.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_active_future_run()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_active_runs r
    JOIN tier_quote_rehearsal.bindings b USING(operation_id)
    WHERE r.operation_id=NEW.operation_id AND r.run_id=NEW.run_id AND r.state='open'
    AND clock_timestamp()<r.lease_expires_at AND r.quote_id=b.quote_id AND r.owner_id=b.owner_id
    AND r.lot_id=b.lot_id AND r.payment_id=b.payment_id AND r.mode=b.mode AND r.endpoint=b.endpoint
    AND r.version=b.version AND r.digest=b.digest AND r.burn=b.burn AND r.cap=b.cap)
 THEN RAISE EXCEPTION 'future wire requires exact open active lifecycle'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_active_wire_run ON revenue_evidence_private.future_wire_runs;
CREATE TRIGGER future_active_wire_run BEFORE INSERT ON revenue_evidence_private.future_wire_runs
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_active_future_run();
DROP TRIGGER IF EXISTS future_active_wire_claim ON revenue_evidence_private.future_wire_claims;
CREATE TRIGGER future_active_wire_claim BEFORE INSERT ON revenue_evidence_private.future_wire_claims
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_active_future_run();

-- Neither direct #344 settlement nor legacy release may prematurely change
-- a future active operation. The exact lifecycle RPC opens this narrowly
-- around the actual #344 settlement; rollback closes it as well.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_future_active_settlement()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r revenue_evidence_private.future_active_runs%ROWTYPE;
BEGIN
 IF OLD.state='reserved' AND NEW.state IN ('delivered','released') THEN
  SELECT * INTO r FROM revenue_evidence_private.future_active_runs WHERE operation_id=NEW.operation_id;
  IF FOUND AND (NOT r.settlement_open OR (NEW.state='delivered' AND r.state<>'ready')
    OR (NEW.state='released' AND r.state<>'open'))
  THEN RAISE EXCEPTION 'future active lifecycle settlement required'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_active_settlement_guard ON public.ai_operations;
CREATE TRIGGER future_active_settlement_guard BEFORE UPDATE OF state ON public.ai_operations
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_future_active_settlement();

-- Only a private trusted server-side lifecycle caller. Inputs are exact
-- server-owned identity, result digest is a synthetic verified consumer
-- delivery receipt (not client data, not proof of durable retrieval).
CREATE OR REPLACE FUNCTION revenue_evidence_private.advance_future_active_run(
 p_owner uuid,p_op text,p_quote text,p_run uuid,p_lot bigint,p_payment bigint,p_version text,p_mode text,p_endpoint text,
 p_digest text,p_burn integer,p_cap bigint,p_action text,p_result_digest text
) RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE b tier_quote_rehearsal.bindings%ROWTYPE; r revenue_evidence_private.future_active_runs%ROWTYPE;
 pol public.provider_budget_policy%ROWTYPE; o public.ai_operations%ROWTYPE; lease timestamptz; done text;
 pending boolean; count_attempts bigint; all_completed boolean; native_exists boolean; current_backing boolean;
BEGIN
 IF p_action NOT IN ('open','ready','deliver','abort') OR p_run IS NULL THEN RETURN 'denied'; END IF;
 -- Same policy lock as #265/#351; then payment/account/op/lot; terminal
 -- settlement and provider close serialize with all claim transactions.
 UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton RETURNING * INTO pol;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 PERFORM 1 FROM public.payments WHERE id=p_payment FOR UPDATE;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 PERFORM 1 FROM public.credit_accounts WHERE user_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 SELECT * INTO o FROM public.ai_operations WHERE operation_id=p_op FOR UPDATE;
 IF NOT FOUND OR o.user_id IS DISTINCT FROM p_owner THEN RETURN 'denied'; END IF;
 PERFORM 1 FROM public.credit_lots WHERE id=p_lot FOR UPDATE;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 SELECT * INTO b FROM tier_quote_rehearsal.bindings WHERE operation_id=p_op;
 IF NOT FOUND OR b.owner_id IS DISTINCT FROM p_owner OR b.quote_id IS DISTINCT FROM p_quote
  OR b.lot_id IS DISTINCT FROM p_lot OR b.payment_id IS DISTINCT FROM p_payment OR b.version IS DISTINCT FROM p_version
  OR b.mode IS DISTINCT FROM p_mode OR b.endpoint IS DISTINCT FROM p_endpoint OR b.digest IS DISTINCT FROM p_digest
  OR b.burn IS DISTINCT FROM p_burn OR b.cap IS DISTINCT FROM p_cap
  OR o.credits IS DISTINCT FROM b.burn OR o.pricing_version IS DISTINCT FROM b.version OR o.endpoint IS DISTINCT FROM b.endpoint
  OR NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_earned_bindings e
    JOIN revenue_evidence_private.exposure_rehearsal_holds h USING(operation_id)
    WHERE e.operation_id=p_op AND e.quote_id=b.quote_id AND e.owner_id=b.owner_id AND e.lot_id=b.lot_id
      AND e.payment_id=b.payment_id AND e.version=b.version AND e.burn=b.burn AND e.cap=b.cap
      AND h.payment_id=b.payment_id AND h.reserved_nano_usd=b.cap)
  OR (SELECT count(*) FROM public.ai_operation_lots WHERE operation_id=p_op)<>1
  OR NOT EXISTS(SELECT 1 FROM public.ai_operation_lots WHERE operation_id=p_op AND lot_id=p_lot AND amount=p_burn)
 THEN RETURN 'denied'; END IF;
 SELECT * INTO r FROM revenue_evidence_private.future_active_runs WHERE operation_id=p_op FOR UPDATE;
 IF p_action='open' THEN
  IF FOUND OR o.state<>'reserved' OR NOT pol.enabled OR pol.freeze_reason IS NOT NULL
   OR pol.payment_environment<>'production' OR EXISTS(SELECT 1 FROM public.provider_reply_budgets WHERE operation_id=p_op)
   OR NOT EXISTS(SELECT 1 FROM tier_quote_rehearsal.policies WHERE version=p_version AND enabled)
  THEN RETURN 'denied'; END IF;
  SELECT LEAST(expires_at,clock_timestamp()+interval '4 minutes') INTO lease FROM tier_quote_rehearsal.quotes WHERE quote_id=p_quote;
  IF NOT FOUND OR clock_timestamp()>=lease THEN RETURN 'denied'; END IF;
  INSERT INTO revenue_evidence_private.future_active_runs(operation_id,run_id,quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,digest,burn,cap,lease_expires_at)
   VALUES(p_op,p_run,p_quote,p_owner,p_lot,p_payment,p_version,p_mode,p_endpoint,p_digest,p_burn,p_cap,lease);
  RETURN 'opened_accounting_only';
 END IF;
 IF NOT FOUND OR r.run_id IS DISTINCT FROM p_run THEN RETURN 'denied'; END IF;
 IF r.state='delivered' THEN
  IF p_action='deliver' AND p_result_digest=r.result_digest AND o.state='delivered' THEN RETURN 'already_delivered'; END IF;
  RETURN 'denied';
 END IF;
 IF r.state IN ('released','reconcile') OR o.state<>'reserved' THEN RETURN 'denied'; END IF;
 SELECT count(*),COALESCE(bool_or(state<>'settled'),false),
  COALESCE(bool_and(state='settled' AND terminal_status='completed'),false)
 INTO count_attempts,pending,all_completed FROM public.provider_reply_attempts WHERE operation_id=p_op;
 SELECT EXISTS(SELECT 1 FROM public.provider_reply_budgets WHERE operation_id=p_op AND run_id=p_run) INTO native_exists;
 -- Revalidate under the payment/account/lot locks, AFTER any waiter wakes.
 -- A completed provider round is not a guarantee that the payment or cash
 -- evidence is still eligible. Before exposing a buffered answer, deny.
 -- After ready, possible visibility means a financial change goes to
 -- reconciliation; never auto-consume or auto-release paid rights.
 SELECT EXISTS(
   SELECT 1 FROM public.payments p
   JOIN public.credit_lots l ON l.id=p.lot_id AND l.payment_id=p.id
   JOIN public.profiles pr ON pr.id=p.user_id
   JOIN revenue_evidence_private.future_cash_receipts c ON c.payment_id=p.id
   JOIN LATERAL (SELECT * FROM revenue_evidence_private.observations WHERE payment_id=p.id ORDER BY id DESC LIMIT 1) evidence ON true
   WHERE p.id=p_payment AND p.lot_id=p_lot AND p.user_id=p_owner AND l.user_id=p_owner
     AND p.environment='production' AND p.checkout_state='completed' AND p.dispute_state='none'
     AND p.refunded_amount=0 AND l.source_class='purchased' AND l.state='active'
     AND l.revoke_pending=0 AND l.credits_reserved>=p_burn
     AND pr.payment_risk_state='normal' AND NOT pr.billing_exempt
     AND evidence.status='known' AND evidence.adjustments_complete
     AND evidence.local_fingerprint=c.local_fingerprint AND evidence.source_digest=c.source_digest
     AND evidence.capture_started_at>=clock_timestamp()-interval '60 seconds'
     AND p.updated_at<=evidence.recorded_at
     AND c.reconciled_at BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
     AND NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_cash_invalidations i WHERE i.payment_id=p.id)
     AND NOT EXISTS(SELECT 1 FROM public.payment_adjustments a WHERE a.payment_id=p.id AND a.status NOT IN ('rejected','reversed'))
     AND NOT EXISTS(SELECT 1 FROM public.billing_alerts a WHERE a.payment_id=p.id AND a.status='open')
 ) INTO current_backing;
 IF p_action='ready' THEN
  IF r.state<>'open' OR NOT current_backing OR clock_timestamp()>=r.lease_expires_at OR count_attempts<1 OR pending OR NOT all_completed
    OR p_result_digest IS NULL OR p_result_digest !~ '^[a-f0-9]{64}$'
    OR NOT EXISTS(SELECT 1 FROM public.provider_reply_budgets WHERE operation_id=p_op AND run_id=p_run
      AND closed_at IS NULL AND NOT blocked AND clock_timestamp()<lease_expires_at)
    OR (SELECT count(*) FROM revenue_evidence_private.future_wire_claims WHERE operation_id=p_op AND run_id=p_run)<>count_attempts
  THEN RETURN 'denied'; END IF;
  done:=public.close_provider_reply_run(p_owner,p_op,p_run);
  IF done<>'closed' THEN RAISE EXCEPTION 'close unconfirmed'; END IF;
  UPDATE revenue_evidence_private.future_active_runs SET state='ready',result_digest=p_result_digest WHERE operation_id=p_op;
  RETURN 'ready_no_debit';
 END IF;
 IF p_action='deliver' THEN
  IF r.state<>'ready' OR p_result_digest IS DISTINCT FROM r.result_digest OR pending OR NOT all_completed
   OR NOT EXISTS(SELECT 1 FROM public.provider_reply_budgets WHERE operation_id=p_op AND run_id=p_run AND closed_at IS NOT NULL)
  THEN RETURN 'denied'; END IF;
  IF NOT current_backing THEN
   UPDATE revenue_evidence_private.future_active_runs SET state='reconcile' WHERE operation_id=p_op;
   RETURN 'reconcile';
  END IF;
  UPDATE revenue_evidence_private.future_active_runs SET settlement_open=true WHERE operation_id=p_op;
  SELECT status INTO done FROM tier_quote_rehearsal.settle_bound_quote(p_owner,p_op,p_quote,p_version,p_mode,p_endpoint,p_digest,true);
  IF done<>'delivered' THEN RAISE EXCEPTION 'terminal settlement unconfirmed'; END IF;
  UPDATE revenue_evidence_private.future_active_runs SET settlement_open=false,state='delivered' WHERE operation_id=p_op;
  RETURN 'delivered';
 END IF;
 -- Abort is deliberately conservative. If ready, output could already have
 -- become visible; or if an attempt is held/uncertain, outcome not confirmed.
 -- No automatic debit/release here; preserve full reservation/exposure.
 IF native_exists THEN
  done:=public.close_provider_reply_run(p_owner,p_op,p_run);
  IF done<>'closed' THEN RAISE EXCEPTION 'close unconfirmed'; END IF;
 END IF;
 IF r.state='ready' OR pending THEN
  UPDATE revenue_evidence_private.future_active_runs SET state='reconcile' WHERE operation_id=p_op;
  RETURN 'reconcile';
 END IF;
 -- Only still-open buffered execution with no delivery preparation and no
 -- unconfirmed native attempt may release credits. Monetary exposure remains.
 UPDATE revenue_evidence_private.future_active_runs SET settlement_open=true WHERE operation_id=p_op;
 SELECT status INTO done FROM tier_quote_rehearsal.settle_bound_quote(p_owner,p_op,p_quote,p_version,p_mode,p_endpoint,p_digest,false);
 IF done<>'released' THEN RAISE EXCEPTION 'unstarted/buffered release unconfirmed'; END IF;
 UPDATE revenue_evidence_private.future_active_runs SET settlement_open=false,state='released' WHERE operation_id=p_op;
 RETURN 'released';
END $$;
ALTER TABLE revenue_evidence_private.future_active_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON revenue_evidence_private.future_active_runs FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION revenue_evidence_private.future_active_identity(),revenue_evidence_private.require_active_future_run(),
 revenue_evidence_private.require_future_active_settlement(),
 revenue_evidence_private.advance_future_active_run(uuid,text,text,uuid,bigint,bigint,text,text,text,text,integer,bigint,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
