-- Permanent, per-pot mountain planting. Legacy summary rows are not backfilled
-- because they cannot prove which pot was consumed. No growth/harvest rule here.
BEGIN;
DO $prerequisites$
BEGIN
 IF to_regclass('public.farm_v2_merit_mountains') IS NULL
  OR to_regclass('public.farm_v2_merit_donations') IS NULL
  OR to_regclass('public.farm_v2_player_state') IS NULL
  OR NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='farm_v2_runtime' AND NOT (rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'MOUNTAIN_INSTANCE_PREREQUISITES'; END IF;
END $prerequisites$;

CREATE TABLE public.farm_v2_mountain_plant_instances (
 user_id uuid NOT NULL,
 request_id uuid NOT NULL,
 pot_id text NOT NULL CHECK (pot_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 species smallint NOT NULL CHECK (species BETWEEN 1 AND 6),
 planted_at timestamptz NOT NULL CHECK (isfinite(planted_at)),
 PRIMARY KEY(user_id,request_id),
 UNIQUE(user_id,pot_id)
);
ALTER TABLE public.farm_v2_mountain_plant_instances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_mountain_plant_instances FROM PUBLIC,farm_v2_runtime;

CREATE FUNCTION public.farm_v2_mountain_instance_snapshot(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
DECLARE storage jsonb; entries jsonb; donations jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_user IS NULL THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM public.farm_v2_merit_mountains WHERE user_id=p_user) THEN RETURN NULL; END IF;
 SELECT warehouse_state INTO storage FROM public.farm_v2_player_state WHERE user_id=p_user::text;
 IF NOT FOUND OR jsonb_typeof(storage #> '{workshop,pots}') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id','mountain_'||request_id::text,'consumedPotId',pot_id,'species',species,
  'grade','神','plantedAt',floor(extract(epoch FROM planted_at)*1000)::bigint) ORDER BY planted_at,request_id),'[]') INTO entries
 FROM public.farm_v2_mountain_plant_instances WHERE user_id=p_user;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('requestId',request_id,'coins',coins,'merit',merit,
  'occurredAt',floor(extract(epoch FROM occurred_at)*1000)::bigint) ORDER BY occurred_at,request_id),'[]') INTO donations
 FROM public.farm_v2_merit_donations WHERE user_id=p_user;
 RETURN jsonb_build_object('ownerId',p_user,'snapshot',
  jsonb_build_object('authority','verified-complete-mountain-snapshot-v1','warehouseState',
    jsonb_build_object('workshop',jsonb_build_object('pots',storage #> '{workshop,pots}')),
    'plantInstances',entries,'donations',donations));
END $read$;

CREATE FUNCTION public.farm_v2_mountain_plant_instance(p_user uuid,p_request uuid,p_species integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $plant$
DECLARE storage jsonb; pots jsonb; pot_id_to_consume text; p public.farm_v2_mountain_plant_instances%ROWTYPE;
 merit constant integer[]:=ARRAY[500,600,750,1000,1500,3000];
 aura constant integer[]:=ARRAY[12,12,12,24,24,36];
BEGIN
 IF session_user<>'farm_v2_runtime' THEN RAISE EXCEPTION 'MOUNTAIN_RUNTIME_REQUIRED'; END IF;
 IF p_user IS NULL OR p_request IS NULL OR p_species IS NULL OR p_species NOT BETWEEN 1 AND 6
 THEN RAISE EXCEPTION 'MOUNTAIN_INPUT'; END IF;
 IF current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'MOUNTAIN_TRANSACTION_ISOLATION'; END IF;
 SELECT warehouse_state INTO storage FROM public.farm_v2_player_state WHERE user_id=p_user::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MOUNTAIN_AUTHORITY_UNAVAILABLE'; END IF;
 SELECT * INTO p FROM public.farm_v2_mountain_plant_instances WHERE user_id=p_user AND request_id=p_request;
 IF FOUND THEN
   IF p.species<>p_species THEN RAISE EXCEPTION 'MOUNTAIN_REQUEST_CONFLICT'; END IF;
 ELSE
   IF EXISTS(SELECT FROM public.farm_v2_merit_mountains WHERE user_id=p_user)
   THEN RAISE EXCEPTION 'MOUNTAIN_HISTORY_INCOMPLETE'; END IF;
   pots:=storage #> '{workshop,pots}';
   IF jsonb_typeof(pots) IS DISTINCT FROM 'array' OR EXISTS(SELECT FROM jsonb_array_elements(pots) AS e WHERE
        jsonb_typeof(e) IS DISTINCT FROM 'object' OR coalesce(e->>'id','') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR jsonb_typeof(e->'acquiredAt') IS DISTINCT FROM 'number' OR coalesce(e->>'acquiredAt','') !~ '^[1-9][0-9]{0,15}$'
        OR jsonb_typeof(e->'displayed') IS DISTINCT FROM 'boolean'
        OR jsonb_typeof(e->'species') IS DISTINCT FROM 'number' OR coalesce(e->>'species','') !~ '^[1-6]$'
        OR coalesce(e->>'grade','') NOT IN ('黃','玄','地','天','仙','神'))
      OR (SELECT count(DISTINCT e->>'id') FROM jsonb_array_elements(pots) AS e)<>jsonb_array_length(pots)
      OR EXISTS(SELECT FROM jsonb_array_elements(pots) AS e WHERE e->'displayed'='true'::jsonb GROUP BY e->>'species' HAVING count(*)>1)
      OR EXISTS(SELECT FROM jsonb_array_elements(pots) AS e
          JOIN public.farm_v2_mountain_plant_instances h ON h.user_id=p_user AND h.pot_id=(e->>'id'))
   THEN RAISE EXCEPTION 'MOUNTAIN_AUTHORITY_UNAVAILABLE'; END IF;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(pots) AS e
        WHERE e->>'species'=p_species::text AND e->>'grade'='神' AND e->'displayed'='true'::jsonb)
   THEN RAISE EXCEPTION 'MOUNTAIN_DISPLAY_REQUIRED'; END IF;
   SELECT e->>'id' INTO pot_id_to_consume FROM jsonb_array_elements(pots) AS e
    WHERE e->>'species'=p_species::text AND e->>'grade'='神' AND e->'displayed'='false'::jsonb
    ORDER BY (e->>'acquiredAt')::numeric,e->>'id' COLLATE "C" LIMIT 1;
   IF pot_id_to_consume IS NULL THEN RAISE EXCEPTION 'MOUNTAIN_SECOND_POT_REQUIRED'; END IF;
   INSERT INTO public.farm_v2_mountain_plant_instances(user_id,request_id,pot_id,species,planted_at)
   VALUES (p_user,p_request,pot_id_to_consume,p_species,clock_timestamp()) RETURNING * INTO p;
   SELECT COALESCE(jsonb_agg(e ORDER BY n),'[]') INTO pots
    FROM jsonb_array_elements(pots) WITH ORDINALITY AS a(e,n) WHERE e->>'id'<>pot_id_to_consume;
   UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(storage,'{workshop,pots}',pots,false),updated_at=now()
    WHERE user_id=p_user::text;
   IF NOT FOUND THEN RAISE EXCEPTION 'MOUNTAIN_AUTHORITY_UNAVAILABLE'; END IF;
 END IF;
 RETURN jsonb_build_object('status','committed','requestId',p.request_id,'species',p.species,
   'plantedAt',to_jsonb(p.planted_at),'merit',merit[p.species],'permanentAura',aura[p.species]);
END $plant$;
REVOKE ALL ON FUNCTION public.farm_v2_mountain_instance_snapshot(uuid),
 public.farm_v2_mountain_plant_instance(uuid,uuid,integer) FROM PUBLIC;
DO $acl$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON public.farm_v2_mountain_plant_instances FROM %I',r);
   EXECUTE format('REVOKE ALL ON FUNCTION public.farm_v2_mountain_instance_snapshot(uuid), public.farm_v2_mountain_plant_instance(uuid,uuid,integer) FROM %I',r);
  END IF;
 END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION public.farm_v2_mountain_instance_snapshot(uuid),
 public.farm_v2_mountain_plant_instance(uuid,uuid,integer) TO farm_v2_runtime;
COMMIT;
