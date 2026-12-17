-- Synthetic battle/effect provider; do not install on any other database.
DO $guard$ BEGIN
 IF current_database()<>'farm_gonggong_atomic_fixture' OR session_user<>'postgres'
 OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
 OR current_setting('server_version_num')::int/10000<>16
 THEN RAISE EXCEPTION 'GONGGONG_FIXTURE_LOCAL_PG16_REQUIRED'; END IF;
END $guard$;
CREATE SCHEMA gonggong_fixture;
CREATE TABLE gonggong_fixture.simulated_draws (
 actor uuid NOT NULL, request_key text NOT NULL, PRIMARY KEY(actor,request_key)
);
CREATE FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
BEGIN
 IF current_database()<>'farm_gonggong_atomic_fixture' OR session_user<>'postgres'
 OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
 THEN RAISE EXCEPTION 'GONGGONG_FIXTURE_LOCAL_PG16_REQUIRED'; END IF;
 INSERT INTO gonggong_fixture.simulated_draws VALUES(p_actor,p_key);
 IF p_key<>'false-treasure-attestation' THEN
  PERFORM terrace_chest.seal_native_tap_v1(p_actor,p_key,NULL,NULL,NULL);
 END IF;
 -- Fixed fixtures, NEVER actual RNG, power, talisman/trade or chest rewards.
 RETURN jsonb_build_object('baseStrike',136,'marks',2,
   'primaryOnly',p_key<>'unsupported-t02','treasureSettled',p_key<>'treasure-not-settled');
END $proof$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
