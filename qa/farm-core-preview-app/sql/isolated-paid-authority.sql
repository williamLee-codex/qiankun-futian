-- ISOLATED AUTH ONLY. Verified caller target: jfedyxmfnhghwvszsycg.
-- Original source blobs: 0006 5f4a314a855fa17c6e31228f4d42fd3a734dfbee; 0125 0de6e4e7d9bb7706748528088dcca091727f1722; 0127 a7f885d8e925fef566813e2acdf36491b04cce71.
-- No data import. No public or service-role direct wallet-table access.
BEGIN;
SET LOCAL statement_timeout='12s';
SET LOCAL lock_timeout='2s';
DO $scope$
BEGIN
 IF to_regclass('core.users') IS NULL OR to_regclass('public.launch_tokens') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('core.wallets') IS NOT NULL OR to_regclass('core.wallet_ledgers') IS NOT NULL
 OR to_regclass('public.farm_v2_paid_operations') IS NOT NULL
 OR EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM core.users)
 OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='core.users'::regclass AND attname='id' AND NOT attisdropped)
 THEN RAISE EXCEPTION 'Not the expected empty isolated Farm Auth baseline'; END IF;
END
$scope$;
ALTER TABLE core.users ADD COLUMN id uuid NOT NULL UNIQUE DEFAULT pg_catalog.gen_random_uuid();
CREATE TABLE IF NOT EXISTS core.wallets (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CONSTRAINT wallets_pkey PRIMARY KEY (id),
  CONSTRAINT wallets_user_id_key UNIQUE (user_id),
  CONSTRAINT wallets_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES core.users(id) ON DELETE RESTRICT,
  CONSTRAINT wallets_status_check
    CHECK (status IN ('active', 'suspended', 'closed')),
  CONSTRAINT wallets_closed_at_status_check
    CHECK (
      (status = 'closed' AND closed_at IS NOT NULL)
      OR
      (status <> 'closed' AND closed_at IS NULL)
    )
);

COMMENT ON TABLE core.wallets IS
'Wallet aggregate root for platform value ownership. Wallet value must be derived from Ledger entries and this table must not store mutable currency totals.';
COMMENT ON COLUMN core.wallets.id IS
'Wallet aggregate UUID.';
COMMENT ON COLUMN core.wallets.user_id IS
'Owning User aggregate reference. V1 allows one Wallet per User.';
COMMENT ON COLUMN core.wallets.status IS
'Wallet status. Allowed values are active, suspended, and closed.';
COMMENT ON COLUMN core.wallets.created_at IS
'Timestamp when the Wallet was created.';
COMMENT ON COLUMN core.wallets.updated_at IS
'Timestamp when the Wallet was last updated.';
COMMENT ON COLUMN core.wallets.closed_at IS
'Timestamp when the Wallet was closed. This may be set only when status is closed.';

CREATE INDEX IF NOT EXISTS wallets_status_idx
  ON core.wallets (status);

CREATE TABLE IF NOT EXISTS core.wallet_ledgers (
  id uuid DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL,
  currency_type text NOT NULL,
  entry_type text NOT NULL,
  amount bigint NOT NULL,
  reference_type text NOT NULL,
  reference_id uuid,
  idempotency_key text NOT NULL,
  description text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallet_ledgers_pkey PRIMARY KEY (id),
  CONSTRAINT wallet_ledgers_wallet_id_fkey
    FOREIGN KEY (wallet_id) REFERENCES core.wallets(id) ON DELETE RESTRICT,
  CONSTRAINT wallet_ledgers_currency_type_check
    CHECK (currency_type IN ('gold', 'paid_crystal', 'gifted_crystal', 'farm_bound_crystal')),
  CONSTRAINT wallet_ledgers_entry_type_check
    CHECK (entry_type IN ('credit', 'debit', 'refund', 'adjustment')),
  CONSTRAINT wallet_ledgers_amount_check
    CHECK (amount > 0),
  CONSTRAINT wallet_ledgers_reference_type_check
    CHECK (
      btrim(reference_type) <> ''
      AND lower(btrim(reference_type)) <> 'secret'
      AND lower(btrim(reference_type)) <> 'token'
      AND lower(btrim(reference_type)) <> 'payment_credential'
    ),
  CONSTRAINT wallet_ledgers_idempotency_key_check
    CHECK (btrim(idempotency_key) <> ''),
  CONSTRAINT wallet_ledgers_idempotency_key_key UNIQUE (idempotency_key)
);

