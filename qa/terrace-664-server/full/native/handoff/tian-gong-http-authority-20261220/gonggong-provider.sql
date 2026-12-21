-- 共工神石正式 provider：隔離 twin，body 與 docs/sql/candidates/0004 相同，只有守衛不同。
--
-- 數值全部取自已核定來源，沒有新常數、沒有 QA 的固定 136：
--   * 屏障初始值 = 142860，即 TERRACE_TOTAL_BARRIER（十二層 barrier 總和，spec 測試已鎖定）。
--   * 每次結算傷害 = 當日剩餘合格敲擊數 × 天工之力。
--   * 天工之力 = round(30 + extra × (0.8 + 0.4 × wave))，extra 由領地、靈寵、好友、農夫
--     四項已核定加成組成（與 power_from_authoritative 同一公式、同一來源表）。
-- 天道事件、印記與破障都不參與共工。
BEGIN;
-- Stand-ins for the two Platform inputs the isolated database does not carry.
CREATE TABLE IF NOT EXISTS public.platform_friendships(
  user_a_id uuid, user_b_id uuid, status text, blocked_by_user_id uuid);
CREATE OR REPLACE FUNCTION public.farm_v2_effective_paid_crystals(p_actor uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((SELECT effective_paid_crystals FROM public.farm_v2_player_state WHERE user_id=p_actor::text),0);
$$;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'GONGGONG_PROVIDER_SYNTHETIC_ONLY'; END IF;
 IF to_regprocedure('farm_v2_terrace.gonggong_commit_at(uuid,uuid,uuid,date,timestamp with time zone)') IS NULL
 OR to_regclass('public.farm_v2_land') IS NULL
 OR to_regclass('public.farm_v2_player_state') IS NULL
 THEN RAISE EXCEPTION 'GONGGONG_PROVIDER_PREREQUISITE_MISSING'; END IF;
 IF to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)') IS NOT NULL
 THEN RAISE EXCEPTION 'GONGGONG_PROVIDER_ALREADY_INSTALLED'; END IF;
END $guard$;

-- Same signature the commit transaction already calls, so nothing else changes.
CREATE FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(
  p_actor uuid, p_key text, p_team uuid, p_week date, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c record; v_pet jsonb; v_land int; v_land_n int; v_pet_bonus int; v_friends int; v_farmer int;
  v_total bigint; v_extra numeric; v_power int; v_remaining int;
BEGIN
  IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF NOT c.opens OR c.week_key<>p_week THEN RETURN jsonb_build_object('status','closed'); END IF;
  IF NOT EXISTS (SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week
    AND actor_id=p_actor AND active AND joined_at<=p_at)
  THEN RETURN jsonb_build_object('status','identity_unverified'); END IF;
  -- Only qualified taps left today; 自動開荒 never adds to this count.
  SELECT greatest(0,3-count(*)) INTO v_remaining FROM farm_v2_terrace.hit_log h
   WHERE h.team_id=p_team AND h.week_key=p_week AND h.actor_id=p_actor AND h.day_key=c.day_key;
  IF v_remaining=0 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;

  SELECT pet_state INTO v_pet FROM public.farm_v2_player_state
   WHERE user_id=p_actor::text AND first_farm_entered_at IS NOT NULL;
  IF NOT FOUND OR jsonb_typeof(v_pet->'owned') IS DISTINCT FROM 'array'
  THEN RETURN jsonb_build_object('status','identity_unverified'); END IF;
  v_total:=coalesce(public.farm_v2_effective_paid_crystals(p_actor),0);
  SELECT count(*)::int,coalesce(sum(CASE WHEN l.access_active AND v_total>=p.need THEN p.bonus ELSE 0 END),0)::int
   INTO v_land_n,v_land FROM public.farm_v2_land l
   JOIN (VALUES(1,1,0),(2,2,0),(3,3,0),(4,5,100),(5,8,300),(6,12,600)) p(id,bonus,need) ON p.id=l.land_id
   WHERE l.user_id=p_actor::text;
  IF v_land_n<>6 THEN RETURN jsonb_build_object('status','identity_unverified'); END IF;
  v_pet_bonus:=(CASE WHEN (v_pet->'owned') ? '尋星犬' THEN 1 ELSE 0 END)
    +(CASE WHEN (v_pet->'owned') ? '辟邪狻猊' THEN 3 ELSE 0 END)
    +(CASE WHEN v_total>=450 THEN 6 ELSE 0 END)+(CASE WHEN v_total>=799 THEN 10 ELSE 0 END);
  SELECT count(*)::int INTO v_friends FROM (
    SELECT 1 FROM public.platform_friendships
    WHERE (user_a_id=p_actor OR user_b_id=p_actor) AND status='active' AND blocked_by_user_id IS NULL LIMIT 80
  ) peers;
  v_farmer:=CASE WHEN v_total>=999 THEN 15 ELSE 0 END;
  v_extra:=least(106,v_land+v_pet_bonus+v_friends*0.5+v_farmer);
  -- Approved roll: base 30 fixed, extra scaled 80%-120%, rounded once.
  v_power:=30+round(v_extra*(0.8+0.4*random()))::int;
  RETURN jsonb_build_object('baseStrike',v_power*v_remaining,'marks',0,
    'primaryOnly',true,'treasureSettled',true,
    'power',v_power,'qualified_taps',v_remaining,'extra',v_extra);
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone) FROM PUBLIC;
COMMIT;
