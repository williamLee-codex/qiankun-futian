-- Read only: project the current official per-pot events, not the old species bitset
-- or the isolated prototype. Never installs a second plant/donation writer.
BEGIN;
DO $authority$
BEGIN
 IF to_regclass('farm_v2_rank.merit_events') IS NULL
 OR to_regclass('farm_v2_rank.merit_control') IS NULL
 OR to_regclass('public.farm_v2_merit_donations') IS NULL
 OR to_regclass('public.farm_v2_merit_mountains') IS NULL
 OR to_regclass('public.farm_v2_player_state') IS NULL
 THEN RAISE EXCEPTION 'FARM_MOUNTAIN_NATIVE_LEDGER_REQUIRED'; END IF;
END $authority$;
CREATE FUNCTION public.farm_v2_mountain_canonical_snapshot(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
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
  SELECT FROM farm_v2_rank.merit_control WHERE game_enabled AND starts_at<=statement_timestamp()),
  'snapshot',jsonb_build_object(
  'authority','verified-complete-mountain-snapshot-v1','warehouseState',jsonb_build_object('workshop',jsonb_build_object('pots',pots)),
  'plantInstances',plants,'donations',donations));
END $read$;
REVOKE ALL ON FUNCTION public.farm_v2_mountain_canonical_snapshot(uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_mountain_canonical_snapshot(uuid) TO farm_v2_runtime;
COMMIT;
