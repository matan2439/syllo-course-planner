-- REVIEW ONLY. Apply solely in isolated synthetic PG after billing/001..005.
-- No migration registration, runtime import, policy seeds or production grants.
BEGIN;
CREATE SCHEMA IF NOT EXISTS tier_quote_rehearsal;
REVOKE ALL ON SCHEMA tier_quote_rehearsal FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS tier_quote_rehearsal.policies (
 version text PRIMARY KEY, enabled boolean NOT NULL DEFAULT false, provider text NOT NULL,
 model text NOT NULL, service_tier text NOT NULL,
 cap_per_credit bigint NOT NULL CHECK (cap_per_credit BETWEEN 1 AND 1000000000),
 max_quote_age integer NOT NULL CHECK (max_quote_age BETWEEN 1 AND 3600)
);
CREATE TABLE IF NOT EXISTS tier_quote_rehearsal.packages (
 version text REFERENCES tier_quote_rehearsal.policies(version), package_id text,
 package_version integer CHECK(package_version>2), -- not existing v1/v2 rights
 tier_rank integer NOT NULL CHECK(tier_rank BETWEEN 1 AND 3),
 credits integer NOT NULL CHECK(credits BETWEEN 1 AND 1000),
 PRIMARY KEY(version,package_id,package_version)
);
CREATE TABLE IF NOT EXISTS tier_quote_rehearsal.actions (
 version text REFERENCES tier_quote_rehearsal.policies(version), mode text,
 endpoint text NOT NULL CHECK(endpoint IN ('conversation','course-planner')),
 required_rank integer NOT NULL CHECK(required_rank BETWEEN 1 AND 3),
 burn integer NOT NULL CHECK(burn BETWEEN 1 AND 1000), PRIMARY KEY(version,mode)
);
-- Future grants explicitly issued by reviewed fulfillment, never inferred.
CREATE TABLE IF NOT EXISTS tier_quote_rehearsal.grants (
 lot_id bigint PRIMARY KEY REFERENCES public.credit_lots(id),
 payment_id bigint UNIQUE NOT NULL REFERENCES public.payments(id), owner_id uuid NOT NULL,
 version text NOT NULL, package_id text NOT NULL, package_version integer NOT NULL,
 FOREIGN KEY(version,package_id,package_version) REFERENCES tier_quote_rehearsal.packages(version,package_id,package_version)
);
CREATE TABLE IF NOT EXISTS tier_quote_rehearsal.quotes (
 quote_id text PRIMARY KEY CHECK(length(quote_id) BETWEEN 1 AND 128), owner_id uuid NOT NULL,
 lot_id bigint NOT NULL REFERENCES tier_quote_rehearsal.grants(lot_id),
 payment_id bigint NOT NULL REFERENCES public.payments(id),
 version text NOT NULL, mode text NOT NULL, endpoint text NOT NULL,
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'), provider text NOT NULL,
 model text NOT NULL, service_tier text NOT NULL, burn integer NOT NULL CHECK(burn>0),
 cap bigint NOT NULL CHECK(cap>0), issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK(expires_at>issued_at),
 FOREIGN KEY(version,mode) REFERENCES tier_quote_rehearsal.actions(version,mode)
);
CREATE TABLE IF NOT EXISTS tier_quote_rehearsal.bindings (
 operation_id text PRIMARY KEY REFERENCES public.ai_operations(operation_id),
 quote_id text UNIQUE NOT NULL REFERENCES tier_quote_rehearsal.quotes(quote_id), owner_id uuid NOT NULL,
 lot_id bigint NOT NULL REFERENCES tier_quote_rehearsal.grants(lot_id), payment_id bigint NOT NULL REFERENCES public.payments(id),
 version text NOT NULL, mode text NOT NULL, endpoint text NOT NULL, digest text NOT NULL,
 provider text NOT NULL, model text NOT NULL, service_tier text NOT NULL,
 burn integer NOT NULL CHECK(burn>0), cap bigint NOT NULL CHECK(cap>0),
 -- Transaction-local marker, not an authorization capability by itself.
 settlement_open boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA tier_quote_rehearsal FROM PUBLIC, anon, authenticated;
-- Append-only quote and entitlement identities. The binding can change only
-- its transaction-local settlement marker; all other fields remain immutable.
CREATE OR REPLACE FUNCTION tier_quote_rehearsal.immutable_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='bindings' AND TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-'settlement_open')=(to_jsonb(OLD)-'settlement_open') THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'draft tier identity is immutable';
END $$;
DROP TRIGGER IF EXISTS draft_tier_quote_immutable ON tier_quote_rehearsal.quotes;
CREATE TRIGGER draft_tier_quote_immutable BEFORE UPDATE OR DELETE ON tier_quote_rehearsal.quotes
FOR EACH ROW EXECUTE FUNCTION tier_quote_rehearsal.immutable_identity();
DROP TRIGGER IF EXISTS draft_tier_grant_immutable ON tier_quote_rehearsal.grants;
CREATE TRIGGER draft_tier_grant_immutable BEFORE UPDATE OR DELETE ON tier_quote_rehearsal.grants
FOR EACH ROW EXECUTE FUNCTION tier_quote_rehearsal.immutable_identity();
DROP TRIGGER IF EXISTS draft_tier_binding_immutable ON tier_quote_rehearsal.bindings;
CREATE TRIGGER draft_tier_binding_immutable BEFORE UPDATE OR DELETE ON tier_quote_rehearsal.bindings
FOR EACH ROW EXECUTE FUNCTION tier_quote_rehearsal.immutable_identity();


