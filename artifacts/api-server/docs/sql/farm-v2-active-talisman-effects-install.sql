-- Scoped Farm V2 effects state. Apply after both existing talisman Preview migrations.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.farm_v2_double_harvest_arm (
 user_id text NOT NULL,
 land_id integer NOT NULL,
 planted_at timestamptz NOT NULL,
 original_quantity integer NOT NULL CHECK(original_quantity > 0),
 armed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,land_id),
 FOREIGN KEY(user_id,land_id) REFERENCES public.farm_v2_land(user_id,land_id)
);
ALTER TABLE public.farm_v2_double_harvest_arm ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_double_harvest_arm FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.arm_double_harvest(p_user text,p_request text,p_land integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plot public.farm_v2_land;
BEGIN
 SELECT * INTO plot FROM public.farm_v2_land WHERE user_id=p_user AND land_id=p_land FOR UPDATE;
 IF NOT FOUND OR NOT plot.access_active OR plot.lifecycle NOT IN ('GROWING','MATURE') OR plot.planted_at IS NULL OR plot.planted_quantity < 1
 THEN RAISE EXCEPTION 'LAND_NOT_HARVESTABLE'; END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_double_harvest_arm x WHERE x.user_id=p_user AND x.land_id=p_land AND x.planted_at=plot.planted_at)
 THEN RAISE EXCEPTION 'FARM_TALISMAN_LAND_ALREADY_ARMED'; END IF;
 PERFORM farm_v2_rewards.consume_talisman(p_user,p_request,'double_harvest',p_land);
 INSERT INTO public.farm_v2_double_harvest_arm(user_id,land_id,planted_at,original_quantity)
 VALUES(p_user,p_land,plot.planted_at,plot.planted_quantity)
 ON CONFLICT(user_id,land_id) DO UPDATE SET planted_at=excluded.planted_at,original_quantity=excluded.original_quantity,armed_at=clock_timestamp();
END $$;

CREATE FUNCTION farm_v2_rewards.finish_double_harvest(p_actor text,p_request text,p_owner text,p_land integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE action_key text; bonus integer;
BEGIN
 SELECT action INTO action_key FROM public.farm_v2_mutation WHERE user_id=p_actor AND request_id=p_request AND transaction_state='PENDING' AND response IS NULL;
 IF NOT FOUND OR NOT (
   (p_actor=p_owner AND (action_key='HARVEST:'||p_land OR action_key='TALISMAN:instant_harvest:'||p_land
     OR action_key='FARMER_SETTLE' OR action_key LIKE 'QUICK:%'))
   OR (p_actor<>p_owner AND action_key='FRIEND:ASSIST:'||p_owner||':'||p_land)
 ) THEN RAISE EXCEPTION 'FARM_HARVEST_MUTATION_REQUIRED'; END IF;
 DELETE FROM public.farm_v2_double_harvest_arm x USING public.farm_v2_land plot
 WHERE x.user_id=p_owner AND x.land_id=p_land AND plot.user_id=x.user_id AND plot.land_id=x.land_id
 AND plot.planted_at=x.planted_at AND plot.access_active AND plot.lifecycle IN ('GROWING','MATURE')
 RETURNING x.original_quantity INTO bonus;
 RETURN COALESCE(bonus,0);
END $$;

CREATE FUNCTION farm_v2_rewards.read_active_talismans(p_user text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN NULL
 ELSE jsonb_build_object(
 'protectionExpiresAt',(SELECT expires_at FROM public.farm_v2_talisman_protection WHERE user_id=p_user AND expires_at>statement_timestamp()),
 'doubleLandIds',COALESCE((SELECT jsonb_agg(x.land_id ORDER BY x.land_id) FROM public.farm_v2_double_harvest_arm x
 JOIN public.farm_v2_land p ON p.user_id=x.user_id AND p.land_id=x.land_id AND p.planted_at=x.planted_at
 WHERE x.user_id=p_user AND p.access_active AND p.lifecycle IN ('GROWING','MATURE')),'[]'::jsonb))
 END
$$;
REVOKE ALL ON FUNCTION farm_v2_rewards.arm_double_harvest(text,text,integer),farm_v2_rewards.finish_double_harvest(text,text,text,integer),farm_v2_rewards.read_active_talismans(text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.arm_double_harvest(text,text,integer),farm_v2_rewards.finish_double_harvest(text,text,text,integer),farm_v2_rewards.read_active_talismans(text) TO farm_v2_runtime;
COMMIT;
