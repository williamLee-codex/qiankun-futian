-- Existing Farm-native write adapter's exact signature. This migration does
-- not enable player writes. The privileged gate is checked inside the same
-- transaction as native locks and receipts, in addition to the HTTP flags.
BEGIN;
CREATE TABLE farm_v2_terrace.grid_write_control_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.grid_write_control_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.grid_write_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.grid_write_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.apply_grid_action_v1(
 p_actor uuid,p_team uuid,p_week date,p_layer integer,p_key text,p_operation text,p_parameters jsonb,p_geometry text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $action$
DECLARE slot_ smallint; cap integer; id_ text;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_team IS NULL OR p_week IS NULL
 OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_operation IS NULL
 OR jsonb_typeof(p_parameters) IS DISTINCT FROM 'object' OR octet_length(p_parameters::text)>8192
 OR p_geometry IS DISTINCT FROM '7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a'
 THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
 PERFORM FROM farm_v2_terrace.grid_write_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
 IF p_operation IN ('tap','gonggong') AND
    to_regprocedure('farm_v2_terrace.record_native_seat_marks_v1(uuid,text,timestamp with time zone)') IS NULL
 THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
 cap:=(ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[p_layer];
 IF p_parameters?'slot' AND p_parameters->'slot'<>'null'::jsonb THEN
  IF jsonb_typeof(p_parameters->'slot') IS DISTINCT FROM 'number'
  OR p_parameters->>'slot' !~ '^(0|[1-9][0-9]{0,2})$'
  THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
  slot_:=(p_parameters->>'slot')::smallint;
  IF cap IS NULL OR slot_>=cap THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
 END IF;
 IF p_operation='tap' THEN
  IF p_layer=13 OR NOT(p_parameters ?& ARRAY['auto','slot']) OR p_parameters-ARRAY['auto','slot']<>'{}'::jsonb
  OR jsonb_typeof(p_parameters->'auto') IS DISTINCT FROM 'boolean'
  THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
  IF (p_parameters->>'auto')::boolean<>(slot_ IS NULL) THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
  RETURN farm_v2_terrace.commit_private_primary_tap_v1(p_actor,p_key,p_team,p_week,p_layer::smallint,slot_,(p_parameters->>'auto')::boolean);
 ELSIF p_operation='gonggong' THEN
  IF p_layer<>13 OR p_parameters<>'{}'::jsonb THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
  RETURN farm_v2_terrace.commit_private_gonggong_v1(p_actor,p_key,p_team,p_week);
 ELSIF p_operation IN('talisman','damage') THEN
  id_:=p_parameters->>'id';
  IF jsonb_typeof(p_parameters->'id') IS DISTINCT FROM 'string' OR id_ !~ '^T(0[1-9]|1[0-2])$'
  THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
  IF p_operation='damage' THEN
   IF p_layer=13 OR id_ NOT IN('T04','T06') OR NOT (p_parameters?'slot')
   OR p_parameters-ARRAY['id','slot']<>'{}'::jsonb OR (id_='T04')<>(slot_ IS NOT NULL)
   THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
   RETURN farm_v2_terrace.commit_private_damage_spell_v1(p_actor,p_key,p_team,p_week,p_layer::smallint,id_,slot_);
  END IF;
  IF p_parameters-'id'<>'{}'::jsonb OR id_ IN ('T04','T06') THEN RETURN '{"status":"unconfirmed"}'::jsonb; END IF;
  IF id_ IN('T07','T08','T09','T10') THEN
   RETURN farm_v2_terrace.activate_native_fruit_talisman_v1(p_actor,p_key,p_team,p_week,p_layer::smallint,id_);
  END IF;
  RETURN farm_v2_terrace.activate_native_mark_effect_v1(p_actor,p_key,p_team,p_week,p_layer::smallint,id_);
 END IF;
 RETURN '{"status":"unconfirmed"}'::jsonb;
END $action$;
REVOKE ALL ON FUNCTION farm_v2_terrace.apply_grid_action_v1(uuid,uuid,date,integer,text,text,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.apply_grid_action_v1(uuid,uuid,date,integer,text,text,jsonb,text)
 TO farm_v2_runtime;
COMMIT;
