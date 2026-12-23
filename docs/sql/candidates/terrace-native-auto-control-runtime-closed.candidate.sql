-- Closed native owner-status adapter. No table grants, purchase or scheduling
-- changes. Deploy separately only with the existing 0019 authority validated.
BEGIN;
DO $preflight$
DECLARE f regprocedure:=to_regprocedure('farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)');
BEGIN
 IF f IS NULL OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
    AND p.prosecdef AND p.provolatile='v' AND p.prorettype='jsonb'::regtype
    AND p.proconfig @> ARRAY['search_path=pg_catalog']
    AND md5(replace(p.prosrc,E'\r\n',E'\n'))='486683246244bc05f7fd6b4a90d3f8e1')
 OR to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime'
    AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('farm_v2_runtime',current_user,'MEMBER')
 OR NOT has_schema_privilege('farm_v2_runtime','farm_v2_terrace','USAGE')
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND NOT enabled)
 OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
 OR has_function_privilege('service_role',f,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_AUTO_STATUS_AUTHORITY_MISMATCH'; END IF;
END $preflight$;

CREATE FUNCTION farm_v2_terrace.read_native_auto_hunt_status_v1(p_actor uuid,p_team uuid,p_week date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $status$
DECLARE seat_time timestamptz; owns boolean; opened boolean; opted boolean; rev int; current_week boolean;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_team IS NULL
    OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
    OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 SELECT seated_at INTO seat_time FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor);
 IF NOT FOUND OR seat_time IS NULL THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 SELECT EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor),
        EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled),
        EXISTS(SELECT FROM farm_v2_terrace.week_clock_v1(statement_timestamp()) c WHERE c.week=p_week AND NOT c.weekly_closed)
 INTO owns,opened,current_week;
 SELECT enabled,revision INTO opted,rev FROM farm_v2_terrace.auto_hunt_team_opt_in_v1
 WHERE (week,team_id,actor_id,seated_at)=(p_week,p_team,p_actor,seat_time);
 RETURN jsonb_build_object('status','ok','seatedAt',to_char(seat_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'revision',coalesce(rev,0),'owned',owns,'enabled',coalesce(opted,false),'canEnable',owns AND opened AND current_week AND seat_time<=statement_timestamp(),
 'purchaseAvailable',NOT owns AND opened);
END $status$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_auto_hunt_status_v1(uuid,uuid,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_auto_hunt_status_v1(uuid,uuid,date) TO farm_v2_runtime;
-- Existing authority enforces actor/request/action/OPEN permit, exact seat tenure,
-- CAS revision, and entitlement only for enable. Do not grant direct table access.
GRANT EXECUTE ON FUNCTION farm_v2_terrace.set_native_auto_hunt_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;
COMMIT;
