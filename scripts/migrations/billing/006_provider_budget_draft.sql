-- DRAFT / OFFLINE REHEARSAL ONLY. No policy row is created, and this migration
-- is NOT in a live migration runner. Do not apply to a hosted DB or enable paid
-- dispatch until reviewed integration, caps and operational approval.
-- Rates mirror response_budget.ts for GPT-6 Sol standard (2026-12-27):
-- maximum noncached input 2,750 nano-USD, cached 220, output 11,000.
-- No credit mutation here; this is a separate provider-spend authorization ledger.

BEGIN;

-- The singleton row is deliberately absent on install: no configured policy,
-- no permission to dispatch. Caps are cumulative rather than resetting every
-- day or request. Only reviewed, server-side operator configuration may set them.
CREATE TABLE IF NOT EXISTS public.provider_budget_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  freeze_reason text CHECK (freeze_reason IN ('provider_usage_contradiction','conflicting_settlement')),
  frozen_at timestamptz,
  payment_environment text NOT NULL CHECK (payment_environment IN ('sandbox','production')),
  operation_limit_nano_usd bigint NOT NULL CHECK (operation_limit_nano_usd BETWEEN 1 AND 300000000),
  account_exposure_limit_nano_usd bigint NOT NULL CHECK (account_exposure_limit_nano_usd BETWEEN 1 AND 9007199254740991),
  global_exposure_limit_nano_usd bigint NOT NULL CHECK (global_exposure_limit_nano_usd BETWEEN 1 AND 9007199254740991),
  global_total_limit_nano_usd bigint NOT NULL CHECK (global_total_limit_nano_usd BETWEEN 1 AND 9007199254740991),
  revision bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.provider_reply_budgets (
  operation_id text PRIMARY KEY,
  account_key text NOT NULL CHECK (account_key ~ '^[0-9a-f]{64}$'),
  payment_environment text NOT NULL CHECK (payment_environment IN ('sandbox','production')),
  rate_version text NOT NULL CHECK (rate_version = 'sol-standard-2026-12-27-cushion-v1'),
  limit_nano_usd bigint NOT NULL CHECK (limit_nano_usd BETWEEN 1 AND 300000000),
  blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
  -- Intentionally no cascading FK to ai_operations or auth.users: account
  -- deletion MUST NOT drop provider commitments and reset the expense cap.
  -- Retention/pseudonymization policy needs counsel review before activation.
);