-- Existing legacy reserve uses arbitrary FIFO lots. Future-tier lots require
-- the exact bound operation; old ungranted lots are unchanged. Trigger failure
-- rolls back the legacy reserve's prior lot updates in the same statement.
CREATE OR REPLACE FUNCTION tier_quote_rehearsal.guard_operation_lot()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tier_quote_rehearsal.grants g WHERE g.lot_id=NEW.lot_id)
 OR EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings b WHERE b.operation_id=NEW.operation_id) THEN
  IF NOT EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings b JOIN public.ai_operations o USING(operation_id)
   WHERE b.operation_id=NEW.operation_id AND b.lot_id=NEW.lot_id AND b.burn=NEW.amount
   AND o.user_id=b.owner_id AND o.endpoint=b.endpoint AND o.credits=b.burn AND o.pricing_version=b.version
   AND o.provider=b.provider AND o.model=b.model AND o.funding='credits' AND o.state='reserved')
  THEN RAISE EXCEPTION 'draft tier allocation requires bound quote'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS draft_tier_guard_operation_lot ON public.ai_operation_lots;
CREATE TRIGGER draft_tier_guard_operation_lot BEFORE INSERT OR UPDATE ON public.ai_operation_lots
FOR EACH ROW EXECUTE FUNCTION tier_quote_rehearsal.guard_operation_lot();

-- Legacy direct debit or standalone finalize of new rights must not bypass
-- bound settlement. Rights-preserving refunds/revocations are NOT blocked.
CREATE OR REPLACE FUNCTION tier_quote_rehearsal.guard_usage_allocation()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE tx public.credit_transactions%ROWTYPE;
BEGIN
 SELECT * INTO tx FROM public.credit_transactions WHERE id=NEW.transaction_id;
 IF tx.kind='ai_usage' AND (
  EXISTS(SELECT 1 FROM tier_quote_rehearsal.grants g WHERE g.lot_id=NEW.lot_id) OR
  EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings b WHERE b.operation_id=tx.reference)) THEN
  IF NOT EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings b JOIN public.ai_operations o USING(operation_id)
   WHERE b.operation_id=tx.reference AND b.owner_id=tx.user_id AND b.lot_id=NEW.lot_id
   AND tx.delta=-b.burn AND NEW.amount=-b.burn AND b.settlement_open
   AND o.state='reserved' AND o.user_id=b.owner_id AND o.credits=b.burn)
  THEN RAISE EXCEPTION 'draft tier debit requires bound settlement'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS draft_tier_guard_usage_allocation ON public.credit_allocations;
CREATE TRIGGER draft_tier_guard_usage_allocation BEFORE INSERT ON public.credit_allocations
FOR EACH ROW EXECUTE FUNCTION tier_quote_rehearsal.guard_usage_allocation();

-- Server verified owner, locked payment -> account matching adjustment order,
-- then quote/config/grant/lot. Fresh reservation is accounting ONLY, not wire.
CREATE OR REPLACE FUNCTION tier_quote_rehearsal.reserve_bound_quote(
 p_owner uuid,p_quote text,p_operation text,p_version text,p_mode text,p_endpoint text,
 p_digest text,p_provider text,p_model text,p_tier text,p_burn integer,p_cap bigint
) RETURNS TABLE(status text) LANGUAGE plpgsql SET search_path='' AS $$
DECLARE q tier_quote_rehearsal.quotes%ROWTYPE; pay public.payments%ROWTYPE;
 acct public.credit_accounts%ROWTYPE; l public.credit_lots%ROWTYPE;
 g tier_quote_rehearsal.grants%ROWTYPE; pol tier_quote_rehearsal.policies%ROWTYPE;
 pkg tier_quote_rehearsal.packages%ROWTYPE; act tier_quote_rehearsal.actions%ROWTYPE;
