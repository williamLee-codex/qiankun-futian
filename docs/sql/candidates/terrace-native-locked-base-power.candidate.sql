-- Owner-only native base computation. Mirrors terrace664Spec.ts, petRuntime.ts,
-- and farm-v2-terrace-local-power.ts. Neither function grants or spends anything.
BEGIN;
CREATE FUNCTION farm_v2_terrace.compute_native_base_power_v1(
 access_state jsonb, pet_state jsonb, qualification bigint, friends integer, wave double precision
) RETURNS integer LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $math$
DECLARE lands jsonb; unlocked jsonb; pets jsonb; v jsonb; lv numeric; ts numeric;
 seen smallint[]:='{}'; owned text[]:='{}'; pet text; extra numeric:=0;
BEGIN
 IF qualification IS NULL OR qualification NOT BETWEEN 0 AND 2147483647
 OR friends IS NULL OR friends NOT BETWEEN 0 AND 80 OR wave IS NULL OR wave NOT BETWEEN 0 AND 1
 OR jsonb_typeof(access_state) IS DISTINCT FROM 'object' OR jsonb_typeof(pet_state) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 lands:=access_state->'historicallyUnlocked'; unlocked:=access_state->'firstUnlockedAt'; pets:=pet_state->'owned';
 IF jsonb_typeof(lands) IS DISTINCT FROM 'array' OR jsonb_typeof(unlocked) IS DISTINCT FROM 'object'
 OR jsonb_typeof(pets) IS DISTINCT FROM 'array' OR jsonb_array_length(lands) NOT BETWEEN 1 AND 6
 OR jsonb_array_length(pets)>4 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(lands) LOOP
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  lv:=(v#>>'{}')::numeric;
  IF lv NOT BETWEEN 1 AND 6 OR trunc(lv)<>lv OR lv::smallint=ANY(seen)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  seen:=array_append(seen,lv::smallint);
  v:=unlocked->(lv::smallint::text);
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  ts:=(v#>>'{}')::numeric;
  IF trunc(ts)<>ts OR ts>9007199254740991 OR ts<(CASE WHEN lv=1 THEN 0 ELSE 1 END)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  extra:=extra+(ARRAY[1,2,3,5,8,12])[lv::smallint];
 END LOOP;
 IF NOT (1=ANY(seen)) OR (SELECT count(*) FROM jsonb_object_keys(unlocked))<>cardinality(seen)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(pets) LOOP
  pet:=v#>>'{}';
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR pet NOT IN ('尋星犬','辟邪狻猊','噬時諦聽','乾坤麒麟') OR pet=ANY(owned)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  owned:=array_append(owned,pet);
 END LOOP;
 extra:=least(106,extra+ CASE WHEN '尋星犬'=ANY(owned) THEN 1 ELSE 0 END
  +CASE WHEN '辟邪狻猊'=ANY(owned) THEN 3 ELSE 0 END
  +CASE WHEN qualification>=450 THEN 6 ELSE 0 END+CASE WHEN qualification>=799 THEN 10 ELSE 0 END
  +CASE WHEN qualification>=999 THEN 15 ELSE 0 END+friends*0.5);
 RETURN 30+floor(extra::double precision*(0.8::double precision+(1.2::double precision-0.8::double precision)*wave)+0.5)::integer;
END $math$;

CREATE FUNCTION farm_v2_terrace.resolve_locked_native_base_power_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_day date,p_layer smallint,p_slot smallint,
 p_at timestamptz,p_auto boolean,p_manual_permit uuid
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $resolve$
DECLARE c record; tenure timestamptz; q bigint; count_ integer; paid_result jsonb; a jsonb; pets jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NULL OR p_slot<0
 OR p_auto IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_auto=(p_manual_permit IS NOT NULL)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_SCOPE_UNVERIFIED'; END IF;
 -- Parent has resolved and locked this native tap exactly once. Shared rechecks
 -- keep this helper private and bound to the same server timestamp and seat.
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week IS DISTINCT FROM p_week OR c.day IS DISTINCT FROM p_day OR c.weekly_closed
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_SCOPE_UNVERIFIED'; END IF;
 SELECT seated_at INTO tenure FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no,slot)=(p_week,p_team,p_layer,p_slot) AND barrier>0)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_SCOPE_UNVERIFIED'; END IF;
 IF p_auto THEN
  paid_result:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(p_actor,p_team,p_week,p_day,tenure);
  IF paid_result->>'status' IS DISTINCT FROM 'ok'
  THEN RAISE EXCEPTION 'TERRACE_SCHEDULED_POWER_UNAVAILABLE'; END IF;
  q:=(paid_result->>'qualification')::bigint;
 ELSE
  q:=farm_v2_terrace.lock_primary_core_paid_permit_v1(p_actor,p_key,p_manual_permit);
 END IF;
 SELECT access_state,pet_state INTO a,pets FROM public.farm_v2_player_state
 WHERE user_id=p_actor::text AND first_farm_entered_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 count_:=farm_v2_terrace.lock_native_strike_friend_count_v1(p_actor,p_team,p_week,p_at);
 RETURN farm_v2_terrace.compute_native_base_power_v1(a,pets,q,count_,random());
END $resolve$;
REVOKE ALL ON FUNCTION farm_v2_terrace.compute_native_base_power_v1(jsonb,jsonb,bigint,integer,double precision),
 farm_v2_terrace.resolve_locked_native_base_power_v1(uuid,text,uuid,date,date,smallint,smallint,timestamptz,boolean,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
