-- Synthetic-only Core QA DDL. Exact Neon PG18 guarded install; no seeds or runtime grants.
DO $core_qa_new$
BEGIN
 EXECUTE $empty_core_ddl$
-- Owner-only Core isolated fixture schema install. This persists DDL.
-- No fixture data, grants, roles, crypto keys or runtime enablement.
DO $qa_install$
BEGIN
 PERFORM pg_catalog.set_config('search_path','pg_catalog, public',true);
 PERFORM pg_catalog.set_config('lock_timeout','2s',true);
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'CORE_BATCH_READ_COMMITTED_REQUIRED';
 END IF;
 EXECUTE $guard_sql$ DO $boundary$
BEGIN
 IF current_database()<>'core_friend_trade_qa'
 OR session_user<>'neondb_owner' OR current_user<>session_user
 OR current_setting('server_version_num')::int/10000<>18
 OR (SELECT count(*) FROM pg_catalog.pg_settings WHERE context='postmaster' AND source='configuration file'
     AND ((name='neon.project_id' AND setting='sweet-rain-50764830') OR
          (name='neon.branch_id' AND setting='br-red-pond-bidf0s14')))<>2
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname='neondb' AND datallowconn)
 THEN RAISE EXCEPTION 'CORE_BATCH_EXACT_NEON_TARGET_REQUIRED'; END IF;
END $boundary$;
 $guard_sql$;
 EXECUTE $install_sql$ DO $pristine$
BEGIN
 IF EXISTS(SELECT FROM pg_catalog.pg_database d CROSS JOIN LATERAL
            pg_catalog.aclexplode(coalesce(d.datacl,pg_catalog.acldefault('d',d.datdba))) a
            WHERE d.datname=current_database() AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 OR EXISTS(SELECT FROM pg_catalog.pg_namespace WHERE nspname IN
   ('core','auth','farm_v2_friend_batch_v1','farm_friend_held_transcript_fixture'))
 OR EXISTS(SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public')
 OR EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public')
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=current_user)
 OR coalesce(length(encode(pg_catalog.sha256(convert_to('abc','UTF8')),'hex')),0)<>64
 THEN RAISE EXCEPTION 'CORE_BATCH_PRISTINE_OWNER_ONLY_REQUIRED'; END IF;
END $pristine$;
CREATE SCHEMA auth; CREATE SCHEMA core;
CREATE TABLE auth.users(id uuid PRIMARY KEY,banned_until timestamptz,deleted_at timestamptz);
CREATE TABLE core.users(id uuid PRIMARY KEY,auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),status text NOT NULL,deleted_at timestamptz);
CREATE TABLE core.wallets(id uuid PRIMARY KEY,user_id uuid REFERENCES core.users(id));
CREATE TABLE core.wallet_ledgers(id uuid PRIMARY KEY,wallet_id uuid,entry_type text,currency_type text,amount int);
CREATE TABLE public.launch_tokens(user_id uuid,app_id text,revoked_at timestamptz);
CREATE TABLE public.farm_v2_sessions(user_id uuid,revoked_at timestamptz);
SET LOCAL farm_v2.friend_batch_owner_review='approved-isolated-install';
-- 0022-table-fixture.sql
CREATE TABLE IF NOT EXISTS public.platform_friendships (
  user_a_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_b_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked')),
  blocked_by_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_a_id, user_b_id),
  CONSTRAINT platform_friendships_ordered_pair CHECK (user_a_id < user_b_id),
  CONSTRAINT platform_friendships_blocker_check CHECK (
    (status = 'active' AND blocked_by_user_id IS NULL) OR
    (status = 'blocked' AND blocked_by_user_id IN (user_a_id, user_b_id))
  )
);

