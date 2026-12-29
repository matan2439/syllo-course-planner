-- REVIEW ONLY after exact #265/#348 private schemas. No runtime grants/policy.
BEGIN;
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_wire_runs (
 operation_id text PRIMARY KEY REFERENCES revenue_evidence_private.future_earned_bindings(operation_id),
 run_id uuid UNIQUE NOT NULL, quote_id text NOT NULL REFERENCES tier_quote_rehearsal.quotes(quote_id),
 cap bigint NOT NULL CHECK(cap>0),
 FOREIGN KEY(operation_id) REFERENCES public.provider_reply_budgets(operation_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_wire_claims (
 attempt_id uuid PRIMARY KEY,
 operation_id text NOT NULL REFERENCES revenue_evidence_private.future_wire_runs(operation_id),
 run_id uuid NOT NULL,
 wire_digest text NOT NULL CHECK(wire_digest ~ '^[a-f0-9]{64}$'),
 count_digest text NOT NULL CHECK(count_digest ~ '^[a-f0-9]{64}$'),
 method text NOT NULL CHECK(method='POST'),
 destination text NOT NULL CHECK(destination='https://api.openai.com/v1/responses'),
 provider text NOT NULL CHECK(provider='openai'),
 model text NOT NULL CHECK(model='gpt-6-sol'),
 service_tier text NOT NULL CHECK(service_tier='default'),
 rate_version text NOT NULL CHECK(rate_version='sol-standard-2026-12-27-cushion-v1'),
 counted_input integer NOT NULL CHECK(counted_input BETWEEN 1 AND 272000),
 output_limit integer NOT NULL CHECK(output_limit BETWEEN 512 AND 4096),
 held_nano_usd bigint NOT NULL CHECK(held_nano_usd BETWEEN 1 AND 300000000),
 CHECK(held_nano_usd=counted_input::bigint*2750+output_limit::bigint*11000),
 UNIQUE(operation_id,wire_digest),
 FOREIGN KEY(attempt_id) REFERENCES public.provider_reply_attempts(attempt_id) DEFERRABLE INITIALLY DEFERRED
);
DROP TRIGGER IF EXISTS future_wire_run_immutable ON revenue_evidence_private.future_wire_runs;
CREATE TRIGGER future_wire_run_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_wire_runs
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
DROP TRIGGER IF EXISTS future_wire_claim_immutable ON revenue_evidence_private.future_wire_claims;
CREATE TRIGGER future_wire_claim_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_wire_claims
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();

-- Existing #265 one-credit funcs cannot create an independent run or attempt
-- for any future grant, including future Basic. Legacy v2 remains unchanged.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_future_wire_run()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings WHERE operation_id=NEW.operation_id)
 OR EXISTS(SELECT 1 FROM public.ai_operation_lots ol JOIN tier_quote_rehearsal.grants g ON g.lot_id=ol.lot_id WHERE ol.operation_id=NEW.operation_id) THEN
  IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_wire_runs r
      JOIN revenue_evidence_private.future_earned_bindings e USING(operation_id)
      JOIN tier_quote_rehearsal.bindings b USING(operation_id)
      WHERE r.operation_id=NEW.operation_id AND r.run_id=NEW.run_id
      AND r.quote_id=b.quote_id AND e.quote_id=b.quote_id AND r.cap=e.cap AND e.cap=b.cap
      AND NEW.account_key=public.provider_budget_key(b.owner_id) AND NEW.payment_environment='production')
   THEN RAISE EXCEPTION 'future operation requires bound wire run'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_future_wire_claim()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings WHERE operation_id=NEW.operation_id)
 OR EXISTS(SELECT 1 FROM public.ai_operation_lots ol JOIN tier_quote_rehearsal.grants g ON g.lot_id=ol.lot_id WHERE ol.operation_id=NEW.operation_id) THEN
  IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_wire_claims c
      JOIN revenue_evidence_private.future_wire_runs r USING(operation_id)
      JOIN public.provider_reply_budgets b USING(operation_id)
      WHERE c.attempt_id=NEW.attempt_id AND c.operation_id=NEW.operation_id
      AND c.run_id=r.run_id AND c.run_id=b.run_id AND c.rate_version=b.rate_version
      AND c.counted_input=NEW.counted_input AND c.output_limit=NEW.output_limit
      AND c.held_nano_usd=NEW.reserved_nano_usd)
   THEN RAISE EXCEPTION 'future attempt requires exact wire claim'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_wire_run_guard ON public.provider_reply_budgets;
CREATE TRIGGER future_wire_run_guard BEFORE INSERT ON public.provider_reply_budgets
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_future_wire_run();
DROP TRIGGER IF EXISTS future_wire_attempt_guard ON public.provider_reply_attempts;
CREATE TRIGGER future_wire_attempt_guard BEFORE INSERT ON public.provider_reply_attempts
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_future_wire_claim();

-- Old exposure calculations must never treat delivered future Basic as old
-- one-unit backing. Reuse the exact #265 legacy predicate unchanged and
-- conservatively account every future cost as exposure in legacy paths.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='provider_budget_paid_backing_legacy_rehearsal') THEN
  ALTER FUNCTION public.provider_budget_paid_backing(text,text,boolean) RENAME TO provider_budget_paid_backing_legacy_rehearsal;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.provider_budget_paid_backing(p_operation text,p_environment text,p_reserved boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings WHERE operation_id=p_operation)
 AND NOT EXISTS(SELECT 1 FROM public.ai_operation_lots ol JOIN tier_quote_rehearsal.grants g ON g.lot_id=ol.lot_id WHERE ol.operation_id=p_operation)
 AND public.provider_budget_paid_backing_legacy_rehearsal(p_operation,p_environment,p_reserved)
$$;

ALTER TABLE revenue_evidence_private.future_wire_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_evidence_private.future_wire_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON revenue_evidence_private.future_wire_runs,revenue_evidence_private.future_wire_claims FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION revenue_evidence_private.require_future_wire_run(),revenue_evidence_private.require_future_wire_claim(),
 public.provider_budget_paid_backing(text,text,boolean), public.provider_budget_paid_backing_legacy_rehearsal(text,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
