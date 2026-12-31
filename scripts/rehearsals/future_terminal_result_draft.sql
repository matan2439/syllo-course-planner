-- REVIEW ONLY after exact #354 86959e5. No registered migration, grants,
-- active storage retention policy, runtime configuration or provider send.
BEGIN;
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_result_requests (
 operation_id text PRIMARY KEY REFERENCES revenue_evidence_private.future_earned_bindings(operation_id),
 quote_id text UNIQUE NOT NULL REFERENCES tier_quote_rehearsal.quotes(quote_id),
 owner_id uuid NOT NULL, lot_id bigint NOT NULL, payment_id bigint NOT NULL,
 version text NOT NULL, mode text NOT NULL, endpoint text NOT NULL CHECK(endpoint IN ('conversation','course-planner')),
 context_digest text NOT NULL CHECK(context_digest ~ '^[a-f0-9]{64}$'),
 burn integer NOT NULL CHECK(burn>0), cap bigint NOT NULL CHECK(cap>0),
 program_id text NOT NULL CHECK(length(program_id) BETWEEN 1 AND 128),
 request_id uuid NOT NULL,
 body_digest text NOT NULL CHECK(body_digest ~ '^[a-f0-9]{64}$'),
 -- An account-wide key cannot rerun even on another program or route.
 UNIQUE(owner_id,request_id)
);
CREATE TABLE IF NOT EXISTS revenue_evidence_private.future_terminal_results (
 operation_id text PRIMARY KEY REFERENCES revenue_evidence_private.future_result_requests(operation_id),
 result_digest text NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
 content_type text NOT NULL CHECK(content_type IN ('application/json; charset=utf-8','text/plain; charset=utf-8')),
 body text NOT NULL CHECK(octet_length(body) BETWEEN 1 AND 262144),
 CHECK(result_digest=encode(sha256(convert_to(body,'UTF8')),'hex')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- No production retention/deletion policy. Do not let an absent/overwritten
-- result make an already debited operation unrecoverable under this proof.
DROP TRIGGER IF EXISTS future_result_request_immutable ON revenue_evidence_private.future_result_requests;
CREATE TRIGGER future_result_request_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_result_requests
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
DROP TRIGGER IF EXISTS future_terminal_result_immutable ON revenue_evidence_private.future_terminal_results;
CREATE TRIGGER future_terminal_result_immutable BEFORE UPDATE OR DELETE ON revenue_evidence_private.future_terminal_results
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.reject_mutation();
-- No future active run can open without the exact unique request envelope.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_future_result_request()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_result_requests k
    WHERE k.operation_id=NEW.operation_id AND k.quote_id=NEW.quote_id AND k.owner_id=NEW.owner_id
    AND k.lot_id=NEW.lot_id AND k.payment_id=NEW.payment_id AND k.version=NEW.version AND k.mode=NEW.mode
    AND k.endpoint=NEW.endpoint AND k.context_digest=NEW.digest AND k.burn=NEW.burn AND k.cap=NEW.cap)
 THEN RAISE EXCEPTION 'future active run requires registered idempotent request'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_result_request_gate ON revenue_evidence_private.future_active_runs;
CREATE TRIGGER future_result_request_gate BEFORE INSERT ON revenue_evidence_private.future_active_runs
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_future_result_request();
-- Guard actual #354 ready/close and final delivery. The exact immutable body
-- MUST exist in this transaction before either terminal state; not just hash.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_recoverable_terminal()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.state IN ('ready','delivered') AND OLD.state IS DISTINCT FROM NEW.state THEN
  IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_result_requests k
    JOIN revenue_evidence_private.future_terminal_results r USING(operation_id)
    WHERE k.operation_id=NEW.operation_id AND k.quote_id=NEW.quote_id AND k.owner_id=NEW.owner_id
    AND k.endpoint=NEW.endpoint AND r.result_digest=NEW.result_digest
    AND ((k.endpoint='conversation' AND r.content_type='application/json; charset=utf-8')
      OR (k.endpoint='course-planner' AND r.content_type='text/plain; charset=utf-8')))
  THEN RAISE EXCEPTION 'future terminal answer must be durably recoverable before delivery'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_recoverable_terminal_gate ON revenue_evidence_private.future_active_runs;
CREATE TRIGGER future_recoverable_terminal_gate BEFORE UPDATE OF state ON revenue_evidence_private.future_active_runs
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_recoverable_terminal();
-- Additional guard against a direct debit via old #344 settlement before
-- a future active lifecycle or result is registered. Old v2 unaffected.
CREATE OR REPLACE FUNCTION revenue_evidence_private.require_future_recoverable_debit()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.state='reserved' AND NEW.state='delivered'
   AND EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings WHERE operation_id=NEW.operation_id)
 THEN
  IF NOT EXISTS(SELECT 1 FROM revenue_evidence_private.future_active_runs a
    JOIN revenue_evidence_private.future_result_requests k USING(operation_id)
    JOIN revenue_evidence_private.future_terminal_results r USING(operation_id)
    WHERE a.operation_id=NEW.operation_id AND a.owner_id=k.owner_id AND a.quote_id=k.quote_id
     AND a.state='ready' AND a.settlement_open AND a.result_digest=r.result_digest
     AND ((k.endpoint='conversation' AND r.content_type='application/json; charset=utf-8')
       OR (k.endpoint='course-planner' AND r.content_type='text/plain; charset=utf-8')))
  THEN RAISE EXCEPTION 'future debit requires recoverable terminal answer'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS future_recoverable_debit_gate ON public.ai_operations;
CREATE TRIGGER future_recoverable_debit_gate BEFORE UPDATE OF state ON public.ai_operations
 FOR EACH ROW EXECUTE FUNCTION revenue_evidence_private.require_future_recoverable_debit();
ALTER TABLE revenue_evidence_private.future_result_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_evidence_private.future_terminal_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON revenue_evidence_private.future_result_requests,revenue_evidence_private.future_terminal_results
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION revenue_evidence_private.require_future_result_request(),
 revenue_evidence_private.require_recoverable_terminal(),revenue_evidence_private.require_future_recoverable_debit()
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