COMMENT ON TABLE core.wallet_ledgers IS
'Immutable append-only Wallet ledger entries. Wallet Ledger is Level 4 Highly Sensitive and must not be updated, deleted, or used to store payment credentials.';
COMMENT ON COLUMN core.wallet_ledgers.id IS
'Wallet Ledger entry UUID.';
COMMENT ON COLUMN core.wallet_ledgers.wallet_id IS
'Owning Wallet aggregate reference. Deletion is restricted to preserve ledger continuity.';
COMMENT ON COLUMN core.wallet_ledgers.currency_type IS
'Approved currency type. Allowed values are gold, paid_crystal, gifted_crystal, and farm_bound_crystal.';
COMMENT ON COLUMN core.wallet_ledgers.entry_type IS
'Ledger entry direction and correction type. Allowed values are credit, debit, refund, and adjustment.';
COMMENT ON COLUMN core.wallet_ledgers.amount IS
'Positive ledger amount. Direction is represented by entry_type.';
COMMENT ON COLUMN core.wallet_ledgers.reference_type IS
'Structured business source type. This must not store secrets, tokens, or payment credentials.';
COMMENT ON COLUMN core.wallet_ledgers.reference_id IS
'Optional UUID reference to the structured business source.';
COMMENT ON COLUMN core.wallet_ledgers.idempotency_key IS
'Unique idempotency key for append-only ledger writes.';
COMMENT ON COLUMN core.wallet_ledgers.description IS
'Optional human-readable ledger note. This must not store secrets, tokens, or payment credentials.';
COMMENT ON COLUMN core.wallet_ledgers.occurred_at IS
'Business timestamp when the ledger event occurred.';
COMMENT ON COLUMN core.wallet_ledgers.created_at IS
'Timestamp when the ledger entry was committed to the database.';

CREATE INDEX IF NOT EXISTS wallet_ledgers_wallet_id_idx
  ON core.wallet_ledgers (wallet_id);

CREATE INDEX IF NOT EXISTS wallet_ledgers_currency_type_idx
  ON core.wallet_ledgers (currency_type);

CREATE INDEX IF NOT EXISTS wallet_ledgers_entry_type_idx
  ON core.wallet_ledgers (entry_type);

CREATE INDEX IF NOT EXISTS wallet_ledgers_occurred_at_idx
  ON core.wallet_ledgers (occurred_at);

CREATE INDEX IF NOT EXISTS wallet_ledgers_wallet_currency_occurred_at_idx
  ON core.wallet_ledgers (wallet_id, currency_type, occurred_at);

ALTER TABLE core.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.wallet_ledgers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE core.wallets, core.wallet_ledgers FROM PUBLIC, anon, authenticated, service_role;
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
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_effective_paid_crystals(uuid)
  TO service_role;
CREATE TABLE public.farm_v2_paid_operations (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id), request_id text NOT NULL,
 action text NOT NULL, qualification bigint NOT NULL, state text NOT NULL CHECK(state IN ('OPEN','SETTLED')),
 created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz
);
CREATE INDEX farm_v2_paid_operations_open ON public.farm_v2_paid_operations(user_id) WHERE state='OPEN';
ALTER TABLE public.farm_v2_paid_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_paid_operations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.farm_v2_paid_operations TO service_role;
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
-- Isolated Auth project: omit the asset-mutating wallet adapter entirely.
REVOKE ALL ON FUNCTION public.farm_v2_begin_paid_operation(uuid,uuid,text,text),public.farm_v2_end_paid_operation(uuid,uuid),public.farm_v2_paid_ledger_guard(),public.farm_v2_core_identity_immutable() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_begin_paid_operation(uuid,uuid,text,text),public.farm_v2_end_paid_operation(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.farm_v2_wallet_owner_immutable()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'CORE_WALLET_OWNER_IMMUTABLE'; END IF; RETURN NEW; END;
$fn$;
CREATE TRIGGER farm_v2_wallet_owner_immutable BEFORE UPDATE OF user_id ON core.wallets FOR EACH ROW EXECUTE FUNCTION public.farm_v2_wallet_owner_immutable();
REVOKE ALL ON FUNCTION public.farm_v2_wallet_owner_immutable() FROM PUBLIC,anon,authenticated;
REVOKE SELECT ON TABLE public.farm_v2_paid_operations FROM service_role;
DO $acl$
DECLARE proc oid; role_name text;
BEGIN
 FOR proc IN SELECT unnest(ARRAY['public.farm_v2_effective_paid_crystals(uuid)'::regprocedure::oid,
  'public.farm_v2_begin_paid_operation(uuid,uuid,text,text)'::regprocedure::oid,
  'public.farm_v2_end_paid_operation(uuid,uuid)'::regprocedure::oid])
 LOOP
  IF NOT (SELECT p.prosecdef AND 'search_path=""'=ANY(p.proconfig) FROM pg_proc p WHERE p.oid=proc)
  OR NOT has_function_privilege('service_role',proc,'EXECUTE')
  OR has_function_privilege('anon',proc,'EXECUTE')
  OR has_function_privilege('authenticated',proc,'EXECUTE')
  THEN RAISE EXCEPTION 'Unexpected tested authority ACL'; END IF;
 END LOOP;
 FOR role_name IN SELECT unnest(ARRAY['anon','authenticated','service_role'])
 LOOP
  IF has_table_privilege(role_name,'core.wallets','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege(role_name,'core.wallet_ledgers','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege(role_name,'public.farm_v2_paid_operations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  THEN RAISE EXCEPTION 'Unexpected direct ledger or authority table grant'; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_proc WHERE proname='farm_v2_apply_authorized_wallet_transaction')
  OR EXISTS(SELECT FROM core.wallets) OR EXISTS(SELECT FROM core.wallet_ledgers)
  OR EXISTS(SELECT FROM public.farm_v2_paid_operations)
 THEN RAISE EXCEPTION 'Unexpected real wallet support or data'; END IF;
END
$acl$;
NOTIFY pgrst,'reload schema';
COMMIT;