-- 0125_farm_v2_paid_auth_identity.sql
-- Launch/session identity is auth.users.id. core.wallets.user_id instead
-- references core.users.id; resolve through core.users.auth_user_id within
-- the same MVCC statement. Retain the existing RPC argument name so old callers
-- stay compatible. This replacement is required even if 0122 was applied.
CREATE OR REPLACE FUNCTION public.farm_v2_effective_paid_crystals(p_core_user_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_total numeric;
  v_credit_total numeric;
  v_refund_total numeric;
  v_invalid bigint;
BEGIN
  IF p_core_user_id IS NULL THEN
    RAISE EXCEPTION 'PAID_VALUE_OWNER_REQUIRED';
  END IF;

  SELECT
    COALESCE(SUM(
      CASE
        WHEN l.entry_type = 'credit' THEN l.amount::numeric
        WHEN l.entry_type = 'refund' THEN -l.amount::numeric
        ELSE 0::numeric
      END
    ), 0::numeric),
    COALESCE(SUM(l.amount::numeric) FILTER (WHERE l.entry_type = 'credit'), 0::numeric),
    COALESCE(SUM(l.amount::numeric) FILTER (WHERE l.entry_type = 'refund'), 0::numeric),
    COUNT(*) FILTER (
      WHERE l.id IS NOT NULL AND (
        l.entry_type NOT IN ('credit', 'refund', 'debit')
        OR l.entry_type IS NULL
        OR l.amount IS NULL
        OR l.amount <= 0
      )
    )
  INTO v_total, v_credit_total, v_refund_total, v_invalid
  FROM core.users AS u
  JOIN core.wallets AS w ON w.user_id = u.id
  LEFT JOIN core.wallet_ledgers AS l
    ON l.wallet_id = w.id AND l.currency_type = 'paid_crystal'
  WHERE u.auth_user_id = p_core_user_id;

  IF v_invalid > 0 THEN
    RAISE EXCEPTION 'PAID_VALUE_INVALID_LEDGER';
  END IF;

  -- Reject overflowing intermediate totals even if refunds cancel them out.
  IF v_credit_total > 9007199254740991::numeric
     OR v_refund_total > 9007199254740991::numeric
     OR v_total > 9007199254740991::numeric
     OR v_total < -9007199254740991::numeric THEN
    RAISE EXCEPTION 'PAID_VALUE_TOTAL_OVERFLOW';
  END IF;

  RETURN GREATEST(v_total, 0)::bigint;
END;
$fn$;

REVOKE ALL ON FUNCTION public.farm_v2_effective_paid_crystals(uuid)
  FROM PUBLIC;



-- 0126_farm_v2_account_revocation.sql
CREATE TABLE public.farm_v2_session_revocations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
 reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.farm_v2_session_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_session_revocations FROM PUBLIC;

CREATE FUNCTION public.farm_v2_session_audit_append_only() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN RAISE EXCEPTION 'FARM_AUDIT_IMMUTABLE'; END;
$fn$;
CREATE TRIGGER farm_v2_session_audit_append_only BEFORE UPDATE OR DELETE ON public.farm_v2_session_revocations FOR EACH ROW EXECUTE FUNCTION public.farm_v2_session_audit_append_only();
REVOKE ALL ON FUNCTION public.farm_v2_session_audit_append_only() FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.farm_v2_identity_active(p_user_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $fn$
 SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND deleted_at IS NULL
  AND (banned_until IS NULL OR banned_until<=now()))
 AND NOT EXISTS(SELECT 1 FROM core.users WHERE auth_user_id=p_user_id AND (status<>'active' OR deleted_at IS NOT NULL));
$fn$;
CREATE OR REPLACE FUNCTION public.farm_v2_revoke_user_sessions(p_user_id uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF p_user_id IS NULL OR p_reason NOT IN ('logout','account_disabled','admin_revocation') THEN RAISE EXCEPTION 'INVALID_FARM_REVOCATION'; END IF;
 UPDATE public.launch_tokens SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=p_user_id AND app_id='qiankun-futian';
 UPDATE public.farm_v2_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=p_user_id;
 INSERT INTO public.farm_v2_session_revocations(user_id,reason) VALUES(p_user_id,p_reason);
END;
$fn$;
CREATE OR REPLACE FUNCTION public.farm_v2_account_revocation_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF TG_TABLE_SCHEMA='auth' THEN
  IF NEW.deleted_at IS NOT NULL OR NEW.banned_until>now() THEN PERFORM public.farm_v2_revoke_user_sessions(NEW.id,'account_disabled'); END IF;
 ELSE
  IF NEW.status<>'active' OR NEW.deleted_at IS NOT NULL THEN PERFORM public.farm_v2_revoke_user_sessions(NEW.auth_user_id,'account_disabled'); END IF;
 END IF;
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER farm_v2_auth_account_revocation AFTER UPDATE OF banned_until,deleted_at ON auth.users FOR EACH ROW EXECUTE FUNCTION public.farm_v2_account_revocation_trigger();
CREATE TRIGGER farm_v2_core_account_revocation AFTER UPDATE OF status,deleted_at ON core.users FOR EACH ROW EXECUTE FUNCTION public.farm_v2_account_revocation_trigger();
CREATE OR REPLACE FUNCTION public.farm_v2_exchange_session(p_user_id uuid,p_source_token_hash text,p_session_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_launch record; v_session public.farm_v2_sessions;
BEGIN
  IF p_user_id IS NULL OR p_source_token_hash IS NULL OR p_session_token_hash IS NULL
    OR p_source_token_hash !~ '^[a-f0-9]{64}$' OR p_session_token_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('error','FARM_SESSION_NOT_ACTIVE');
  END IF;
  IF NOT public.farm_v2_identity_active(p_user_id) THEN RETURN jsonb_build_object('error','FARM_SESSION_NOT_ACTIVE'); END IF;
  SELECT * INTO v_launch FROM public.launch_tokens WHERE token_hash=p_source_token_hash
    AND user_id=p_user_id AND app_id='qiankun-futian' AND revoked_at IS NULL AND expires_at>now() FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','FARM_SESSION_NOT_ACTIVE'); END IF;
  SELECT * INTO v_session FROM public.farm_v2_sessions WHERE source_token_hash=p_source_token_hash;
  IF FOUND THEN
    IF v_session.revoked_at IS NOT NULL OR v_session.expires_at<=now()
      OR v_session.last_seen_at<=now()-interval '30 minutes' OR v_session.token_hash<>p_session_token_hash THEN
      RETURN jsonb_build_object('error','FARM_SESSION_NOT_ACTIVE');
    END IF;
  ELSE
    IF v_launch.used_at IS NOT NULL THEN RETURN jsonb_build_object('error','FARM_SESSION_NOT_ACTIVE'); END IF;
    INSERT INTO public.farm_v2_sessions(token_hash,user_id,app_id,source_token_hash)
      VALUES(p_session_token_hash,p_user_id,'qiankun-futian',p_source_token_hash) RETURNING * INTO v_session;
    UPDATE public.launch_tokens SET used_at=now() WHERE token_hash=p_source_token_hash AND user_id=p_user_id;
  END IF;
  RETURN jsonb_build_object('userId',v_session.user_id,'appId',v_session.app_id,'expiresAt',v_session.expires_at);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.farm_v2_use_session(p_token_hash text,p_revoke boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_session public.farm_v2_sessions;
BEGIN
  -- Atomic expiry check/activity update; neither expired nor revoked sessions
  -- can be revived. Launch expiry no longer grants access; root revocation does.
  UPDATE public.farm_v2_sessions s SET last_seen_at=now(),
    revoked_at=CASE WHEN p_revoke THEN now() ELSE s.revoked_at END
  WHERE public.farm_v2_identity_active(s.user_id) AND s.token_hash=p_token_hash AND s.revoked_at IS NULL AND s.expires_at>now()
    AND s.last_seen_at>now()-interval '30 minutes'
    AND EXISTS(SELECT 1 FROM public.launch_tokens l WHERE l.token_hash=s.source_token_hash
      AND l.user_id=s.user_id AND l.app_id=s.app_id AND l.revoked_at IS NULL)
  RETURNING s.* INTO v_session;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','FARM_SESSION_NOT_ACTIVE'); END IF;
  RETURN jsonb_build_object('userId',v_session.user_id,'appId',v_session.app_id,
    'expiresAt',v_session.expires_at,'revoked',p_revoke);
END;
$fn$;
REVOKE ALL ON FUNCTION public.farm_v2_identity_active(uuid),public.farm_v2_revoke_user_sessions(uuid,text),public.farm_v2_account_revocation_trigger() FROM PUBLIC;


-- 0127_farm_v2_paid_operation_authority.sql
CREATE TABLE public.farm_v2_paid_operations (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id), request_id text NOT NULL,
 action text NOT NULL, qualification bigint NOT NULL, state text NOT NULL CHECK(state IN ('OPEN','SETTLED')),
 created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz
);
CREATE INDEX farm_v2_paid_operations_open ON public.farm_v2_paid_operations(user_id) WHERE state='OPEN';
ALTER TABLE public.farm_v2_paid_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_paid_operations FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_begin_paid_operation(p_user_id uuid,p_operation_id uuid,p_request_id text,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_existing public.farm_v2_paid_operations; v_value bigint;
BEGIN
 IF p_user_id IS NULL OR p_operation_id IS NULL OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_action IS NULL OR length(p_action)>250 THEN RAISE EXCEPTION 'INVALID_FARM_AUTHORIZATION'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||p_user_id::text,0));
 SELECT * INTO v_existing FROM public.farm_v2_paid_operations WHERE id=p_operation_id;
 IF FOUND THEN
  IF v_existing.user_id<>p_user_id OR v_existing.request_id<>p_request_id OR v_existing.action<>p_action OR v_existing.state<>'OPEN' THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
  RETURN jsonb_build_object('operationId',v_existing.id,'effectivePaidCrystals',v_existing.qualification);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=now())) OR EXISTS(SELECT 1 FROM core.users WHERE auth_user_id=p_user_id AND (status<>'active' OR deleted_at IS NOT NULL)) THEN RAISE EXCEPTION 'FARM_SESSION_NOT_ACTIVE'; END IF;
 v_value:=public.farm_v2_effective_paid_crystals(p_user_id);
 INSERT INTO public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state) VALUES(p_operation_id,p_user_id,p_request_id,p_action,v_value,'OPEN');
 RETURN jsonb_build_object('operationId',p_operation_id,'effectivePaidCrystals',v_value);
END;
$fn$;
CREATE OR REPLACE FUNCTION public.farm_v2_end_paid_operation(p_user_id uuid,p_operation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||p_user_id::text,0));
 INSERT INTO public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state,settled_at)
 VALUES(p_operation_id,p_user_id,'canceled','canceled',0,'SETTLED',now())
 ON CONFLICT(id) DO UPDATE SET state='SETTLED',settled_at=coalesce(public.farm_v2_paid_operations.settled_at,now())
 WHERE public.farm_v2_paid_operations.user_id=p_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