CREATE INDEX IF NOT EXISTS provider_reply_budgets_account ON public.provider_reply_budgets (account_key);
CREATE TABLE IF NOT EXISTS public.provider_reply_attempts (
  attempt_id uuid PRIMARY KEY,
  operation_id text NOT NULL REFERENCES public.provider_reply_budgets (operation_id) ON DELETE RESTRICT,
  counted_input integer NOT NULL CHECK (counted_input BETWEEN 0 AND 272000),
  output_limit integer NOT NULL CHECK (output_limit BETWEEN 512 AND 4096),
  reserved_nano_usd bigint NOT NULL CHECK (reserved_nano_usd > 0 AND reserved_nano_usd <= 300000000),
  state text NOT NULL DEFAULT 'held' CHECK (state IN ('held','uncertain','settled')),
  actual_input integer, actual_output integer, actual_cached integer,
  settled_nano_usd bigint,
  terminal_status text CHECK (terminal_status IN ('completed','incomplete','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CHECK (reserved_nano_usd = counted_input::bigint * 2750 + output_limit::bigint * 11000),
  CHECK ((state = 'settled' AND actual_input IS NOT NULL AND actual_output IS NOT NULL
      AND actual_cached IS NOT NULL AND settled_nano_usd IS NOT NULL
      AND terminal_status IS NOT NULL AND settled_at IS NOT NULL
      AND actual_input BETWEEN 0 AND counted_input AND actual_output BETWEEN 0 AND output_limit
      AND actual_cached BETWEEN 0 AND actual_input
      AND settled_nano_usd BETWEEN 0 AND reserved_nano_usd
      AND settled_nano_usd = (actual_input::bigint - actual_cached) * 2750 + actual_cached::bigint * 220 + actual_output::bigint * 11000)
    OR (state IN ('held','uncertain') AND actual_input IS NULL AND actual_output IS NULL
      AND actual_cached IS NULL AND settled_nano_usd IS NULL AND terminal_status IS NULL AND settled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS provider_reply_attempts_op ON public.provider_reply_attempts(operation_id);
-- Even a future server bug cannot open two unclosed attempts for the same reply.
CREATE UNIQUE INDEX IF NOT EXISTS provider_reply_attempts_one_open
  ON public.provider_reply_attempts(operation_id) WHERE state IN ('held', 'uncertain');

-- A stable pseudonymous key, not an authentication credential. Retaining it
-- after account deletion is a financial-risk design requiring legal approval.
CREATE OR REPLACE FUNCTION public.provider_budget_key(p_user uuid)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT encode(sha256(convert_to('syllo-provider-budget-v1:' || p_user::text,'UTF8')), 'hex')
$$;

-- Provenance: paid by a completed (including legitimate partial refund) Paddle
-- payment, same environment and same user, with its immutable credit lot.
-- Exempt, free, promotional, internal and unlinked/manual purchase grants
-- cannot authorize customer-mode provider expenditure.
CREATE OR REPLACE FUNCTION public.provider_budget_paid_backing(p_operation text, p_environment text, p_reserved boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT o.funding = 'credits' AND o.credits = 1
      AND COALESCE(sum(ol.amount), 0) = o.credits
      AND COALESCE(bool_and(l.id IS NOT NULL AND p.id IS NOT NULL
        AND l.user_id = o.user_id AND l.source_class = 'purchased'
        AND p.user_id = o.user_id AND p.lot_id = l.id AND p.environment = p_environment
        AND p.credits_purchased = l.credits_granted
        AND p.status IN ('completed','partially_refunded')
        AND p.amount_total > p.refunded_amount AND p.currency IS NOT NULL
        AND (NOT p_reserved OR (l.state='active' AND l.revoke_pending=0 AND l.credits_reserved>=ol.amount))
      ),false)
      FROM public.ai_operations o
      LEFT JOIN public.ai_operation_lots ol ON ol.operation_id = o.operation_id
      LEFT JOIN public.credit_lots l ON l.id = ol.lot_id
      LEFT JOIN public.payments p ON p.id = l.payment_id
      WHERE o.operation_id = p_operation
      GROUP BY o.operation_id
  ),false)
$$;

-- Atomic admission before a generation. Server passes its authenticated owner,
-- metered operation and freshly generated attempt UUID, an exact input count,
-- and optional requested output max. Only status='held' permits ONE dispatch.
-- Replayed reservation NEVER authorizes a second dispatch, even on a retry
-- after an uncertain COMMIT acknowledgment.
CREATE OR REPLACE FUNCTION public.reserve_provider_reply_attempt(
  p_user uuid, p_operation text, p_attempt uuid, p_input integer,
  p_requested_output integer DEFAULT NULL
)
RETURNS TABLE (status text, output_limit integer, reserved_nano_usd bigint)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  pol public.provider_budget_policy%ROWTYPE;
  op public.ai_operations%ROWTYPE;
  budget public.provider_reply_budgets%ROWTYPE;
  k text;
  op_total numeric;
  global_total numeric;
  account_exposure numeric;
  global_exposure numeric;
  allowance numeric;
  input_cost bigint;
  output_cap integer;
  hold bigint;
BEGIN
  IF p_user IS NULL OR p_operation IS NULL OR length(p_operation) NOT BETWEEN 1 AND 128
      OR p_attempt IS NULL OR p_input IS NULL OR p_input < 0 OR p_input > 272000
      OR (p_requested_output IS NOT NULL AND p_requested_output <= 0) THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;

  -- Every reserve/settle/uncertain transition writes the SAME row. At READ
  -- COMMITTED, subsequent aggregate reads see the previous committed holder.
  -- At repeatable-read/serializable the concurrent update causes serialization
  -- failure rather than authorizing from a stale snapshot. Missing row = stop.
  UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton
    RETURNING * INTO pol;
  IF NOT FOUND OR NOT pol.enabled OR pol.freeze_reason IS NOT NULL THEN
    RETURN QUERY SELECT 'disabled'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;
  SELECT * INTO op FROM public.ai_operations WHERE operation_id=p_operation FOR UPDATE;
  IF NOT FOUND OR op.user_id <> p_user OR op.state <> 'reserved' OR op.model IS DISTINCT FROM 'gpt-6-sol'
      OR op.provider IS DISTINCT FROM 'openai'
      OR NOT public.provider_budget_paid_backing(p_operation,pol.payment_environment,true) THEN
    RETURN QUERY SELECT 'not_entitled'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;
  k := public.provider_budget_key(op.user_id);
  IF EXISTS (SELECT 1 FROM public.provider_reply_attempts a WHERE a.attempt_id=p_attempt) THEN
    RETURN QUERY SELECT 'duplicate_attempt'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;
  SELECT * INTO budget FROM public.provider_reply_budgets b WHERE b.operation_id=p_operation;
  IF FOUND AND (budget.account_key <> k OR budget.payment_environment <> pol.payment_environment OR budget.blocked) THEN
    RETURN QUERY SELECT 'blocked'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.provider_reply_attempts a WHERE a.operation_id=p_operation AND a.state<>'settled') THEN
    RETURN QUERY SELECT 'pending'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;

  SELECT COALESCE(sum(COALESCE(a.settled_nano_usd,a.reserved_nano_usd)),0) INTO op_total
    FROM public.provider_reply_attempts a WHERE a.operation_id=p_operation;

  -- Exposure = all held/uncertain provider spend plus settled spend not backed
  -- by an actually delivered, still-paid operation. Released, crashed, deleted,
  -- refunded or charged-back operations do not make provider cost disappear.
  -- This version intentionally has an all-time global spend cap as well.
  WITH spend AS (
    SELECT b.account_key,
      COALESCE(a.settled_nano_usd,a.reserved_nano_usd) AS amount,
      CASE WHEN a.state='settled' AND o.state='delivered' AND o.usage_transaction_id IS NOT NULL
        AND public.provider_budget_key(o.user_id)=b.account_key
        AND public.provider_budget_paid_backing(b.operation_id,b.payment_environment,false)
        THEN 0::bigint ELSE COALESCE(a.settled_nano_usd,a.reserved_nano_usd) END AS exposure
      FROM public.provider_reply_attempts a JOIN public.provider_reply_budgets b USING (operation_id)
        LEFT JOIN public.ai_operations o USING (operation_id)
  )
  SELECT COALESCE(sum(amount),0), COALESCE(sum(exposure),0),
    COALESCE(sum(exposure) FILTER (WHERE account_key=k),0)
    INTO global_total, global_exposure, account_exposure FROM spend;

  -- Treat even a successful operation as exposure until service delivery is
  -- confirmed. A pre-existing per-reply limit can only shrink, not grow.
  allowance := LEAST(
    LEAST(pol.operation_limit_nano_usd,COALESCE(budget.limit_nano_usd,pol.operation_limit_nano_usd)) - op_total,
    pol.account_exposure_limit_nano_usd - account_exposure,
    pol.global_exposure_limit_nano_usd - global_exposure,
    pol.global_total_limit_nano_usd - global_total);
  input_cost := p_input::bigint * 2750;
  IF allowance < input_cost + 512 * 11000 THEN
    RETURN QUERY SELECT 'budget_exhausted'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;
  output_cap := LEAST(COALESCE(p_requested_output,4096),4096,floor((allowance-input_cost)/11000))::integer;
  IF output_cap < 512 THEN
    RETURN QUERY SELECT 'budget_exhausted'::text, NULL::integer, NULL::bigint; RETURN;
  END IF;
  hold := input_cost + output_cap::bigint * 11000;

  INSERT INTO public.provider_reply_budgets(operation_id,account_key,payment_environment,rate_version,limit_nano_usd)
    VALUES(p_operation,k,pol.payment_environment,'sol-standard-2026-12-27-cushion-v1',pol.operation_limit_nano_usd)
    ON CONFLICT (operation_id) DO NOTHING;
  INSERT INTO public.provider_reply_attempts(attempt_id,operation_id,counted_input,output_limit,reserved_nano_usd)
    VALUES(p_attempt,p_operation,p_input,output_cap,hold);
  RETURN QUERY SELECT 'held'::text,output_cap,hold;
END;
$$;

-- Wire timeout, missing usage, disconnect: preserve the ENTIRE hold and block
-- future generations of this operation; no credit charging or automatic expiry.
CREATE OR REPLACE FUNCTION public.mark_provider_reply_uncertain(p_user uuid,p_operation text,p_attempt uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  a public.provider_reply_attempts%ROWTYPE;
  k text;
BEGIN
  UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton;
  IF NOT FOUND THEN RETURN 'disabled'; END IF;
  SELECT t.* INTO a FROM public.provider_reply_attempts t JOIN public.provider_reply_budgets b USING (operation_id)
    WHERE t.attempt_id=p_attempt AND t.operation_id=p_operation AND b.account_key=public.provider_budget_key(p_user);
  IF NOT FOUND THEN RETURN 'unknown_attempt'; END IF;
  IF a.state='settled' THEN RETURN 'settled'; END IF;
  UPDATE public.provider_reply_attempts SET state='uncertain' WHERE attempt_id=p_attempt;
  UPDATE public.provider_reply_budgets SET blocked=true WHERE operation_id=p_operation;
  RETURN 'uncertain';
END;
$$;

-- Settlement consumes provider response usage only, not an arbitrary cost.
-- The exact rate calculation is repeated in the DB. Unknown cached tokens
-- mean no discount. A timeout may be settled only with subsequently verified
-- usage; its blocked flag remains. A conflicting replay never rewrites cost.
CREATE OR REPLACE FUNCTION public.settle_provider_reply_attempt(
  p_user uuid,p_operation text,p_attempt uuid,p_model text,p_tier text,
  p_input integer,p_output integer,p_cached integer,p_terminal_status text
)
RETURNS TABLE (status text, settled_nano_usd bigint)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  a public.provider_reply_attempts%ROWTYPE;
  cached integer := COALESCE(p_cached,0);
  valid boolean;
  contradiction boolean;
  cost bigint;
BEGIN
  UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton;
  IF NOT FOUND THEN RETURN QUERY SELECT 'disabled'::text,NULL::bigint; RETURN; END IF;
  SELECT t.* INTO a FROM public.provider_reply_attempts t JOIN public.provider_reply_budgets b USING (operation_id)
    WHERE t.attempt_id=p_attempt AND t.operation_id=p_operation AND b.account_key=public.provider_budget_key(p_user);
  IF NOT FOUND THEN RETURN QUERY SELECT 'unknown_attempt'::text,NULL::bigint; RETURN; END IF;

  valid := COALESCE(p_model='gpt-6-sol' AND p_tier='default'
    AND p_input BETWEEN 0 AND a.counted_input AND p_output BETWEEN 0 AND a.output_limit
    AND cached BETWEEN 0 AND p_input AND p_terminal_status IN ('completed','incomplete','failed'),false);
  -- Mere absence of usage keeps the hold; an observed mismatch in price
  -- assumptions or token ceiling may imply cost above the reservation and
  -- freezes ALL further dispatch until an operator reconciles the provider.
  contradiction := COALESCE(p_model <> 'gpt-6-sol',false) OR COALESCE(p_tier <> 'default',false)
    OR COALESCE(p_input < 0 OR p_input > a.counted_input,false)
    OR COALESCE(p_output < 0 OR p_output > a.output_limit,false)
    OR cached < 0 OR COALESCE(cached > p_input,false);
  IF a.state='settled' THEN
    IF valid AND a.actual_input=p_input AND a.actual_output=p_output AND a.actual_cached=cached
        AND a.terminal_status=p_terminal_status THEN
      RETURN QUERY SELECT 'replayed'::text,a.settled_nano_usd; RETURN;
    END IF;
    UPDATE public.provider_reply_budgets SET blocked=true WHERE operation_id=p_operation;
    UPDATE public.provider_budget_policy SET enabled=false,freeze_reason=COALESCE(freeze_reason,'conflicting_settlement'),
      frozen_at=COALESCE(frozen_at,now()) WHERE singleton;
    RETURN QUERY SELECT 'conflict'::text,a.settled_nano_usd; RETURN;
  END IF;
  IF NOT valid THEN
    UPDATE public.provider_reply_attempts SET state='uncertain' WHERE attempt_id=p_attempt;
    UPDATE public.provider_reply_budgets SET blocked=true WHERE operation_id=p_operation;
    IF contradiction THEN
      UPDATE public.provider_budget_policy SET enabled=false,freeze_reason=COALESCE(freeze_reason,'provider_usage_contradiction'),
        frozen_at=COALESCE(frozen_at,now()) WHERE singleton;
    END IF;
    RETURN QUERY SELECT 'uncertain'::text,NULL::bigint; RETURN;
  END IF;
  cost := (p_input::bigint-cached)*2750 + cached::bigint*220 + p_output::bigint*11000;
  IF cost > a.reserved_nano_usd THEN
    -- Defense in depth, even if rate validation changes later.
    UPDATE public.provider_reply_attempts SET state='uncertain' WHERE attempt_id=p_attempt;
    UPDATE public.provider_reply_budgets SET blocked=true WHERE operation_id=p_operation;
    UPDATE public.provider_budget_policy SET enabled=false,freeze_reason=COALESCE(freeze_reason,'provider_usage_contradiction'),
      frozen_at=COALESCE(frozen_at,now()) WHERE singleton;
    RETURN QUERY SELECT 'uncertain'::text,NULL::bigint; RETURN;
  END IF;
  UPDATE public.provider_reply_attempts SET state='settled', actual_input=p_input,
    actual_output=p_output, actual_cached=cached, terminal_status=p_terminal_status,
    settled_nano_usd=cost, settled_at=now() WHERE attempt_id=p_attempt;
  IF p_terminal_status <> 'completed' OR a.state='uncertain' THEN
    UPDATE public.provider_reply_budgets SET blocked=true WHERE operation_id=p_operation;
  END IF;
  RETURN QUERY SELECT 'settled'::text,cost;
END;
$$;

ALTER TABLE public.provider_budget_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_reply_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_reply_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_budget_policy,public.provider_reply_budgets,public.provider_reply_attempts FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_budget_key(uuid) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_budget_paid_backing(text,text,boolean) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.reserve_provider_reply_attempt(uuid,text,uuid,integer,integer) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_provider_reply_uncertain(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.settle_provider_reply_attempt(uuid,text,uuid,text,text,integer,integer,integer,text) FROM PUBLIC,anon,authenticated;
COMMIT;