BEGIN
 IF p_owner IS NULL OR p_operation IS NULL OR length(p_operation) NOT BETWEEN 1 AND 128 OR
  p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$' OR p_burn IS NULL OR p_burn<=0 OR p_cap IS NULL OR p_cap<=0 THEN
  RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO q FROM tier_quote_rehearsal.quotes WHERE quote_id=p_quote;
 IF NOT FOUND OR q.owner_id IS DISTINCT FROM p_owner THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO pay FROM public.payments WHERE id=q.payment_id FOR UPDATE;
 IF NOT FOUND OR pay.user_id IS DISTINCT FROM p_owner THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO acct FROM public.credit_accounts WHERE user_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO q FROM tier_quote_rehearsal.quotes WHERE quote_id=p_quote FOR UPDATE;
 IF NOT FOUND OR q.owner_id IS DISTINCT FROM p_owner OR q.payment_id IS DISTINCT FROM pay.id OR
  q.version IS DISTINCT FROM p_version OR q.mode IS DISTINCT FROM p_mode OR q.endpoint IS DISTINCT FROM p_endpoint
  OR q.digest IS DISTINCT FROM p_digest OR q.provider IS DISTINCT FROM p_provider OR q.model IS DISTINCT FROM p_model
  OR q.service_tier IS DISTINCT FROM p_tier OR q.burn IS DISTINCT FROM p_burn OR q.cap IS DISTINCT FROM p_cap
  OR clock_timestamp()>=q.expires_at OR clock_timestamp()<q.issued_at THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM tier_quote_rehearsal.bindings b WHERE b.quote_id=p_quote OR b.operation_id=p_operation)
 OR EXISTS(SELECT 1 FROM public.ai_operations o WHERE o.operation_id=p_operation) THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO pol FROM tier_quote_rehearsal.policies WHERE version=q.version FOR SHARE;
 IF NOT FOUND OR NOT pol.enabled OR pol.provider IS DISTINCT FROM q.provider OR pol.model IS DISTINCT FROM q.model
  OR pol.service_tier IS DISTINCT FROM q.service_tier OR q.expires_at-q.issued_at>make_interval(secs=>pol.max_quote_age)
  THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO act FROM tier_quote_rehearsal.actions WHERE version=q.version AND mode=q.mode FOR SHARE;
 IF NOT FOUND OR act.endpoint IS DISTINCT FROM q.endpoint OR act.burn IS DISTINCT FROM q.burn
  OR q.cap IS DISTINCT FROM act.burn::bigint*pol.cap_per_credit THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO g FROM tier_quote_rehearsal.grants WHERE lot_id=q.lot_id FOR SHARE;
 IF NOT FOUND OR g.owner_id IS DISTINCT FROM p_owner OR g.payment_id IS DISTINCT FROM q.payment_id
  OR g.version IS DISTINCT FROM q.version THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO pkg FROM tier_quote_rehearsal.packages WHERE version=g.version AND package_id=g.package_id
  AND package_version=g.package_version FOR SHARE;
 IF NOT FOUND OR pkg.tier_rank<act.required_rank THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 SELECT * INTO l FROM public.credit_lots WHERE id=q.lot_id FOR UPDATE;
 IF NOT FOUND OR l.user_id IS DISTINCT FROM p_owner OR l.payment_id IS DISTINCT FROM pay.id
  OR pay.lot_id IS DISTINCT FROM l.id OR l.source_class<>'purchased' OR l.state<>'active' OR l.revoke_pending<>0
  OR pay.environment<>'production' OR pay.checkout_state<>'completed' OR pay.dispute_state<>'none'
  OR pay.refunded_amount<>0 OR pay.amount_total IS NULL OR pay.amount_total<=0 OR pay.paddle_transaction_id IS NULL
  OR pay.package_id IS DISTINCT FROM g.package_id OR pay.package_version IS DISTINCT FROM g.package_version
  OR pay.credits_purchased<>pkg.credits OR l.credits_granted<>pkg.credits
  OR EXISTS(SELECT 1 FROM public.payment_adjustments a WHERE a.payment_id=pay.id AND a.status NOT IN ('rejected','reversed'))
  OR EXISTS(SELECT 1 FROM public.billing_alerts a WHERE a.payment_id=pay.id AND a.status='open')
  OR EXISTS(SELECT 1 FROM public.profiles pr WHERE pr.id=p_owner AND pr.billing_exempt)
 THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 IF acct.balance-acct.reserved<p_burn OR l.credits_granted-l.credits_consumed-l.credits_reserved-l.credits_revoked<p_burn
 THEN RETURN QUERY SELECT 'insufficient'::text; RETURN; END IF;
 INSERT INTO public.ai_operations(operation_id,user_id,endpoint,provider,model,funding,credits,pricing_version)
  VALUES(p_operation,p_owner,q.endpoint,q.provider,q.model,'credits',q.burn,q.version);
 INSERT INTO tier_quote_rehearsal.bindings(operation_id,quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,digest,
  provider,model,service_tier,burn,cap)
  VALUES(p_operation,q.quote_id,p_owner,q.lot_id,q.payment_id,q.version,q.mode,q.endpoint,q.digest,q.provider,q.model,q.service_tier,q.burn,q.cap);
 INSERT INTO public.ai_operation_lots(operation_id,lot_id,amount) VALUES(p_operation,q.lot_id,q.burn);
 UPDATE public.credit_lots SET credits_reserved=credits_reserved+q.burn,updated_at=now() WHERE id=q.lot_id;
 UPDATE public.credit_accounts SET reserved=reserved+q.burn,updated_at=now() WHERE user_id=p_owner;
 RETURN QUERY SELECT 'reserved_accounting_only'::text;
