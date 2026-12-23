-- Exact already-verified candidate bodies only; remove rollback-only exception
-- and preserve existing runtime-only authority, adding exact Core paid OPEN match.
-- This script does not enable event or change player data.
BEGIN;
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND NOT enabled) OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled) THEN RAISE EXCEPTION 'TERRACE_EVENT_FORMAL_CLOSED_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='f569b0cfa0d26bee5fb27aee91ba4e93') THEN RAISE EXCEPTION 'TERRACE_EVENT_FORMAL_BASE_MISMATCH:commit_native_event_interaction_v1'; END IF;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='1e23637de4b4ba41683db229b2559d4e') THEN RAISE EXCEPTION 'TERRACE_EVENT_FORMAL_BASE_MISMATCH:interact_with_authorization_v1'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_native_event_interaction_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_ambient text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $event$
DECLARE
 c record; atime timestamptz; joined timestamptz; current_layer int; team_used int; all_used int;
 e farm_v2_terrace.native_mark_effects_v1%ROWTYPE; old jsonb; params jsonb;
 treasure jsonb; wheel boolean; tier text; result jsonb;
 outcome_code text; outcome_tier integer; reward record; outcome_result jsonb; completed jsonb;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_ambient IS NULL OR p_ambient !~ '^ambient-0[1-6]$'
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 params:=jsonb_build_object('ambient',p_ambient);
 old:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'event',params);
 IF old IS NOT NULL THEN RETURN old; END IF;
 -- No random draw or paid effect at Buzhou until its separate settlement is approved.
 IF p_layer=13 THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT coalesce(min(layer_no),13) INTO current_layer FROM farm_v2_terrace.live_tiles_v1
 WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
 IF current_layer<>p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 SELECT count(*) FILTER(WHERE team_id=p_team), count(*) INTO team_used,all_used
 FROM farm_v2_terrace.native_event_interactions_v1 WHERE actor_id=p_actor AND day=c.day;
 IF team_used>=3 OR all_used>=9 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 IF to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 treasure:=public.farm_v2_terrace_treasure_effects_at(p_actor,atime);
 IF jsonb_typeof(treasure->'dao_wheel') IS DISTINCT FROM 'boolean'
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 wheel:=(treasure->>'dao_wheel')::boolean;
 SELECT * INTO e FROM farm_v2_terrace.native_mark_effects_v1
  WHERE (actor_id,week,team_id,joined_at)=(p_actor,p_week,p_team,joined)
   AND talisman IN ('T11','T12') AND remaining>0 AND activated_at<=atime
  ORDER BY activated_at,request_key LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  tier:=farm_v2_terrace.native_talisman_event_ticket_v1(floor(random()*4200)::int,e.talisman,wheel);
  UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=0 WHERE (actor_id,request_key)=(p_actor,e.request_key);
 ELSE tier:=farm_v2_terrace.native_daily_event_ticket_v1(floor(random()*100)::int,wheel); END IF;

 result:=jsonb_build_object('status',CASE WHEN tier='none' THEN 'none' ELSE 'ok' END,
  'tier',tier,'ambient_id',p_ambient,'remaining',least(2-team_used,8-all_used),'day_key',c.day,'week_key',p_week);
 INSERT INTO farm_v2_terrace.native_event_interactions_v1
 VALUES(p_actor,p_key,p_week,p_team,c.day,p_ambient,tier,e.request_key,wheel,atime);
 IF tier='none' THEN
  RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'event',params,result);
 END IF;

 outcome_tier:=array_position(ARRAY['initial','resonance','manifest','descent'],tier);
 outcome_code:=farm_v2_terrace.native_event_outcome_code_v2(tier,floor(random()*6)::int);
 IF outcome_code IN ('initial-04','resonance-01','manifest-01','descent-01') THEN
  outcome_result:=farm_v2_terrace.apply_obstacle_event_v1(p_actor,p_key,p_team,p_week,p_layer,outcome_code,outcome_tier,atime);
  RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'event',params,result||outcome_result);
 END IF;

 SELECT title INTO reward FROM farm_v2_terrace.native_event_fruit_outcome_v1(outcome_code);
 IF NOT FOUND THEN
  SELECT title INTO STRICT reward FROM farm_v2_terrace.native_event_mark_outcome_v1(outcome_code);
  outcome_result:=jsonb_build_object('payout','marks');
 ELSE
  outcome_result:=jsonb_build_object('payout','fruit');
 END IF;
 completed:=farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'event',params,
  result||jsonb_build_object('event',jsonb_build_object('event_id',gen_random_uuid(),'sprite_code',outcome_code,
  'at',floor(extract(epoch FROM atime)*1000)::bigint,'label',reward.title,'tier',outcome_tier)));
 -- Receipt and native interaction are inserted in this transaction as payout
 -- proof. Any credit failure raises and rolls back both, plus the talisman use.
 IF outcome_result->>'payout'='fruit' THEN
  PERFORM farm_v2_terrace.credit_native_event_fruit_v1(p_actor,p_key,p_team,p_week,p_layer);
 ELSE
  PERFORM farm_v2_terrace.credit_native_event_marks_v1(p_actor,p_key,p_team,p_week,p_layer);
 END IF;
 RETURN completed;
END $event$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.interact_with_authorization_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,p_ambient text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $interaction$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_week IS NULL
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_ambient IS NULL OR p_ambient !~ '^ambient-0[1-6]$'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/grid/event','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 -- Same genuine Core paid-operation permit as the existing manual boundary.
 PERFORM FROM public.farm_v2_paid_operations p WHERE (p.id,p.user_id,p.request_id,p.action,p.state)=
  (p_attempt,p_actor,p_request,'POST:/farm/v2/terrace/grid/event','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 RETURN farm_v2_terrace.commit_native_event_interaction_v1(p_actor,p_request,p_team,p_week,p_layer,p_ambient);
END $interaction$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON FUNCTION farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='0f57ccdcd46444de48257be32b4a084e') THEN RAISE EXCEPTION 'TERRACE_EVENT_FORMAL_FORWARD_MISMATCH:commit_native_event_interaction_v1'; END IF;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='dfc3f4a2f70e87561f31f400bff0f27c') THEN RAISE EXCEPTION 'TERRACE_EVENT_FORMAL_FORWARD_MISMATCH:interact_with_authorization_v1'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND NOT enabled) OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled) OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)','EXECUTE') OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)','EXECUTE') OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) role WHERE has_function_privilege(role,'farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)','EXECUTE')) THEN RAISE EXCEPTION 'TERRACE_EVENT_FORMAL_ACL_CHANGED'; END IF;
END $verify$;
COMMIT;
