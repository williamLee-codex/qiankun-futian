-- Values mirror farmMeritRealms.data.json; furnishing unlocks mirror MERIT_FURNISHING_LEVELS.
BEGIN;

CREATE TABLE public.farm_v2_merit_realm_awards (
  user_id uuid NOT NULL, realm smallint NOT NULL CHECK(realm BETWEEN 1 AND 15),
  donation_id uuid NOT NULL, furnishing_id text CHECK(furnishing_id IN ('GD01','GD02','GD03','GD04','GD05','GD06')),
  coins integer NOT NULL CHECK(coins>0), free_crystals integer NOT NULL CHECK(free_crystals>0),
  spirit_sand integer NOT NULL CHECK(spirit_sand>0), jade_marrow integer NOT NULL CHECK(jade_marrow>0),
  coin_transaction_id uuid NOT NULL REFERENCES farm_v2_bank.ledger(id),
  crystal_transaction_id uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(user_id,realm), UNIQUE(user_id,furnishing_id),
  FOREIGN KEY(user_id,donation_id) REFERENCES public.farm_v2_merit_donations(user_id,request_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.farm_v2_merit_realm_awards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_merit_realm_awards FROM PUBLIC, anon, authenticated, farm_v2_runtime;

CREATE FUNCTION public.farm_v2_merit_award_realms(
  p_user uuid, p_request uuid, p_before integer, p_after integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r record; v_owner uuid; v_state jsonb; v_materials jsonb; v_item text;
  v_existing bigint; v_amount integer; v_balance integer;
  v_coin_id uuid; v_crystal jsonb; v_crystal_id uuid; v_key text;
  v_result jsonb := '[]'::jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (1,100,10,1,1,1,NULL::text),
    (2,500,20,1,2,2,NULL::text),
    (3,1000,30,2,4,4,NULL::text),
    (4,3000,50,2,7,7,NULL::text),
    (5,10000,80,3,10,10,NULL::text),
    (6,30000,120,3,15,15,NULL::text),
    (7,50000,160,3,21,21,NULL::text),
    (8,100000,200,4,28,28,'GD01'::text),
    (9,200000,250,4,36,36,NULL::text),
    (10,300000,350,5,45,45,'GD02'::text),
    (11,500000,500,6,60,60,NULL::text),
    (12,1000000,800,8,80,80,'GD03'::text),
    (13,2000000,1200,10,120,120,'GD04'::text),
    (14,5000000,2000,15,180,180,'GD05'::text),
    (15,10000000,5000,20,240,240,'GD06'::text)
  ) AS catalog(lvl,threshold,coins,free_crystals,sand,jade,furnishing)
    WHERE threshold>p_before AND threshold<=p_after ORDER BY lvl
  LOOP
    IF EXISTS(SELECT 1 FROM public.farm_v2_merit_realm_awards WHERE user_id=p_user AND realm=r.lvl) THEN
      CONTINUE;
    END IF;
    IF v_owner IS NULL THEN
      v_owner := public.farm_v2_resolve_verified_wallet_owner(p_user::text);
      IF v_owner IS NULL THEN RAISE EXCEPTION 'MERIT_REWARD_UNVERIFIED_IDENTITY'; END IF;
      SELECT warehouse_state INTO STRICT v_state FROM public.farm_v2_player_state WHERE user_id=p_user::text FOR UPDATE;
      IF jsonb_typeof(v_state) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'MERIT_REWARD_INVALID_INVENTORY'; END IF;
      IF NOT (v_state ? 'workshop') THEN v_state:=jsonb_set(v_state,'{workshop}','{}'::jsonb); END IF;
      IF jsonb_typeof(v_state->'workshop') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'MERIT_REWARD_INVALID_INVENTORY'; END IF;
      v_materials:=coalesce(v_state#>'{workshop,materials}','{}'::jsonb);
      IF jsonb_typeof(v_materials) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'MERIT_REWARD_INVALID_INVENTORY'; END IF;
    END IF;
    FOR v_item,v_amount IN SELECT * FROM (VALUES ('蘊靈砂',r.sand),('九霄玉髓',r.jade)) AS materials(item,amount)
    LOOP
      IF v_materials ? v_item AND (jsonb_typeof(v_materials->v_item) IS DISTINCT FROM 'number'
          OR (v_materials->>v_item) !~ '^[0-9]{1,10}$') THEN RAISE EXCEPTION 'MERIT_REWARD_INVALID_INVENTORY'; END IF;
      v_existing:=coalesce((v_materials->>v_item)::bigint,0);
      IF v_existing>2147483647-v_amount THEN RAISE EXCEPTION 'MERIT_REWARD_INVENTORY_OVERFLOW'; END IF;
      v_materials:=jsonb_set(v_materials,ARRAY[v_item],to_jsonb(v_existing+v_amount));
    END LOOP;
    SELECT balance INTO STRICT v_balance FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
    IF v_balance>2147483647-r.coins THEN RAISE EXCEPTION 'MERIT_REWARD_COIN_OVERFLOW'; END IF;
    v_key:='merit-realm:'||p_user::text||':'||r.lvl::text;
    INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference)
      VALUES(p_user,'op:'||v_key,r.coins,'credit','farm_merit_realm_reward',v_key) RETURNING id INTO v_coin_id;
    UPDATE farm_v2_bank.wallets SET balance=v_balance+r.coins,updated_at=clock_timestamp() WHERE user_id=p_user;
    v_crystal:=public.core_wallet_apply_transaction(v_owner,r.free_crystals,'crystal','credit',
      v_key||':crystal','farm_merit_realm_reward',r.lvl::text,'farm_v2_merit',NULL);
    IF v_crystal->>'result_status' IS DISTINCT FROM 'created'
      OR v_crystal#>>'{transaction,free_crystal_amount}' IS DISTINCT FROM r.free_crystals::text
      OR v_crystal#>>'{transaction,paid_crystal_amount}' IS DISTINCT FROM '0'
      OR nullif(v_crystal#>>'{transaction,id}','') IS NULL THEN
      RAISE EXCEPTION 'MERIT_REWARD_FREE_CRYSTAL_FAILED';
    END IF;
    v_crystal_id:=(v_crystal#>>'{transaction,id}')::uuid;
    INSERT INTO public.farm_v2_merit_realm_awards
      (user_id,realm,donation_id,furnishing_id,coins,free_crystals,spirit_sand,jade_marrow,coin_transaction_id,crystal_transaction_id)
      VALUES(p_user,r.lvl,p_request,r.furnishing,r.coins,r.free_crystals,r.sand,r.jade,v_coin_id,v_crystal_id);
    v_result:=v_result || jsonb_build_array(jsonb_build_object('level',r.lvl,'coins',r.coins,'crystals',r.free_crystals,
      'sand',r.sand,'jade',r.jade,'medal',r.lvl,'furnishing',r.furnishing));
  END LOOP;
  IF v_owner IS NOT NULL THEN
    UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(v_state,'{workshop,materials}',v_materials),updated_at=now()
      WHERE user_id=p_user::text;
    IF NOT FOUND THEN RAISE EXCEPTION 'MERIT_REWARD_INVENTORY_FAILED'; END IF;
  END IF;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.farm_v2_merit_award_realms(uuid,uuid,integer,integer) FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION public.farm_v2_merit_owned_realms(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object(
    'medals',coalesce(jsonb_agg(realm ORDER BY realm),'[]'::jsonb),
    'furnishings',coalesce(jsonb_agg(furnishing_id ORDER BY realm) FILTER (WHERE furnishing_id IS NOT NULL),'[]'::jsonb))
  FROM public.farm_v2_merit_realm_awards WHERE user_id=p_user;
$$;
REVOKE ALL ON FUNCTION public.farm_v2_merit_owned_realms(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_merit_owned_realms(uuid) TO farm_v2_runtime;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_donate(
  p_user uuid, p_request uuid, p_coins integer, p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_prior public.farm_v2_merit_donations;
  v_debit jsonb;
  v_carry smallint := 0;
  v_month date;
  v_total integer;
  v_receipt jsonb; v_rewards jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_coins IS NULL OR p_coins < 1 OR p_coins > 2147483647
  THEN RAISE EXCEPTION 'MERIT_AMOUNT_INVALID'; END IF;

  -- Read Committed keeps the replay lookup below inside the actor lock's view.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'MERIT_TRANSACTION_ISOLATION';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_merit:' || p_user::text));

  SELECT * INTO v_prior FROM public.farm_v2_merit_donations
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN
    IF v_prior.coins <> p_coins THEN RAISE EXCEPTION 'MERIT_REQUEST_CONFLICT'; END IF;
    -- A stored donation is only honoured while its bank debit exists.
    IF NOT EXISTS (SELECT 1 FROM farm_v2_bank.ledger
                    WHERE user_id = p_user AND request_key = 'op:merit:' || p_request::text
                      AND direction = 'debit' AND amount = v_prior.coins
                      AND reason = 'farm_merit_donation' AND reference = 'merit:' || p_request::text) THEN
      RAISE EXCEPTION 'MERIT_LEDGER_INCONSISTENT';
    END IF;
    RETURN v_prior.receipt;
  END IF;

  BEGIN
    v_debit := farm_v2_bank.post_coin(p_user, 'merit:' || p_request::text, p_coins,
      'debit', 'farm_merit_donation', 'merit:' || p_request::text);
  EXCEPTION WHEN raise_exception THEN
    -- Roll the bank subtransaction back and speak the route's vocabulary.
    IF SQLERRM = 'FARM_COIN_INSUFFICIENT' THEN RAISE EXCEPTION 'MERIT_WALLET_INSUFFICIENT'; END IF;
    RAISE;
  END;

  IF v_debit->'duplicate' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'MERIT_LEDGER_INCONSISTENT';
  END IF;
  -- A debit the balance projection cannot see is a drift, not a donation.
  IF (public.farm_v2_merit_wallet(p_user)) <> (v_debit->>'coins')::integer THEN
    RAISE EXCEPTION 'MERIT_WALLET_UNAVAILABLE';
  END IF;

  SELECT carry INTO v_carry FROM public.farm_v2_merit_donations
   WHERE user_id = p_user ORDER BY occurred_at DESC, request_id DESC LIMIT 1;
  v_carry := coalesce(v_carry, 0);
  v_month := (to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM') || '-01')::date;

  SELECT coalesce(sum(merit), 0)::integer + p_coins INTO v_total
   FROM public.farm_v2_merit_donations WHERE user_id = p_user;

  v_rewards := public.farm_v2_merit_award_realms(p_user,p_request,v_total-p_coins,v_total);
  v_receipt := jsonb_build_object('status','committed','coins',p_coins,'merit',p_coins,
    'month',to_char(v_month,'YYYY-MM-DD'),'carry',v_carry,'requestId',p_request,
    'occurredAt',to_jsonb(p_at),'coinBalance',public.farm_v2_merit_wallet(p_user),'rewards',v_rewards,'newRealms',coalesce((SELECT jsonb_agg(item->'level' ORDER BY n) FROM jsonb_array_elements(v_rewards) WITH ORDINALITY AS awarded(item,n)),'[]'::jsonb),
    'walletTransactionId',v_debit->>'id','meritTotal',v_total);

  INSERT INTO public.farm_v2_merit_donations
    (user_id, request_id, coins, merit, month, carry, occurred_at, receipt)
  VALUES (p_user, p_request, p_coins, p_coins, v_month, v_carry, p_at, v_receipt);
  RETURN v_receipt;
END; $$;
REVOKE ALL ON FUNCTION public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz) TO farm_v2_runtime;
COMMIT;