END;
$fn$;
CREATE OR REPLACE FUNCTION public.farm_v2_paid_ledger_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_owner uuid;
BEGIN
 IF TG_OP<>'INSERT' THEN
  IF OLD.currency_type='paid_crystal' OR NEW.currency_type='paid_crystal' THEN RAISE EXCEPTION 'FARM_LEDGER_IMMUTABLE'; END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF NEW.currency_type<>'paid_crystal' THEN RETURN NEW; END IF;
 SELECT u.auth_user_id INTO v_owner FROM core.wallets w JOIN core.users u ON u.id=w.user_id WHERE w.id=NEW.wallet_id;
 IF v_owner IS NULL THEN RAISE EXCEPTION 'PAID_VALUE_OWNER_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||v_owner::text,0));
 IF NEW.entry_type IN ('refund','adjustment') AND EXISTS(SELECT 1 FROM public.farm_v2_paid_operations WHERE user_id=v_owner AND state='OPEN') THEN
  RAISE EXCEPTION 'FARM_PAID_OPERATION_IN_PROGRESS' USING ERRCODE='55P03';
 END IF;
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER farm_v2_paid_ledger_guard BEFORE INSERT OR UPDATE OR DELETE ON core.wallet_ledgers FOR EACH ROW EXECUTE FUNCTION public.farm_v2_paid_ledger_guard();
CREATE OR REPLACE FUNCTION public.farm_v2_core_identity_immutable()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN RAISE EXCEPTION 'CORE_AUTH_IDENTITY_IMMUTABLE'; END IF; RETURN NEW; END;
$fn$;
CREATE TRIGGER farm_v2_core_identity_immutable BEFORE UPDATE OF auth_user_id ON core.users FOR EACH ROW EXECUTE FUNCTION public.farm_v2_core_identity_immutable();
CREATE OR REPLACE FUNCTION public.farm_v2_apply_authorized_wallet_transaction(
 p_operation_id uuid,p_owner_id uuid,p_request_id text,p_amount integer,p_currency text,p_direction text,p_reason text,p_reference_id text,p_reference_type text,p_original_transaction_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||p_owner_id::text,0));
 PERFORM 1 FROM public.farm_v2_paid_operations WHERE id=p_operation_id AND user_id=p_owner_id AND state='OPEN' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_FENCED'; END IF;
 RETURN public.farm_v2_apply_wallet_transaction(p_owner_id,p_request_id,p_amount,p_currency,p_direction,p_reason,p_reference_id,p_reference_type,p_original_transaction_id);
END;
$fn$;
REVOKE ALL ON FUNCTION public.farm_v2_apply_authorized_wallet_transaction(uuid,uuid,text,integer,text,text,text,text,text,uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.farm_v2_begin_paid_operation(uuid,uuid,text,text),public.farm_v2_end_paid_operation(uuid,uuid),public.farm_v2_paid_ledger_guard(),public.farm_v2_core_identity_immutable() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_wallet_owner_immutable()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'CORE_WALLET_OWNER_IMMUTABLE'; END IF; RETURN NEW; END;
$fn$;
CREATE TRIGGER farm_v2_wallet_owner_immutable BEFORE UPDATE OF user_id ON core.wallets FOR EACH ROW EXECUTE FUNCTION public.farm_v2_wallet_owner_immutable();
REVOKE ALL ON FUNCTION public.farm_v2_wallet_owner_immutable() FROM PUBLIC;

-- 0131_farm_v2_friend_operation_barrier.sql
CREATE TABLE public.farm_v2_friend_operations (
 id uuid PRIMARY KEY REFERENCES public.farm_v2_paid_operations(id), target_operation_id uuid NOT NULL UNIQUE REFERENCES public.farm_v2_paid_operations(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), target_id uuid NOT NULL REFERENCES auth.users(id), request_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('BORROW','ASSIST')), state text NOT NULL CHECK(state IN ('OPEN','SETTLED')),
 created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz, CHECK(actor_id<>target_id)
);
CREATE INDEX farm_v2_friend_operations_open ON public.farm_v2_friend_operations(actor_id,target_id) WHERE state='OPEN';
ALTER TABLE public.farm_v2_friend_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_friend_operations FROM PUBLIC;

CREATE FUNCTION public.farm_v2_begin_friend_operation(p_actor_id uuid,p_target_id uuid,p_operation_id uuid,p_target_operation_id uuid,p_request_id text,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_actor jsonb;v_target jsonb;v_existing public.farm_v2_friend_operations;v_id uuid;
BEGIN
 IF p_actor_id IS NULL OR p_target_id IS NULL OR p_actor_id=p_target_id OR p_operation_id=p_target_operation_id OR p_kind NOT IN ('BORROW','ASSIST') THEN RAISE EXCEPTION 'INVALID_FRIEND_REQUEST'; END IF;
 -- Relationship changes and authorizations share this canonical pair lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-friend:'||least(p_actor_id,p_target_id)::text||':'||greatest(p_actor_id,p_target_id)::text,0));
 FOR v_id IN SELECT x FROM unnest(ARRAY[p_actor_id,p_target_id]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||v_id::text,0));
 END LOOP;
 IF NOT public.farm_v2_identity_active(p_actor_id) OR NOT public.farm_v2_identity_active(p_target_id) OR NOT EXISTS(SELECT 1 FROM public.platform_friendships WHERE user_a_id=least(p_actor_id,p_target_id) AND user_b_id=greatest(p_actor_id,p_target_id) AND status='active') THEN RAISE EXCEPTION 'MUTUAL_FRIEND_REQUIRED'; END IF;
 SELECT * INTO v_existing FROM public.farm_v2_friend_operations WHERE id=p_operation_id;
 IF FOUND AND (v_existing.actor_id<>p_actor_id OR v_existing.target_id<>p_target_id OR v_existing.target_operation_id<>p_target_operation_id OR v_existing.request_id<>p_request_id OR v_existing.kind<>p_kind OR v_existing.state<>'OPEN') THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
 v_actor:=public.farm_v2_begin_paid_operation(p_actor_id,p_operation_id,p_request_id,'FRIEND:'||p_kind||':'||p_target_id::text);
 v_target:=public.farm_v2_begin_paid_operation(p_target_id,p_target_operation_id,p_request_id,'FRIEND:'||p_kind||':'||p_actor_id::text);
 INSERT INTO public.farm_v2_friend_operations(id,target_operation_id,actor_id,target_id,request_id,kind,state) VALUES(p_operation_id,p_target_operation_id,p_actor_id,p_target_id,p_request_id,p_kind,'OPEN') ON CONFLICT(id) DO NOTHING;
 RETURN jsonb_build_object('operationId',p_operation_id,'targetOperationId',p_target_operation_id,'effectivePaidCrystals',v_actor->'effectivePaidCrystals','targetPaidCrystals',v_target->'effectivePaidCrystals');
END;
$fn$;
-- Existing reconciliation can settle the two ordinary paid permits individually.
CREATE FUNCTION public.farm_v2_settle_friend_operation_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 UPDATE public.farm_v2_friend_operations f SET state='SETTLED',settled_at=now() WHERE f.state='OPEN' AND NEW.id IN (f.id,f.target_operation_id) AND NOT EXISTS(SELECT 1 FROM public.farm_v2_paid_operations p WHERE p.id IN (f.id,f.target_operation_id) AND p.state='OPEN');
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER farm_v2_settle_friend_operation_guard AFTER UPDATE OF state ON public.farm_v2_paid_operations FOR EACH ROW EXECUTE FUNCTION public.farm_v2_settle_friend_operation_guard();
CREATE FUNCTION public.farm_v2_end_friend_operation(p_actor_id uuid,p_target_id uuid,p_operation_id uuid,p_target_operation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_existing public.farm_v2_friend_operations;v_id uuid;
BEGIN
 SELECT * INTO v_existing FROM public.farm_v2_friend_operations WHERE id=p_operation_id;
 IF FOUND AND (v_existing.actor_id<>p_actor_id OR v_existing.target_id<>p_target_id OR v_existing.target_operation_id<>p_target_operation_id) THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
 FOR v_id IN SELECT x FROM unnest(ARRAY[p_actor_id,p_target_id]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||v_id::text,0));
 END LOOP;
 -- Tombstones are also safe when a begin response was lost or arrived late.
 PERFORM public.farm_v2_end_paid_operation(p_actor_id,p_operation_id);
 PERFORM public.farm_v2_end_paid_operation(p_target_id,p_target_operation_id);
