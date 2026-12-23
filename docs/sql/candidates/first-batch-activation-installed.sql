BEGIN;
SET LOCAL lock_timeout='5s';
DO $batch_pre$ BEGIN
IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND NOT enabled)
OR to_regprocedure('farm_v2_terrace.read_native_gonggong_panel_v1(uuid)') IS NULL
OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_gonggong_panel_v1(uuid)','EXECUTE')
OR has_function_privilege('authenticated','farm_v2_terrace.read_native_gonggong_panel_v1(uuid)','EXECUTE')
OR encode(sha256(convert_to(pg_get_functiondef('farm_v2_terrace_chest_delivery.read_mine(uuid)'::regprocedure)||chr(10)||pg_get_functiondef('farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)'::regprocedure),'UTF8')),'hex')<>'00396969a1a86016fa9ddd3771784b41b903a82fcd4bc6657a9ffa9bf46dc1b2'
THEN RAISE EXCEPTION 'FIRST_BATCH_ENABLE_PRESTATE_DRIFT'; END IF;
END $batch_pre$;
-- Only after separately authorized #05 production rollout, deployed candidate and ACL pin review.
-- Not executed; does not change ordinary/native event/chest controls.

DO $gonggong_enable$
DECLARE
 flag_check name;
 target regclass:='farm_v2_terrace.gonggong_control_v1'::regclass;
 wrapper regprocedure:='farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)'::regprocedure;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR (SELECT count(*) FROM farm_v2_terrace.gonggong_control_v1)<>1
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=wrapper AND p.prosecdef AND p.provolatile='v'
  AND pg_get_userbyid(p.proowner)='postgres' AND 'search_path=pg_catalog'=ANY(p.proconfig))
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND NOT (rolsuper OR rolbypassrls OR rolcreaterole))
 OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role','farm_v2_runtime']) role
  CROSS JOIN unnest(ARRAY[
    'farm_v2_terrace.lock_gonggong_core_permit_v1(uuid,text,uuid)',
    'farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz)',
    'farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)',
    'farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)'
  ]) sig WHERE has_function_privilege(role,sig,'EXECUTE'))
 THEN RAISE EXCEPTION 'GONGGONG_CLOSED_PRESTATE_REQUIRED'; END IF;
 SELECT conname INTO STRICT flag_check FROM pg_constraint WHERE conrelid=target AND contype='c'
 AND convalidated AND regexp_replace(pg_get_constraintdef(oid),'[[:space:]()]','','g')='CHECKNOTenabled';
 EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',target,flag_check);
END $gonggong_enable$;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date) TO farm_v2_runtime;
UPDATE farm_v2_terrace.gonggong_control_v1 SET enabled=true WHERE singleton AND NOT enabled;
DO $check$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)','EXECUTE')
 OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) role
  WHERE has_function_privilege(role,'farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)','EXECUTE'))
 OR EXISTS(SELECT FROM pg_proc p
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid='farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'GONGGONG_ROLLOUT_ACL_MISMATCH'; END IF;
END $check$;

UPDATE farm_v2_terrace.talisman_native_control_v1 SET enabled=true WHERE singleton AND NOT enabled;
UPDATE farm_v2_terrace_chest_delivery.native_gate_v1 SET enabled=true WHERE singleton AND NOT enabled;
DO $batch_post$ BEGIN
IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND enabled)
THEN RAISE EXCEPTION 'FIRST_BATCH_ENABLE_POSTSTATE_DRIFT'; END IF;
END $batch_post$;
COMMIT;