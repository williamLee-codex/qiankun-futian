-- Closed by default. Operator release is separate and does not open shared merit.
BEGIN;
DO $check$
BEGIN
 IF EXISTS (SELECT FROM (VALUES
  ('public.farm_v2_merit_workshop(uuid,text,text,jsonb,boolean)','6bfb8864671d5853d43129ebef8ecbff57d84bf6633fc0125022ca355f5e15d9'),
  ('public.farm_v2_mountain_canonical_snapshot(uuid)','4c7157b1c7b0b32c430e44a0d9ea96abad3eeab602d79bb41a5baa13eadf41df')
 ) AS expected(sig,sha)
 WHERE encode(sha256(convert_to(pg_get_functiondef(to_regprocedure(sig)),'UTF8')),'hex') IS DISTINCT FROM sha)
 THEN RAISE EXCEPTION 'MOUNTAIN_PLANT_CONTROL_SOURCE_DRIFT'; END IF;
END $check$;
CREATE TABLE farm_v2_rank.mountain_plant_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 starts_at timestamptz,
 CHECK(NOT enabled OR starts_at IS NOT NULL)
);
INSERT INTO farm_v2_rank.mountain_plant_control DEFAULT VALUES;
REVOKE ALL ON farm_v2_rank.mountain_plant_control FROM PUBLIC, anon, authenticated, service_role, farm_v2_runtime;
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
   output jsonb; pv jsonb; event_no bigint; new_levels jsonb; income_after numeric; shown integer; funds integer;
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
 VALUES(member,income_after,coalesce(before_total.permanent_aura,0)+aura_gain,carry_left,CASE WHEN minted>0 THEN p_at ELSE before_total.reached_at END)
 ON CONFLICT(member_id) DO UPDATE SET merit=excluded.merit,permanent_aura=excluded.permanent_aura,carry=excluded.carry,reached_at=excluded.reached_at;
 IF amount>0 THEN
   INSERT INTO farm_v2_rank.merit_months AS m(member_id,month,donated) VALUES(member,month_key,paid_this_month+amount)
    ON CONFLICT(member_id,month) DO UPDATE SET donated=excluded.donated;
 END IF;

 SELECT coalesce(jsonb_agg(r.level ORDER BY r.level),'[]'::jsonb) INTO new_levels
  FROM farm_v2_rank.merit_realms r WHERE r.threshold>old_points AND r.threshold<=income_after;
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
 INSERT INTO farm_v2_rank.merit_pending_realms(member_id,level,event_id,delivery_key,earned_at)
 SELECT member,r.level,event_no,'farm-v2:merit-realm:'||member::text||':'||r.level,p_at
  FROM farm_v2_rank.merit_realms r WHERE r.threshold>old_points AND r.threshold<=income_after
 ON CONFLICT(member_id,level) DO NOTHING;
 IF gate.rank_enabled AND (kind<>'plantMountain' OR (gate.game_enabled AND gate.starts_at<=p_at)) THEN PERFORM farm_v2_rank.project_merit(event_no); END IF;
 RETURN output;
END $function$;
CREATE OR REPLACE FUNCTION public.farm_v2_mountain_canonical_snapshot(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE pots jsonb; plants jsonb; donations jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_user IS NULL THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM public.farm_v2_merit_mountains WHERE user_id=p_user)
 OR EXISTS(SELECT FROM farm_v2_rank.merit_events WHERE member_id=p_user AND command->>'kind' IS DISTINCT FROM 'plantMountain')
 THEN RETURN NULL; END IF;
 IF to_regclass('public.farm_v2_mountain_plant_instances') IS NOT NULL THEN
  -- Both histories could debit the same store. Never invent combined totals.
  RETURN NULL;
 END IF;
 SELECT warehouse_state#>'{workshop,pots}' INTO pots FROM public.farm_v2_player_state WHERE user_id=p_user::text;
 IF NOT FOUND OR jsonb_typeof(pots) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.merit_events e WHERE member_id=p_user
  AND (e.species IS NULL OR e.species NOT BETWEEN 1 AND 6 OR e.pot_id IS NULL OR
       NOT isfinite(e.occurred_at) OR e.coins<>0 OR
       e.points IS DISTINCT FROM (ARRAY[500,600,750,1000,1500,3000])[e.species] OR
       e.aura IS DISTINCT FROM (ARRAY[12,12,12,24,24,36])[e.species]))
 THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id','mountain_'||e.id::text,
    'consumedPotId',e.pot_id,'species',e.species,'grade',chr(31070),
    'plantedAt',floor(extract(epoch FROM e.occurred_at)*1000)::bigint)
    ORDER BY e.occurred_at,e.id),'[]'::jsonb)
 INTO plants FROM farm_v2_rank.merit_events e WHERE e.member_id=p_user;
 SELECT coalesce(jsonb_agg(jsonb_build_object('requestId',request_id,'coins',coins,'merit',merit,
    'occurredAt',floor(extract(epoch FROM occurred_at)*1000)::bigint)
    ORDER BY occurred_at,request_id),'[]'::jsonb)
 INTO donations FROM public.farm_v2_merit_donations WHERE user_id=p_user;
 RETURN jsonb_build_object('ownerId',p_user,'plantOpen',EXISTS(
  SELECT FROM farm_v2_rank.mountain_plant_control WHERE enabled AND starts_at<=statement_timestamp()),
  'snapshot',jsonb_build_object(
  'authority','verified-complete-mountain-snapshot-v1','warehouseState',jsonb_build_object('workshop',jsonb_build_object('pots',pots)),
  'plantInstances',plants,'donations',donations));
END $function$;
COMMIT;