END;
$fn$;
CREATE FUNCTION public.farm_v2_friend_relationship_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-friend:'||OLD.user_a_id::text||':'||OLD.user_b_id::text,0));
 IF EXISTS(SELECT 1 FROM public.farm_v2_friend_operations WHERE state='OPEN' AND least(actor_id,target_id)=OLD.user_a_id AND greatest(actor_id,target_id)=OLD.user_b_id) THEN RAISE EXCEPTION 'FARM_FRIEND_OPERATION_IN_PROGRESS' USING ERRCODE='55P03'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$fn$;
CREATE TRIGGER farm_v2_friend_relationship_guard BEFORE UPDATE OR DELETE ON public.platform_friendships FOR EACH ROW EXECUTE FUNCTION public.farm_v2_friend_relationship_guard();
CREATE FUNCTION public.farm_v2_friend_identity_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_user uuid;
BEGIN
 IF TG_TABLE_SCHEMA='auth' THEN v_user:=OLD.id; ELSE v_user:=OLD.auth_user_id; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-paid:'||v_user::text,0));
 IF EXISTS(SELECT 1 FROM public.farm_v2_friend_operations WHERE state='OPEN' AND v_user IN (actor_id,target_id)) THEN RAISE EXCEPTION 'FARM_FRIEND_OPERATION_IN_PROGRESS' USING ERRCODE='55P03'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$fn$;
