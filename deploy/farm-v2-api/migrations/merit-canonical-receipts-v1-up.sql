BEGIN;
-- Candidate only. Restores canonical merit from audited production receipts, no data writes.
-- Legacy donations and native planting remain separate authoritative stores.
CREATE OR REPLACE FUNCTION farm_v2_rank.canonical_merit_receipts(p_member uuid)
RETURNS TABLE(source_id text,occurred_at timestamptz,species smallint,coins integer,points bigint,aura integer,donation_month date,carry smallint)
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $function$
BEGIN
 IF p_member IS NULL OR EXISTS(SELECT 1 FROM public.farm_v2_merit_mountains m WHERE m.user_id=p_member)
   OR EXISTS(SELECT 1 FROM farm_v2_rank.merit_events e WHERE e.member_id=p_member AND
      (e.command->>'kind' IS DISTINCT FROM 'plantMountain' OR e.species IS NULL OR e.species NOT BETWEEN 1 AND 6
       OR e.pot_id IS NULL OR NOT isfinite(e.occurred_at) OR e.coins<>0
       OR e.points IS DISTINCT FROM farm_v2_rank.merit_plant_points(e.species)::bigint
       OR e.aura IS DISTINCT FROM farm_v2_rank.merit_plant_aura(e.species)))
   OR EXISTS(SELECT 1 FROM public.farm_v2_merit_donations d WHERE d.user_id=p_member AND
      (d.receipt->>'status' IS DISTINCT FROM 'committed' OR NOT isfinite(d.occurred_at)
       OR NOT EXISTS(SELECT 1 FROM farm_v2_bank.ledger l WHERE l.user_id=d.user_id
         AND l.request_key='op:merit:'||d.request_id::text AND l.direction='debit' AND l.amount=d.coins
         AND l.reason='farm_merit_donation' AND l.reference='merit:'||d.request_id::text)))
 THEN RAISE EXCEPTION 'MERIT_HISTORY_INCOMPLETE'; END IF;
 RETURN QUERY
 SELECT 'donation:'||d.request_id::text,d.occurred_at,NULL::smallint,d.coins,d.merit::bigint,0,d.month,d.carry
 FROM public.farm_v2_merit_donations d WHERE d.user_id=p_member
 UNION ALL
 SELECT 'mountain:'||e.id::text,e.occurred_at,e.species,e.coins,e.points,e.aura,NULL::date,0::smallint
 FROM farm_v2_rank.merit_events e WHERE e.member_id=p_member;
END $function$;
REVOKE ALL ON FUNCTION farm_v2_rank.canonical_merit_receipts(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION farm_v2_rank.merit_workshop_state(p_member uuid, w jsonb, p_time timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 WITH receipts AS MATERIALIZED (
   SELECT * FROM farm_v2_rank.canonical_merit_receipts(p_member)
 ), total AS (
   SELECT coalesce(sum(points),0) AS points,coalesce(sum(aura),0) AS aura,
     coalesce((SELECT carry FROM receipts WHERE species IS NULL ORDER BY occurred_at DESC,source_id DESC LIMIT 1),0) AS carry
   FROM receipts
 ), realm AS (
   SELECT r.level FROM farm_v2_rank.merit_realms r,total t WHERE r.threshold<=t.points ORDER BY r.level DESC LIMIT 1
 ), plants AS (
   SELECT species,count(*) AS planted FROM receipts WHERE species IS NOT NULL GROUP BY species
 ), history AS (
   SELECT source_id AS id,occurred_at,species,coins,points,aura,
    sum(points) OVER(ORDER BY occurred_at,source_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS total_after
   FROM receipts
 )
 SELECT jsonb_build_object(
   'merit',t.points::text,'permanentAura',t.aura::text,
   'displayAura',farm_v2_rank.display_aura_sum(w),
   'totalAura',(t.aura+farm_v2_rank.display_aura_sum(w))::text,
   'month',(to_char(p_time AT TIME ZONE 'UTC','YYYY-MM')||'-01')::date,
   'monthCoins',coalesce((SELECT sum(coins)::text FROM receipts WHERE species IS NULL
                         AND donation_month=(to_char(p_time AT TIME ZONE 'UTC','YYYY-MM')||'-01')::date),'0'),
   'carry',t.carry,'realm',coalesce((SELECT level FROM realm),0),
   'realms',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.level) FROM farm_v2_rank.merit_realms r),
   'mountains',(SELECT jsonb_agg(jsonb_build_object('species',n,
     'displayed',v.displayed=1,'available',(CASE WHEN v.displayed=1 THEN v.spares ELSE 0 END),
     'held',v.displayed+v.spares,'planted',coalesce(p.planted,0)::text,
     'perPlantMerit',farm_v2_rank.merit_plant_points(n),'perPlantAura',farm_v2_rank.merit_plant_aura(n)) ORDER BY n)
     FROM generate_series(1,6) n LEFT JOIN plants p ON p.species=n
     CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE d.displayed) displayed,count(*) FILTER(WHERE NOT d.displayed) spares
        FROM farm_v2_rank.merit_divine_pots(w,n) d) v),
   'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id::text,'occurredAt',occurred_at,'species',species,
                        'coins',coins,'merit',points,'permanentAura',aura,'total',total_after::text) ORDER BY occurred_at DESC,id DESC),'[]'::jsonb)
         FROM history)
 ) FROM total t;
