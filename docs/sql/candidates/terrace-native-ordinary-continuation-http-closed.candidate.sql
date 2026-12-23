-- Install after reviewed random, identity foundation and ordinary continuation.
-- Closed: no grants; actual identity and opt-in always use the native writer.
BEGIN;
CREATE FUNCTION farm_v2_terrace.read_ordinary_continuation_choices_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
DECLARE w record; choices jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required');END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.continuation_gate_v1 WHERE singleton AND enabled) THEN RETURN jsonb_build_object('status','closed');END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(statement_timestamp());
 IF w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed');END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('teamId',s.team_id,'seatedAt',s.seated_at,'enabled',coalesce(c.enabled,false)) ORDER BY s.team_id),'[]'::jsonb) INTO choices
 FROM farm_v2_terrace.team_seats_v1 s
 JOIN farm_v2_terrace.team_weeks_v1 t ON (t.week,t.team_id)=(s.week,s.team_id)
 JOIN farm_v2_terrace.ordinary_team_identity_v1 i ON i.team_id=s.team_id AND i.name_key=t.week_name_key
 LEFT JOIN farm_v2_terrace.continuation_choices_v1 c ON (c.week,c.team_id,c.actor_id,c.seated_at)=(s.week,s.team_id,s.occupant_id,s.seated_at)
 WHERE s.week=w.week AND s.occupant_id=p_actor AND s.seated_at IS NOT NULL;
 RETURN jsonb_build_object('status','ok','week',w.week,'choices',choices);
END $read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_ordinary_continuation_choices_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