CREATE TRIGGER farm_v2_friend_auth_identity_guard BEFORE UPDATE OF banned_until,deleted_at OR DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.farm_v2_friend_identity_guard();
CREATE TRIGGER farm_v2_friend_core_identity_guard BEFORE UPDATE OF status,deleted_at OR DELETE ON core.users FOR EACH ROW EXECUTE FUNCTION public.farm_v2_friend_identity_guard();
CREATE OR REPLACE FUNCTION public.farm_v2_read_friend_access(p_owner_id uuid,p_target_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF NOT public.farm_v2_identity_active(p_owner_id) THEN RETURN jsonb_build_object('allowed',false); END IF;
 IF p_target_id IS NOT NULL THEN
  IF NOT public.farm_v2_identity_active(p_target_id) OR NOT EXISTS(SELECT 1 FROM public.platform_friendships WHERE user_a_id=least(p_owner_id,p_target_id) AND user_b_id=greatest(p_owner_id,p_target_id) AND status='active') THEN RETURN jsonb_build_object('allowed',false); END IF;
  RETURN jsonb_build_object('allowed',true,'targetPaidCrystals',public.farm_v2_effective_paid_crystals(p_target_id));
 END IF;
 RETURN jsonb_build_object('friends',coalesce((SELECT jsonb_agg(jsonb_build_object('id',CASE WHEN user_a_id=p_owner_id THEN user_b_id ELSE user_a_id END)) FROM public.platform_friendships WHERE p_owner_id IN (user_a_id,user_b_id) AND status='active' AND public.farm_v2_identity_active(CASE WHEN user_a_id=p_owner_id THEN user_b_id ELSE user_a_id END)),'[]'::jsonb));
END;
$fn$;
REVOKE ALL ON FUNCTION public.farm_v2_begin_friend_operation(uuid,uuid,uuid,uuid,text,text),public.farm_v2_end_friend_operation(uuid,uuid,uuid,uuid),public.farm_v2_friend_relationship_guard(),public.farm_v2_friend_identity_guard(),public.farm_v2_settle_friend_operation_guard() FROM PUBLIC;


-- 0134_farm_v2_friend_batch_child_v1.review.sql
-- Owner-review candidate. Do not run against a live database. Route defaults off.
DO $guard$
BEGIN
  IF current_setting('farm_v2.friend_batch_owner_review', true) IS DISTINCT FROM 'approved-isolated-install'
  THEN RAISE EXCEPTION 'FARM_CORE_FRIEND_FENCE_STAGING_ONLY'; END IF;
  IF to_regprocedure('public.farm_v2_begin_friend_operation(uuid,uuid,uuid,uuid,text,text)') IS NULL
    OR to_regprocedure('public.farm_v2_end_friend_operation(uuid,uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
  THEN RAISE EXCEPTION 'FARM_CORE_FRIEND_FENCE_BASELINE_REQUIRED'; END IF;
END $guard$;


CREATE SCHEMA farm_v2_friend_batch_v1;
REVOKE ALL ON SCHEMA farm_v2_friend_batch_v1 FROM PUBLIC;
CREATE TABLE farm_v2_friend_batch_v1.claims (
  operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_operations(id),
  actor_id uuid NOT NULL, request_id text NOT NULL, UNIQUE(actor_id,request_id),
  parent_id uuid NOT NULL, day_start bigint NOT NULL,
  member_threshold int NOT NULL CHECK (member_threshold IN (30,50))
);
CREATE TABLE farm_v2_friend_batch_v1.witnesses (
  operation_id uuid NOT NULL REFERENCES farm_v2_friend_batch_v1.claims(operation_id),
  actor_id uuid NOT NULL, member_id uuid NOT NULL CHECK (actor_id<>member_id),
  PRIMARY KEY(operation_id,member_id)
);
CREATE INDEX stage_friend_witness_identity ON farm_v2_friend_batch_v1.witnesses(member_id,operation_id);
CREATE INDEX stage_friend_witness_edge ON farm_v2_friend_batch_v1.witnesses(actor_id,member_id,operation_id);
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_friend_batch_v1 FROM PUBLIC;
ALTER TABLE farm_v2_friend_batch_v1.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_friend_batch_v1.witnesses ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION farm_v2_friend_batch_v1.lock_if_free(key text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $body$
BEGIN
  -- Refuse repeatable snapshots: a writer must see the witness installed by the
  -- transaction that just released this advisory lock. Multi-row writes never wait
  -- for our additional keys, and ordinary original actions keep their own checks.
  IF current_setting('transaction_isolation') <> 'read committed'
    OR NOT pg_try_advisory_xact_lock(hashtextextended(key,0))
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
END $body$;

CREATE FUNCTION farm_v2_friend_batch_v1.begin_child(
  actor uuid, target uuid, operation uuid, target_operation uuid,
  child_request text, kind text, parent uuid, day_start bigint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
DECLARE
  minimum int;
  chosen uuid[];
  v_id uuid;
  core_day bigint;
  prior farm_v2_friend_batch_v1.claims%ROWTYPE;
  result jsonb;
BEGIN
  IF actor IS NULL OR target IS NULL OR actor=target OR operation IS NULL OR target_operation IS NULL
    OR operation=target_operation OR parent IS NULL OR day_start IS NULL
    OR kind IS NULL OR kind NOT IN ('ASSIST','BORROW')
  THEN RAISE EXCEPTION 'INVALID_FRIEND_REQUEST'; END IF;
  core_day := (extract(epoch FROM (date_trunc('day',(statement_timestamp() AT TIME ZONE 'UTC')
                      + interval '3 hours')-interval '3 hours') AT TIME ZONE 'UTC')*1000)::bigint;
  IF core_day <> day_start THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
  IF child_request IS NULL OR child_request !~ (
    '^farm-'||lower(kind)||'-all:'||day_start::text||':[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ) THEN RAISE EXCEPTION 'INVALID_FRIEND_REQUEST'; END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  minimum := CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END;

  SELECT * INTO prior FROM farm_v2_friend_batch_v1.claims c WHERE c.operation_id=operation;
  IF FOUND THEN
    IF prior.parent_id<>parent OR prior.day_start<>day_start OR prior.member_threshold<>minimum
    THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
    SELECT array_agg(w.member_id ORDER BY w.member_id) INTO chosen
      FROM farm_v2_friend_batch_v1.witnesses w WHERE w.operation_id=operation AND w.actor_id=actor;
  ELSE
    -- Exactly K witnesses, including the authorized target. Other removals
    -- can still commit while the active count remains at least K.
    SELECT array_agg(pick.member ORDER BY pick.member) INTO chosen FROM (
      SELECT sorted.member FROM (
        SELECT DISTINCT CASE WHEN rel.user_a_id=actor THEN rel.user_b_id ELSE rel.user_a_id END AS member
        FROM public.platform_friendships rel WHERE actor IN (rel.user_a_id,rel.user_b_id) AND rel.status='active'
      ) sorted WHERE public.farm_v2_identity_active(sorted.member)
      ORDER BY (sorted.member=target) DESC,sorted.member LIMIT minimum
    ) pick;
  END IF;
  IF COALESCE(cardinality(chosen),0)<>minimum THEN RAISE EXCEPTION 'FRIEND_BATCH_LOCKED'; END IF;
  IF NOT target=ANY(chosen) THEN RAISE EXCEPTION 'MUTUAL_FRIEND_REQUIRED'; END IF;
  -- Same two-phase order as 0131 BEGIN: canonical relationship keys, then
  -- ordered paid-identity keys. Both graph and identity writers use these keys.
  FOR v_id IN SELECT u FROM unnest(chosen) u ORDER BY least(actor,u), greatest(actor,u) LOOP
    PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-friend:'||least(actor,v_id)::text||':'||greatest(actor,v_id)::text);
  END LOOP;
  FOR v_id IN SELECT u FROM unnest(chosen||actor) u ORDER BY u LOOP
    PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-paid:'||v_id::text);
  END LOOP;
  -- Recheck the exact witnesses after obtaining locks; no count read alone
  -- or user-supplied count may stand in for active relationships and identities.
  IF NOT public.farm_v2_identity_active(actor) OR EXISTS (
    SELECT FROM unnest(chosen) m WHERE NOT public.farm_v2_identity_active(m)
      OR NOT EXISTS(SELECT FROM public.platform_friendships f WHERE f.user_a_id=least(actor,m)
           AND f.user_b_id=greatest(actor,m) AND f.status='active')
  ) THEN RAISE EXCEPTION 'FRIEND_BATCH_LOCKED'; END IF;

  IF EXISTS (SELECT FROM farm_v2_friend_batch_v1.claims c JOIN public.farm_v2_friend_operations f
      ON f.id=c.operation_id WHERE f.actor_id=actor AND f.state='OPEN' AND f.id<>operation)
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  result:=public.farm_v2_begin_friend_operation(actor,target,operation,target_operation,child_request,kind);
  INSERT INTO farm_v2_friend_batch_v1.claims(operation_id,actor_id,request_id,parent_id,day_start,member_threshold) VALUES(operation,actor,child_request,parent,day_start,minimum) ON CONFLICT DO NOTHING;
  IF NOT EXISTS(SELECT FROM farm_v2_friend_batch_v1.claims c WHERE c.operation_id=operation
      AND c.parent_id=parent AND c.day_start=begin_child.day_start AND c.member_threshold=minimum)
  THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
  INSERT INTO farm_v2_friend_batch_v1.witnesses SELECT operation,actor,u FROM unnest(chosen) u ON CONFLICT DO NOTHING;
  IF (SELECT count(*) FROM farm_v2_friend_batch_v1.witnesses w WHERE w.operation_id=operation)<>minimum
  THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
  RETURN result || jsonb_build_object('membership', jsonb_build_object(
    'kind',kind,'parentId',parent,'dayStart',day_start,'required',minimum,'held',true));
END $body$;

CREATE FUNCTION farm_v2_friend_batch_v1.check_edge() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
BEGIN
  IF OLD.status='active' AND
      (TG_OP='DELETE' OR NEW.status IS DISTINCT FROM OLD.status OR
       NEW.user_a_id IS DISTINCT FROM OLD.user_a_id OR NEW.user_b_id IS DISTINCT FROM OLD.user_b_id) THEN
    PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-friend:'||OLD.user_a_id::text||':'||OLD.user_b_id::text);
    IF EXISTS (SELECT FROM farm_v2_friend_batch_v1.witnesses w JOIN public.farm_v2_friend_operations f
       ON f.id=w.operation_id AND f.state='OPEN'
       WHERE (w.actor_id=OLD.user_a_id AND w.member_id=OLD.user_b_id)
          OR (w.actor_id=OLD.user_b_id AND w.member_id=OLD.user_a_id))
    THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $body$;

CREATE FUNCTION farm_v2_friend_batch_v1.check_identity() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
DECLARE member uuid;
BEGIN
  IF TG_TABLE_SCHEMA='auth' THEN
    member:=OLD.id;
    IF TG_OP='UPDATE' AND NEW.id=OLD.id AND NEW.deleted_at IS NULL
       AND (NEW.banned_until IS NULL OR NEW.banned_until<=statement_timestamp()) THEN RETURN NEW; END IF;
  ELSE
    member:=CASE WHEN TG_OP='INSERT' THEN NEW.auth_user_id ELSE OLD.auth_user_id END;
    IF TG_OP<>'DELETE' AND NEW.status='active' AND NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-paid:'||member::text);
  IF EXISTS (SELECT FROM farm_v2_friend_batch_v1.witnesses w JOIN public.farm_v2_friend_operations f
       ON f.id=w.operation_id AND f.state='OPEN' WHERE w.member_id=member)
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $body$;
CREATE TRIGGER aa_farm_friend_batch_stage_edge BEFORE UPDATE OR DELETE ON public.platform_friendships
  FOR EACH ROW EXECUTE FUNCTION farm_v2_friend_batch_v1.check_edge();
CREATE TRIGGER aa_farm_friend_batch_stage_auth BEFORE UPDATE OF id,banned_until,deleted_at OR DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION farm_v2_friend_batch_v1.check_identity();
CREATE TRIGGER aa_farm_friend_batch_stage_core BEFORE INSERT OR UPDATE OF status,deleted_at OR DELETE ON core.users
  FOR EACH ROW EXECUTE FUNCTION farm_v2_friend_batch_v1.check_identity();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_friend_batch_v1 FROM PUBLIC;

CREATE FUNCTION public.farm_v2_begin_friend_batch_child_v1(
 p_actor_id uuid,p_target_id uuid,p_operation_id uuid,p_target_operation_id uuid,
 p_request_id text,p_kind text,p_parent_id uuid,p_day_start bigint
) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $rpc$
 SELECT farm_v2_friend_batch_v1.begin_child(p_actor_id,p_target_id,p_operation_id,
   p_target_operation_id,p_request_id,p_kind,p_parent_id,p_day_start);
$rpc$;
REVOKE ALL ON FUNCTION public.farm_v2_begin_friend_batch_child_v1(uuid,uuid,uuid,uuid,text,text,uuid,bigint) FROM PUBLIC;


-- held-transcript.sql
-- Disposable only, no hosted routes, rights/roles, or signing material.
CREATE SCHEMA farm_friend_held_transcript_fixture;
CREATE TABLE farm_friend_held_transcript_fixture.leases(
 marker uuid PRIMARY KEY, issuer_origin text NOT NULL,farm_deployment text NOT NULL,core_deployment text NOT NULL,
 kid text NOT NULL CHECK(kid~'^[a-f0-9]{64}$'),valid_until_ms bigint NOT NULL,
 CHECK(farm_deployment<>core_deployment)
);
CREATE TABLE farm_friend_held_transcript_fixture.issued(
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_operations(id),
 nonce_sha256 text UNIQUE NOT NULL CHECK(nonce_sha256~'^[a-f0-9]{64}$'),
 canonical jsonb NOT NULL
);
ALTER TABLE farm_friend_held_transcript_fixture.leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_friend_held_transcript_fixture.issued ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION farm_friend_held_transcript_fixture.seal(
 mark uuid,a uuid,t uuid,k text,parent uuid,child text,day_ms bigint,op uuid,top uuid,n text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE l farm_friend_held_transcript_fixture.leases%ROWTYPE;
 q farm_friend_held_transcript_fixture.issued%ROWTYPE;
 u uuid; p bigint; e bigint;
 f public.farm_v2_friend_operations%ROWTYPE; c farm_v2_friend_batch_v1.claims%ROWTYPE;
 p1 public.farm_v2_paid_operations%ROWTYPE; p2 public.farm_v2_paid_operations%ROWTYPE;
 payload jsonb; expected_hash text;
BEGIN
 IF mark IS NULL OR a IS NULL OR t IS NULL OR a=t OR k NOT IN ('ASSIST','BORROW') OR k IS NULL OR
    parent IS NULL OR child IS NULL OR day_ms IS NULL OR op IS NULL OR top IS NULL OR op=top OR
    n IS NULL OR n!~'^[a-zA-Z0-9_-]{43}$'
 THEN RAISE EXCEPTION 'FARM_HELD_TRANSCRIPT_INVALID'; END IF;
 -- Existing canonical Core paid keys avoid crossing ordered End/settlement writes.
 FOR u IN SELECT x FROM unnest(ARRAY[a,t]) x ORDER BY x LOOP
   PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-paid:'||u::text);
 END LOOP;
 SELECT * INTO l FROM farm_friend_held_transcript_fixture.leases WHERE marker=mark FOR SHARE;
 SELECT * INTO f FROM public.farm_v2_friend_operations WHERE id=op FOR SHARE;
 SELECT * INTO c FROM farm_v2_friend_batch_v1.claims WHERE operation_id=op FOR SHARE;
 SELECT * INTO p1 FROM public.farm_v2_paid_operations WHERE id=op FOR SHARE;
 SELECT * INTO p2 FROM public.farm_v2_paid_operations WHERE id=top FOR SHARE;
 p:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 e:=least(l.valid_until_ms,p+45000,day_ms+86400000);
 IF l.marker IS NULL OR p>=e OR ((p+10800000)/86400000)*86400000-10800000<>day_ms OR
    f.id IS NULL OR f.state<>'OPEN' OR (f.actor_id,f.target_id,f.target_operation_id,f.request_id,f.kind)
     IS DISTINCT FROM (a,t,top,child,k) OR
    c.operation_id IS NULL OR (c.actor_id,c.request_id,c.parent_id,c.day_start,c.member_threshold)
     IS DISTINCT FROM (a,child,parent,day_ms,CASE WHEN k='ASSIST' THEN 30 ELSE 50 END) OR
    (SELECT count(*) FROM farm_v2_friend_batch_v1.witnesses WHERE operation_id=op AND actor_id=a)<>c.member_threshold OR
    p1.id IS NULL OR p2.id IS NULL OR (p1.user_id,p1.request_id,p1.action,p1.state) IS DISTINCT FROM (a,child,'FRIEND:'||k||':'||t::text,'OPEN') OR
    (p2.user_id,p2.request_id,p2.action,p2.state) IS DISTINCT FROM (t,child,'FRIEND:'||k||':'||a::text,'OPEN')
 THEN RAISE EXCEPTION 'FARM_HELD_TRANSCRIPT_DURABLE_PROOF_REQUIRED'; END IF;
 expected_hash:=encode(sha256(convert_to(n,'UTF8')),'hex');
 SELECT * INTO q FROM farm_friend_held_transcript_fixture.issued WHERE operation_id=op FOR UPDATE;
 IF q.operation_id IS NOT NULL THEN
   IF q.nonce_sha256<>expected_hash OR q.canonical->>'marker'<>mark::text OR
      (q.canonical->>'validUntilMs')::bigint<=p OR
      q.canonical->>'keyId'<>l.kid OR q.canonical->>'issuerOrigin'<>l.issuer_origin OR
      q.canonical->>'farmDeployment'<>l.farm_deployment OR q.canonical->>'coreDeployment'<>l.core_deployment OR
      (q.canonical->>'validUntilMs')::bigint>l.valid_until_ms
   THEN RAISE EXCEPTION 'FARM_HELD_TRANSCRIPT_REPLAY_MISMATCH'; END IF;
   RETURN q.canonical;
 END IF;
 payload:=jsonb_build_object(
  'version',1,'appId','qiankun-futian','scope','farm.friend.batch.held.v1','issuerOrigin',l.issuer_origin,
  'audience',l.farm_deployment,'farmDeployment',l.farm_deployment,'coreDeployment',l.core_deployment,'marker',mark,'keyId',l.kid,
  'actorId',a,'targetId',t,'kind',k,'parentId',parent,'requestId',child,'dayStart',day_ms,'operationId',op,'targetOperationId',top,
  'nonce',n,'issuedAtMs',p,'validUntilMs',e,'required',c.member_threshold,
  'effectivePaidCrystals',p1.qualification,'targetPaidCrystals',p2.qualification);
 INSERT INTO farm_friend_held_transcript_fixture.issued VALUES(op,expected_hash,payload);
 RETURN payload;
END $$;
REVOKE ALL ON SCHEMA farm_friend_held_transcript_fixture FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_friend_held_transcript_fixture FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_friend_held_transcript_fixture FROM PUBLIC;

-- candidate-held-end.sql
-- Disposable Core End adapter. Direct use/mount on hosted Core is not authorized.
CREATE TABLE farm_friend_held_transcript_fixture.ends(
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_operations(id),
 marker uuid NOT NULL,farm_deployment text NOT NULL,core_deployment text NOT NULL,
 evidence jsonb NOT NULL,settled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE farm_friend_held_transcript_fixture.ends ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION farm_friend_held_transcript_fixture.end_exact(
 mark uuid, farm_depl text, core_depl text, a uuid,t uuid,k text,parent uuid,child text,day_ms bigint,
 op uuid,top uuid,proof jsonb,challenge_expires bigint
) RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE who uuid; at_ms bigint;
 f public.farm_v2_friend_operations%ROWTYPE; c farm_v2_friend_batch_v1.claims%ROWTYPE;
 l farm_friend_held_transcript_fixture.leases%ROWTYPE;
 q farm_friend_held_transcript_fixture.issued%ROWTYPE;
 past farm_friend_held_transcript_fixture.ends%ROWTYPE;
BEGIN
 IF mark IS NULL OR a IS NULL OR t IS NULL OR a=t OR op IS NULL OR top IS NULL OR op=top OR
   NOT coalesce(proof='{"outcome":"FENCED_NO_WRITE"}'::jsonb OR
      (proof->>'outcome'='COMMITTED' AND proof->>'receiptSha256'~'^[a-f0-9]{64}$'
       AND proof=jsonb_build_object('outcome','COMMITTED','receiptSha256',proof->>'receiptSha256')),false)
 THEN RAISE EXCEPTION 'FARM_CANDIDATE_END_SCOPE_MISMATCH'; END IF;
 FOR who IN SELECT x FROM unnest(ARRAY[a,t]) x ORDER BY x LOOP
   PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-paid:'||who::text);
 END LOOP;
 SELECT * INTO l FROM farm_friend_held_transcript_fixture.leases WHERE marker=mark FOR SHARE;
 SELECT * INTO f FROM public.farm_v2_friend_operations WHERE id=op FOR UPDATE;
 SELECT * INTO c FROM farm_v2_friend_batch_v1.claims WHERE operation_id=op FOR SHARE;
 SELECT * INTO q FROM farm_friend_held_transcript_fixture.issued WHERE operation_id=op FOR SHARE;
 at_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF f.id IS NULL OR c.operation_id IS NULL OR q.operation_id IS NULL OR l.marker IS NULL OR
   (l.farm_deployment,l.core_deployment) IS DISTINCT FROM(farm_depl,core_depl) OR
   (f.actor_id,f.target_id,f.target_operation_id,f.kind,f.request_id) IS DISTINCT FROM(a,t,top,k,child) OR
   (c.actor_id,c.request_id,c.parent_id,c.day_start) IS DISTINCT FROM(a,child,parent,day_ms) OR
   (q.canonical->>'marker',q.canonical->>'farmDeployment',q.canonical->>'coreDeployment',q.canonical->>'keyId')
     IS DISTINCT FROM(mark::text,farm_depl,core_depl,l.kid) OR
   NOT coalesce(public.farm_v2_identity_active(a),false) OR NOT coalesce(public.farm_v2_identity_active(t),false) OR
   ((at_ms+10800000)/86400000)*86400000-10800000<>day_ms
 THEN RAISE EXCEPTION 'FARM_CANDIDATE_END_SCOPE_MISMATCH'; END IF;
 SELECT * INTO past FROM farm_friend_held_transcript_fixture.ends WHERE operation_id=op;
 IF FOUND THEN
    IF past.evidence IS DISTINCT FROM proof OR f.state<>'SETTLED'
    THEN RAISE EXCEPTION 'FARM_CANDIDATE_END_REPLAY_MISMATCH'; END IF;
    RETURN true;
 END IF;
 IF f.state<>'OPEN' OR challenge_expires IS NULL OR at_ms>=challenge_expires OR
    at_ms>=l.valid_until_ms OR at_ms>=(q.canonical->>'validUntilMs')::bigint
 THEN RAISE EXCEPTION 'FARM_CANDIDATE_END_EXPIRED'; END IF;
 PERFORM public.farm_v2_end_friend_operation(a,t,op,top);
 IF NOT EXISTS(SELECT FROM public.farm_v2_friend_operations z WHERE z.id=op AND z.state='SETTLED') OR
    (SELECT count(*) FROM public.farm_v2_paid_operations z WHERE z.id IN(op,top) AND z.state='SETTLED')<>2
 THEN RAISE EXCEPTION 'FARM_CANDIDATE_END_UNCONFIRMED'; END IF;
 INSERT INTO farm_friend_held_transcript_fixture.ends(operation_id,marker,farm_deployment,core_deployment,evidence)
 VALUES(op,mark,farm_depl,core_depl,proof);
 RETURN true;
END $$;
REVOKE ALL ON TABLE farm_friend_held_transcript_fixture.ends FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_friend_held_transcript_fixture.end_exact(uuid,text,text,uuid,uuid,text,uuid,text,bigint,uuid,uuid,jsonb,bigint) FROM PUBLIC;

 $install_sql$;
 REVOKE ALL ON SCHEMA core,auth FROM PUBLIC;
 REVOKE ALL ON ALL TABLES IN SCHEMA auth,core,public,farm_v2_friend_batch_v1,farm_friend_held_transcript_fixture FROM PUBLIC;
 REVOKE ALL ON ALL FUNCTIONS IN SCHEMA auth,core,public,farm_v2_friend_batch_v1,farm_friend_held_transcript_fixture FROM PUBLIC;
 REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 IF EXISTS(
  SELECT FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
   WHERE s.nspname IN ('auth','core','public','farm_v2_friend_batch_v1','farm_friend_held_transcript_fixture') AND a.grantee<>c.relowner
 ) OR EXISTS(
  SELECT FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
   WHERE s.nspname IN ('auth','core','public','farm_v2_friend_batch_v1','farm_friend_held_transcript_fixture') AND a.grantee<>p.proowner
 ) OR EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM core.users)
 OR EXISTS(SELECT FROM public.platform_friendships) OR EXISTS(SELECT FROM farm_friend_held_transcript_fixture.leases)
 THEN RAISE EXCEPTION 'CORE_BATCH_PRIVATE_EMPTY_INSTALL_REQUIRED'; END IF;
END $qa_install$;

 $empty_core_ddl$;
 EXECUTE $pull_end_ddl$
DO $outer_core_pull_end$
BEGIN
-- Exact Core QA fixture only; reject production and the ordinary test DB.
SET LOCAL search_path=pg_catalog,public;
DO $target$
BEGIN
 IF current_database()<>'core_friend_trade_qa'
  OR current_user<>'neondb_owner' OR current_user<>session_user
  OR NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=current_user)
  OR EXISTS(SELECT FROM pg_catalog.pg_database d CROSS JOIN LATERAL
       pg_catalog.aclexplode(coalesce(d.datacl,pg_catalog.acldefault('d',d.datdba))) a
       WHERE d.datname=current_database() AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
  OR NOT (
     (current_setting('server_version_num')::int/10000=18 AND
      (SELECT count(*) FROM pg_catalog.pg_settings WHERE context='postmaster' AND source='configuration file'
       AND ((name='neon.project_id' AND setting='sweet-rain-50764830') OR
            (name='neon.branch_id' AND setting='br-red-pond-bidf0s14')))=2)
     OR (current_setting('server_version_num')::int/10000=16 AND
         coalesce(inet_server_addr()='127.0.0.1'::inet,false)
         AND current_setting('neon.project_id',true) IS NULL AND current_setting('neon.branch_id',true) IS NULL)
  )
  OR to_regprocedure('farm_friend_held_transcript_fixture.end_exact(uuid,text,text,uuid,uuid,text,uuid,text,bigint,uuid,uuid,jsonb,bigint)') IS NULL
 THEN RAISE EXCEPTION 'FARM_PULL_END_CORE_QA_ONLY'; END IF;
END $target$;

-- Unmounted owner-only Core QA End pull lane. No grants or credentials.
CREATE TABLE farm_friend_held_transcript_fixture.pull_end_challenge_v1(
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_operations(id),
 nonce text UNIQUE NOT NULL CHECK(nonce~'^[A-Za-z0-9_-]{32}$'),
 canonical jsonb NOT NULL, expires_ms bigint NOT NULL,
 evidence jsonb,
 consumed_at timestamptz,
 CHECK((evidence IS NULL)=(consumed_at IS NULL))
);
ALTER TABLE farm_friend_held_transcript_fixture.pull_end_challenge_v1 ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION farm_friend_held_transcript_fixture.issue_pull_end_v1(
 mark uuid, farm_depl text, core_depl text, pair jsonb, nonce_request text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $proc$
DECLARE op uuid:=(pair->>'operationId')::uuid; a uuid:=(pair->>'actorId')::uuid; t uuid:=(pair->>'targetId')::uuid;
 existing farm_friend_held_transcript_fixture.pull_end_challenge_v1%ROWTYPE;
 f public.farm_v2_friend_operations%ROWTYPE; c farm_v2_friend_batch_v1.claims%ROWTYPE;
 q farm_friend_held_transcript_fixture.issued%ROWTYPE; l farm_friend_held_transcript_fixture.leases%ROWTYPE;
 ms bigint; v_canonical jsonb;
BEGIN
 IF op IS NULL OR a IS NULL OR t IS NULL OR mark IS NULL OR a=t OR nonce_request IS NULL OR nonce_request!~'^[A-Za-z0-9_-]{32}$'
 THEN RAISE EXCEPTION 'FARM_PULL_END_BAD_SCOPE'; END IF;
 PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-candidate-pull-end:'||op::text);
 SELECT * INTO f FROM public.farm_v2_friend_operations WHERE id=op;
 SELECT * INTO c FROM farm_v2_friend_batch_v1.claims WHERE operation_id=op;
 SELECT * INTO q FROM farm_friend_held_transcript_fixture.issued WHERE operation_id=op;
 SELECT * INTO l FROM farm_friend_held_transcript_fixture.leases WHERE marker=mark;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF f.state IS DISTINCT FROM 'OPEN' OR
  (f.actor_id,f.target_id,f.target_operation_id::text,f.kind,f.request_id) IS DISTINCT FROM
   (a,t,pair->>'targetOperationId',pair->>'kind',pair->>'requestId')
  OR (c.actor_id,c.parent_id::text,c.request_id,c.day_start::text) IS DISTINCT FROM
   (a,pair->>'parentId',pair->>'requestId',pair->>'dayStart')
  OR pair IS DISTINCT FROM q.canonical-ARRAY['version','appId','scope','issuerOrigin','audience','farmDeployment',
    'coreDeployment','marker','keyId','nonce','issuedAtMs','validUntilMs','required','effectivePaidCrystals','targetPaidCrystals']
  OR (q.canonical->>'marker',q.canonical->>'farmDeployment',q.canonical->>'coreDeployment',q.canonical->>'keyId') IS DISTINCT FROM
   (mark::text,farm_depl,core_depl,l.kid)
  OR (l.farm_deployment,l.core_deployment) IS DISTINCT FROM (farm_depl,core_depl)
  OR NOT coalesce(public.farm_v2_identity_active(a),false) OR NOT coalesce(public.farm_v2_identity_active(t),false)
  OR ((ms+10800000)/86400000)*86400000-10800000<>c.day_start
  OR ms+12000>least(l.valid_until_ms,(q.canonical->>'validUntilMs')::bigint,c.day_start+86400000)
  OR (SELECT count(*) FROM public.farm_v2_paid_operations WHERE id IN(op,f.target_operation_id) AND state='OPEN')<>2
 THEN RAISE EXCEPTION 'FARM_PULL_END_NO_HELD_SCOPE'; END IF;
 SELECT * INTO existing FROM farm_friend_held_transcript_fixture.pull_end_challenge_v1 WHERE operation_id=op FOR UPDATE;
 IF FOUND AND existing.consumed_at IS NOT NULL THEN RAISE EXCEPTION 'FARM_PULL_END_ALREADY_CONSUMED'; END IF;
 IF existing.expires_ms>ms THEN
  IF existing.canonical->'pair' IS DISTINCT FROM pair OR existing.canonical->>'marker' IS DISTINCT FROM mark::text
    OR existing.canonical->>'farmDeployment' IS DISTINCT FROM farm_depl OR existing.canonical->>'coreDeployment' IS DISTINCT FROM core_depl
  THEN RAISE EXCEPTION 'FARM_PULL_END_BAD_SCOPE'; END IF;
  RETURN existing.canonical;
 END IF;
 v_canonical:=jsonb_build_object('app','qiankun-futian','scope','farm.friend.batch.end.v1','aud',farm_depl,
  'farmDeployment',farm_depl,'coreDeployment',core_depl,'marker',mark,'nonce',nonce_request,'issued',ms,'expires',ms+12000,'pair',pair);
 INSERT INTO farm_friend_held_transcript_fixture.pull_end_challenge_v1 AS old(operation_id,nonce,canonical,expires_ms)
 VALUES(op,nonce_request,v_canonical,ms+12000) ON CONFLICT (operation_id) DO UPDATE
 SET nonce=EXCLUDED.nonce,canonical=EXCLUDED.canonical,expires_ms=EXCLUDED.expires_ms;
 RETURN v_canonical;
END $proc$;

CREATE FUNCTION farm_friend_held_transcript_fixture.finish_pull_end_v1(challenge jsonb,farm_evidence jsonb)
 RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $proc$
DECLARE pair jsonb:=challenge->'pair'; op uuid:=(pair->>'operationId')::uuid;
 existing farm_friend_held_transcript_fixture.pull_end_challenge_v1%ROWTYPE;
 verified boolean;
BEGIN
 IF op IS NULL OR farm_evidence IS NULL THEN RAISE EXCEPTION 'FARM_PULL_END_BAD_SCOPE'; END IF;
 PERFORM farm_v2_friend_batch_v1.lock_if_free('farm-v2-candidate-pull-end:'||op::text);
 SELECT * INTO existing FROM farm_friend_held_transcript_fixture.pull_end_challenge_v1 WHERE operation_id=op FOR UPDATE;
 IF NOT FOUND OR existing.canonical IS DISTINCT FROM challenge OR existing.nonce IS DISTINCT FROM challenge->>'nonce'
 THEN RAISE EXCEPTION 'FARM_PULL_END_CHALLENGE_NOT_ISSUED'; END IF;
 IF existing.consumed_at IS NOT NULL AND existing.evidence IS DISTINCT FROM farm_evidence
 THEN RAISE EXCEPTION 'FARM_PULL_END_REPLAY_MISMATCH'; END IF;
 IF existing.consumed_at IS NULL AND floor(extract(epoch FROM clock_timestamp())*1000)::bigint>=existing.expires_ms
 THEN RAISE EXCEPTION 'FARM_PULL_END_CHALLENGE_EXPIRED'; END IF;
 verified:=farm_friend_held_transcript_fixture.end_exact((challenge->>'marker')::uuid,
  challenge->>'farmDeployment',challenge->>'coreDeployment',(pair->>'actorId')::uuid,(pair->>'targetId')::uuid,
  pair->>'kind',(pair->>'parentId')::uuid,pair->>'requestId',(pair->>'dayStart')::bigint,op,
  (pair->>'targetOperationId')::uuid,farm_evidence,existing.expires_ms);
 IF verified IS DISTINCT FROM true THEN RAISE EXCEPTION 'FARM_PULL_END_NOT_SETTLED'; END IF;
 IF existing.consumed_at IS NULL THEN
  UPDATE farm_friend_held_transcript_fixture.pull_end_challenge_v1 SET evidence=farm_evidence,consumed_at=clock_timestamp() WHERE operation_id=op;
 END IF;
 RETURN true;
END $proc$;
REVOKE ALL ON TABLE farm_friend_held_transcript_fixture.pull_end_challenge_v1 FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_friend_held_transcript_fixture.issue_pull_end_v1(uuid,text,text,jsonb,text),
 farm_friend_held_transcript_fixture.finish_pull_end_v1(jsonb,jsonb) FROM PUBLIC;


RAISE NOTICE 'CORE_QA_PULL_END_SCHEMA_INSTALLED';
END $outer_core_pull_end$;

 $pull_end_ddl$;
END $core_qa_new$;