$function$
;
CREATE OR REPLACE FUNCTION public.farm_v2_merit_donate(p_user uuid, p_request uuid, p_coins integer, p_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_prior public.farm_v2_merit_donations;
  v_debit jsonb;
  v_carry smallint := 0;
  v_month date;
  v_total integer;
  v_receipt jsonb; v_rewards jsonb; queued record;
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

  SELECT (coalesce(sum(points),0)+p_coins)::integer INTO v_total
    FROM farm_v2_rank.canonical_merit_receipts(p_user);

  SELECT coalesce(jsonb_agg(jsonb_build_object('level',r.level,'coins',r.coins,'crystals',r.crystals,'sand',r.sand,'jade',r.jade,'medal',r.level,'furnishing',CASE r.level WHEN 8 THEN 'GD01' WHEN 10 THEN 'GD02' WHEN 12 THEN 'GD03' WHEN 13 THEN 'GD04' WHEN 14 THEN 'GD05' WHEN 15 THEN 'GD06' END,'status','pending') ORDER BY r.level),'[]'::jsonb)
  INTO v_rewards FROM farm_v2_rank.merit_realms r
  WHERE r.threshold>v_total-p_coins AND r.threshold<=v_total
    AND NOT EXISTS(SELECT 1 FROM public.farm_v2_merit_realm_awards a WHERE a.user_id=p_user AND a.realm=r.level)
    AND NOT EXISTS(SELECT 1 FROM farm_v2_rank.merit_pending_realms a WHERE a.member_id=p_user AND a.level=r.level);
  IF jsonb_array_length(v_rewards)>0 AND public.farm_v2_resolve_verified_wallet_owner(p_user::text) IS NULL THEN
    RAISE EXCEPTION 'MERIT_REWARD_UNVERIFIED_IDENTITY';
  END IF;
  v_receipt := jsonb_build_object('status','committed','coins',p_coins,'merit',p_coins,
    'month',to_char(v_month,'YYYY-MM-DD'),'carry',v_carry,'requestId',p_request,
    'occurredAt',to_jsonb(p_at),'coinBalance',public.farm_v2_merit_wallet(p_user),'rewards',v_rewards,'newRealms',coalesce((SELECT jsonb_agg(item->'level' ORDER BY n) FROM jsonb_array_elements(v_rewards) WITH ORDINALITY AS awarded(item,n)),'[]'::jsonb),
    'walletTransactionId',v_debit->>'id','meritTotal',v_total);

  INSERT INTO public.farm_v2_merit_donations
    (user_id, request_id, coins, merit, month, carry, occurred_at, receipt)
  VALUES (p_user, p_request, p_coins, p_coins, v_month, v_carry, p_at, v_receipt);
  FOR queued IN
    INSERT INTO farm_v2_rank.merit_pending_realms(member_id,level,donation_id,delivery_key,earned_at)
    SELECT p_user,(entry->>'level')::smallint,p_request,'farm-v2:merit-realm:'||p_user::text||':'||(entry->>'level'),p_at
      FROM jsonb_array_elements(v_rewards) entry
    ON CONFLICT(member_id,level) DO NOTHING
    RETURNING delivery_key
  LOOP
    -- The existing maintenance worker retries a pending realm if immediate notification fails.
    BEGIN
      PERFORM farm_v2_rank.queue_frozen_reward_mail(queued.delivery_key);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'MERIT_REWARD_MAIL_DEFERRED (%)',SQLSTATE;
    END;
  END LOOP;
  RETURN v_receipt;
END; $function$
;
CREATE OR REPLACE FUNCTION public.farm_v2_merit_workshop(p_permit uuid, p_user text, p_key text, p_command jsonb, p_local boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE member uuid; kind text; p_at timestamptz; cabinet jsonb; gate farm_v2_rank.merit_control;
   before_total farm_v2_rank.merit_totals; previous farm_v2_rank.merit_events; old_points numeric;
   month_key date; paid_this_month numeric; amount integer:=0; target_species integer;
   position_to_consume integer; pot text; receipt uuid; minted bigint:=0; aura_gain integer:=0; move_units numeric; carry_left integer;
   output jsonb; pv jsonb; event_no bigint; new_levels jsonb; income_after numeric; shown integer; funds integer; queued record;
BEGIN
 IF p_user IS NULL OR p_user !~ '^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' OR p_key IS NULL
    OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_permit IS NULL OR p_local IS NULL
   THEN RAISE EXCEPTION 'FARM_MERIT_AUTHORITY_REQUIRED'; END IF;
 PERFORM 1 FROM public.farm_v2_authorization_attempt a WHERE a.id=p_permit AND a.user_id=p_user
   AND a.request_id=p_key AND a.action='POST:/farm/v2/workshop' AND a.state='OPEN' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_MERIT_AUTHORITY_REQUIRED'; END IF;
 member:=p_user::uuid;
 IF jsonb_typeof(p_command) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_MERIT_COMMAND'; END IF;
 kind:=p_command->>'kind';
 IF kind='meritState' THEN
   IF p_command - 'kind' <> '{}'::jsonb THEN RAISE EXCEPTION 'INVALID_MERIT_COMMAND'; END IF;
 ELSIF kind='plantMountain' THEN
   IF p_command - ARRAY['kind','species'] <> '{}'::jsonb OR jsonb_typeof(p_command->'species') IS DISTINCT FROM 'number'
      OR coalesce(p_command->>'species','') !~ '^[1-6]$'
   THEN RAISE EXCEPTION 'INVALID_MERIT_COMMAND'; END IF;
   target_species:=(p_command->>'species')::integer;
 ELSIF kind IN ('quoteMeritDonation','donateMerit') THEN
   IF p_command - (CASE WHEN kind='donateMerit' THEN ARRAY['kind','amount','month','coins','carry'] ELSE ARRAY['kind','amount'] END) <> '{}'::jsonb
      OR jsonb_typeof(p_command->'amount') IS DISTINCT FROM 'number'
      OR coalesce(p_command->>'amount','') !~ '^[1-9][0-9]{0,9}$'
      OR (p_command->>'amount')::numeric>2147483647
   THEN RAISE EXCEPTION 'INVALID_MERIT_COMMAND'; END IF;
   amount:=(p_command->>'amount')::integer;
 ELSE RAISE EXCEPTION 'INVALID_MERIT_COMMAND';
 END IF;

 IF kind IN ('plantMountain','donateMerit') THEN
  -- Use the same actor lock as the legacy public donation and realm mail guard.
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_merit:'||p_user));
  SELECT warehouse_state INTO cabinet FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 ELSE
  SELECT warehouse_state INTO cabinet FROM public.farm_v2_player_state WHERE user_id=p_user;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_MERIT_PLAYER_REQUIRED'; END IF;
 IF kind IN ('plantMountain','donateMerit') THEN
  PERFORM farm_v2_rank.require_fresh_snapshots();
  PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 END IF;
 SELECT * INTO STRICT gate FROM farm_v2_rank.merit_control;
 p_at:=clock_timestamp();
 IF kind='plantMountain' THEN
   IF NOT EXISTS (SELECT FROM farm_v2_rank.mountain_plant_control WHERE enabled AND starts_at<=p_at) THEN RAISE EXCEPTION 'FARM_MERIT_NOT_ENABLED'; END IF;
 ELSIF NOT gate.game_enabled OR gate.starts_at>p_at THEN RAISE EXCEPTION 'FARM_MERIT_NOT_ENABLED'; END IF;

 IF kind IN ('plantMountain','donateMerit') THEN
   SELECT * INTO previous FROM farm_v2_rank.merit_events WHERE member_id=member AND request_id=p_key;
   IF FOUND THEN
     IF previous.command IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'REQUEST_ID_ACTION_MISMATCH'; END IF;
     RETURN previous.response;
   END IF;
 END IF;

 IF kind='meritState' THEN RETURN farm_v2_rank.merit_workshop_state(member,cabinet,p_at); END IF;
 month_key:=farm_v2_rank.merit_month(p_at);
 SELECT * INTO before_total FROM farm_v2_rank.merit_totals WHERE member_id=member;
 old_points:=coalesce(before_total.merit,0); carry_left:=coalesce(before_total.carry,0);
 IF kind='plantMountain' THEN
   SELECT coalesce(sum(points),0) INTO old_points FROM farm_v2_rank.canonical_merit_receipts(member);
 END IF;
 IF amount>0 THEN
   SELECT donated INTO paid_this_month FROM farm_v2_rank.merit_months WHERE member_id=member AND month=month_key;
   paid_this_month:=coalesce(paid_this_month,0);
   move_units:=farm_v2_rank.merit_donation_units(paid_this_month+amount)
              -farm_v2_rank.merit_donation_units(paid_this_month)+carry_left;
   IF kind='quoteMeritDonation' THEN
     funds:=farm_v2_rank.merit_balance(member,p_local);
     RETURN jsonb_build_object('month',month_key,'coins',paid_this_month::text,'carry',carry_left,'amount',amount,
          'gain',trunc(move_units/100)::text,'currentMerit',old_points::text,'wallet',funds,
          'remaining',CASE WHEN funds>=amount THEN funds-amount END,'eligible',funds>=amount);
   END IF;
   IF jsonb_typeof(p_command->'month') IS DISTINCT FROM 'string' OR p_command->>'month' IS DISTINCT FROM month_key::text
      OR jsonb_typeof(p_command->'coins') IS DISTINCT FROM 'string' OR p_command->>'coins' IS DISTINCT FROM paid_this_month::text
      OR p_command->'carry' IS DISTINCT FROM to_jsonb(carry_left)
   THEN RAISE EXCEPTION 'FARM_MERIT_QUOTE_CHANGED'; END IF;
   minted:=trunc(move_units/100)::bigint; carry_left:=mod(move_units,100)::integer;
   IF NOT p_local THEN
     IF to_regclass('public.farm_v2_paid_operations') IS NULL THEN RAISE EXCEPTION 'FARM_MERIT_WALLET_UNAVAILABLE'; END IF;
     PERFORM 1 FROM public.farm_v2_paid_operations op
       WHERE op.id=p_permit AND op.user_id=member AND op.request_id=p_key
         AND op.action='POST:/farm/v2/workshop' AND op.state='OPEN' FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'FARM_MERIT_AUTHORITY_REQUIRED'; END IF;
   END IF;
   receipt:=farm_v2_rank.debit_merit_wallet(member,p_key,amount,p_local);
 ELSE
   SELECT count(*) INTO shown FROM farm_v2_rank.merit_divine_pots(cabinet,target_species) d WHERE d.displayed;
   IF shown<>1 THEN RAISE EXCEPTION 'FARM_MERIT_DISPLAY_REQUIRED'; END IF;
   SELECT d.pot_id,d.list_index INTO pot,position_to_consume
    FROM farm_v2_rank.merit_divine_pots(cabinet,target_species) d WHERE NOT d.displayed ORDER BY d.list_index LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'FARM_MERIT_SPARE_REQUIRED'; END IF;
   IF EXISTS(SELECT FROM farm_v2_rank.merit_events e WHERE e.member_id=member AND e.pot_id=pot)
   THEN RAISE EXCEPTION 'FARM_MERIT_STATE_INVALID'; END IF;
   cabinet:=jsonb_set(cabinet,'{workshop,pots}',(cabinet#>'{workshop,pots}')-(position_to_consume-1),false);
   UPDATE public.farm_v2_player_state SET warehouse_state=cabinet,updated_at=p_at WHERE user_id=p_user;
   minted:=farm_v2_rank.merit_plant_points(target_species); aura_gain:=farm_v2_rank.merit_plant_aura(target_species);
 END IF;

 income_after:=old_points+minted;
 INSERT INTO farm_v2_rank.merit_totals AS t(member_id,merit,permanent_aura,carry,reached_at)
 VALUES(member,coalesce(before_total.merit,0)+minted,coalesce(before_total.permanent_aura,0)+aura_gain,carry_left,CASE WHEN minted>0 THEN p_at ELSE before_total.reached_at END)
 ON CONFLICT(member_id) DO UPDATE SET merit=excluded.merit,permanent_aura=excluded.permanent_aura,carry=excluded.carry,reached_at=excluded.reached_at;
 IF amount>0 THEN
   INSERT INTO farm_v2_rank.merit_months AS m(member_id,month,donated) VALUES(member,month_key,paid_this_month+amount)
    ON CONFLICT(member_id,month) DO UPDATE SET donated=excluded.donated;
 END IF;

 SELECT coalesce(jsonb_agg(r.level ORDER BY r.level),'[]'::jsonb) INTO new_levels
  FROM farm_v2_rank.merit_realms r WHERE r.threshold>old_points AND r.threshold<=income_after
    AND NOT EXISTS(SELECT 1 FROM public.farm_v2_merit_realm_awards a WHERE a.user_id=member AND a.realm=r.level)
    AND NOT EXISTS(SELECT 1 FROM farm_v2_rank.merit_pending_realms a WHERE a.member_id=member AND a.level=r.level);
 output:=jsonb_build_object('status','committed','kind',kind,'species',target_species,'coins',amount,
     'meritGain',minted,'auraGain',aura_gain,'merit',income_after::text,
     'permanentAura',(coalesce(before_total.permanent_aura,0)+aura_gain)::text,
     'newRealms',new_levels,'carry',carry_left,
     'month',CASE WHEN amount>0 THEN month_key END,
     'monthCoins',CASE WHEN amount>0 THEN (paid_this_month+amount)::text END);
 INSERT INTO farm_v2_rank.merit_events(member_id,request_id,command,occurred_at,species,pot_id,wallet_receipt,donation_month,
    coins,points,aura,total_after,response)
 VALUES(member,p_key,p_command,p_at,target_species,pot,receipt,CASE WHEN amount>0 THEN month_key END,
    amount,minted,aura_gain,income_after,output) RETURNING id INTO event_no;
 FOR queued IN
  INSERT INTO farm_v2_rank.merit_pending_realms(member_id,level,event_id,delivery_key,earned_at)
  SELECT member,r.level,event_no,'farm-v2:merit-realm:'||member::text||':'||r.level,p_at
   FROM farm_v2_rank.merit_realms r WHERE r.threshold>old_points AND r.threshold<=income_after
     AND NOT EXISTS(SELECT 1 FROM public.farm_v2_merit_realm_awards a WHERE a.user_id=member AND a.realm=r.level)
  ON CONFLICT(member_id,level) DO NOTHING RETURNING delivery_key
 LOOP
  -- Match the existing donation mail transaction: the durable pending row is
  -- kept for recovery when notification fails; no direct asset credit here.
  BEGIN
   PERFORM farm_v2_rank.queue_frozen_reward_mail(queued.delivery_key);
  EXCEPTION WHEN OTHERS THEN
   RAISE WARNING 'MERIT_REWARD_MAIL_DEFERRED (%)',SQLSTATE;
  END;
 END LOOP;
 IF gate.rank_enabled AND (kind<>'plantMountain' OR (gate.game_enabled AND gate.starts_at<=p_at)) THEN PERFORM farm_v2_rank.project_merit(event_no); END IF;
 RETURN output;
END $function$
;

CREATE OR REPLACE FUNCTION public.farm_v2_merit_canonical_state(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
DECLARE cabinet jsonb;
BEGIN
 IF session_user <> 'farm_v2_runtime' THEN RETURN NULL; END IF;
 SELECT warehouse_state INTO cabinet FROM public.farm_v2_player_state WHERE user_id=p_user::text;
 IF NOT FOUND OR jsonb_typeof(cabinet#>'{workshop,pots}') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 RETURN farm_v2_rank.merit_workshop_state(p_user,cabinet,statement_timestamp())
     || public.farm_v2_merit_owned_realms(p_user);
END $function$;
REVOKE ALL ON FUNCTION public.farm_v2_merit_canonical_state(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.farm_v2_merit_canonical_state(uuid) TO farm_v2_runtime;
CREATE OR REPLACE FUNCTION public.farm_v2_merit_canonical_quote(p_user uuid,p_amount integer)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
DECLARE snapshot jsonb; funds integer;
BEGIN
 IF session_user <> 'farm_v2_runtime' OR p_amount<1 THEN RETURN NULL; END IF;
 snapshot:=public.farm_v2_merit_canonical_state(p_user);
 IF snapshot IS NULL THEN RETURN NULL; END IF;
 funds:=public.farm_v2_merit_wallet(p_user);
 IF funds IS NULL OR funds<0 THEN RETURN NULL; END IF;
 -- Preserve deployed 1:1 donation rule and existing calendar-month contract.
 RETURN jsonb_build_object('amount',p_amount,'wallet',funds,'remaining',CASE WHEN funds>=p_amount THEN funds-p_amount END,
   'gain',p_amount::text,'eligible',funds>=p_amount,'month',snapshot->>'month','coins',snapshot->>'monthCoins',
   'currentMerit',snapshot->>'merit','carry',snapshot->'carry');
END $function$;
REVOKE ALL ON FUNCTION public.farm_v2_merit_canonical_quote(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.farm_v2_merit_canonical_quote(uuid,integer) TO farm_v2_runtime;

COMMIT;