END $$;

-- Verified SERVER delivery adapter only; no provider or user output here.
-- Use real existing finalize/release ledger after matching exact binding.
CREATE OR REPLACE FUNCTION tier_quote_rehearsal.settle_bound_quote(
 p_owner uuid,p_operation text,p_quote text,p_version text,p_mode text,p_endpoint text,p_digest text,p_delivered boolean
) RETURNS TABLE(status text) LANGUAGE plpgsql SET search_path='' AS $$
DECLARE b tier_quote_rehearsal.bindings%ROWTYPE; o public.ai_operations%ROWTYPE; result text;
BEGIN
 SELECT * INTO b FROM tier_quote_rehearsal.bindings WHERE operation_id=p_operation;
 IF NOT FOUND OR b.owner_id IS DISTINCT FROM p_owner OR b.quote_id IS DISTINCT FROM p_quote
  OR b.version IS DISTINCT FROM p_version OR b.mode IS DISTINCT FROM p_mode OR b.endpoint IS DISTINCT FROM p_endpoint
  OR b.digest IS DISTINCT FROM p_digest OR p_delivered IS NULL THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 PERFORM 1 FROM public.credit_accounts WHERE user_id=p_owner FOR UPDATE;
 SELECT * INTO b FROM tier_quote_rehearsal.bindings WHERE operation_id=p_operation FOR UPDATE;
 SELECT * INTO o FROM public.ai_operations WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND OR o.user_id IS DISTINCT FROM p_owner OR o.credits IS DISTINCT FROM b.burn OR
  o.endpoint IS DISTINCT FROM b.endpoint OR o.pricing_version IS DISTINCT FROM b.version OR
  o.provider IS DISTINCT FROM b.provider OR o.model IS DISTINCT FROM b.model OR
  (SELECT count(*) FROM public.ai_operation_lots WHERE operation_id=p_operation)<>1 OR
  NOT EXISTS(SELECT 1 FROM public.ai_operation_lots WHERE operation_id=p_operation AND lot_id=b.lot_id AND amount=b.burn)
 THEN RETURN QUERY SELECT 'denied'::text; RETURN; END IF;
 IF o.state<>'reserved' THEN RETURN QUERY SELECT CASE WHEN o.state='released' AND p_delivered THEN 'denied' ELSE 'already_settled' END; RETURN; END IF;
 IF p_delivered THEN
  UPDATE tier_quote_rehearsal.bindings SET settlement_open=true WHERE operation_id=p_operation;
  SELECT f.status INTO result FROM public.finalize_ai_credits(p_operation,'{}'::jsonb) f;
  UPDATE tier_quote_rehearsal.bindings SET settlement_open=false WHERE operation_id=p_operation;
  IF result<>'applied' THEN RAISE EXCEPTION 'draft unexpected finalize result'; END IF;
 ELSE
  SELECT f.status INTO result FROM public.release_ai_credits(p_operation) f;
  IF result<>'applied' THEN RAISE EXCEPTION 'draft unexpected release result'; END IF;
 END IF;
 -- Neither delivery nor release erases provider attempt exposure.
 RETURN QUERY SELECT CASE WHEN p_delivered THEN 'delivered' ELSE 'released' END;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA tier_quote_rehearsal FROM PUBLIC, anon, authenticated;
COMMIT;
