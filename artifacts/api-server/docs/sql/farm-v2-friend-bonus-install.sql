BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
BEGIN
 IF to_regprocedure('public.farm_v2_read_friend_access(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_BONUS_CORE_AUTHORITY_REQUIRED'; END IF;
END $preflight$;
-- Reads the already-authoritative active and mutual Core relationships.
-- No schema/data changes on the Core side, and no friend IDs leave Postgres.
CREATE FUNCTION farm_v2_rewards.read_verified_friend_count(p_actor text) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $count$
DECLARE friends jsonb;
BEGIN
 IF p_actor IS NULL OR p_actor !~ '^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$'
 THEN RETURN NULL; END IF;
 friends:=public.farm_v2_read_friend_access(p_actor::uuid,NULL)->'friends';
 IF jsonb_typeof(friends) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 RETURN jsonb_array_length(friends);
END $count$;
REVOKE ALL ON FUNCTION farm_v2_rewards.read_verified_friend_count(text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.read_verified_friend_count(text) TO farm_v2_runtime;
COMMIT;
