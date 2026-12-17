-- Explicit isolated adapter for the maintained GET/POST dispatch. Never run
-- this QA namespace setup on a hosted database or normal migration path.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_chest_http_stage',true) IS DISTINCT FROM 'verified-local'
 OR NOT terrace_spirit_qa.isolated()
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR to_regprocedure('terrace_tap_qa.open_into_farm(uuid,uuid,text,integer)') IS NULL
 OR to_regclass('terrace_chest.native_open_events') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND NOT (rolsuper OR rolbypassrls OR rolcreaterole))
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.fruit_shop_balance_at(uuid,timestamptz)')
    AND prosrc LIKE '%native_open_events%' AND prosrc LIKE '%open_receipts%' AND prosrc NOT LIKE '%qa_inventory_grants%')
 THEN RAISE EXCEPTION 'TERRACE_CHEST_HTTP_STAGE_PREREQUISITE'; END IF;
END $guard$;
CREATE SCHEMA farm_v2_terrace_chest_delivery;
REVOKE ALL ON SCHEMA farm_v2_terrace_chest_delivery FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TABLE farm_v2_terrace_chest_delivery.stage_gate(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace_chest_delivery.stage_gate(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace_chest_delivery.stage_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_chest_delivery.stage_gate FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE FUNCTION farm_v2_terrace_chest_delivery.actor_at(p_actor uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN terrace_spirit_qa.isolated()
    AND current_setting('terrace_chest.qa',true)='disposable'
    AND current_setting('farm_v2.terrace_chest_http_stage',true)='verified-local'
    AND EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.stage_gate WHERE singleton AND enabled)
    THEN public.farm_v2_resolve_verified_wallet_owner(p_actor::text) END
$$;
CREATE FUNCTION farm_v2_terrace_chest_delivery.read_mine(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid:=farm_v2_terrace_chest_delivery.actor_at(p_actor);
BEGIN
 IF owner_id IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 RETURN jsonb_build_object('status','ok','sealed',terrace_chest.bag_summary(owner_id));
END $$;
CREATE FUNCTION farm_v2_terrace_chest_delivery.open_mine(p_actor uuid,p_request uuid,p_tier text,p_count integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid:=farm_v2_terrace_chest_delivery.actor_at(p_actor);
BEGIN
 IF owner_id IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_count IS NULL OR p_count NOT IN(1,2147483647) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 RETURN terrace_tap_qa.open_into_farm(owner_id,p_request,p_tier,p_count);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace_chest_delivery FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT USAGE ON SCHEMA farm_v2_terrace_chest_delivery TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace_chest_delivery.read_mine(uuid),
 farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer) TO farm_v2_runtime;
COMMIT;
