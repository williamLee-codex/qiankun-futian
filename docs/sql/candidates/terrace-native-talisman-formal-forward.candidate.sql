-- Forward-only #04 release candidate. No gameplay gate is activated.
-- Exact 4443a652 rule bodies, guarded against unknown source or role drift.
-- Serialize replacement against already-live manual taps without changing
-- their enabled control. The same transaction installs an independently closed
-- talisman boundary. A mismatch aborts the entire transaction.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE
 a regprocedure:=to_regprocedure('farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text)');
 b regprocedure:=to_regprocedure('farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamptz)');
 c regprocedure:=to_regprocedure('farm_v2_terrace.activate_native_fruit_talisman_v1(uuid,text,uuid,date,smallint,text)');
 d regprocedure:=to_regprocedure('farm_v2_terrace.commit_private_damage_spell_v1(uuid,text,uuid,date,smallint,text,smallint)');
 owner_oid oid;
 old_gate_open boolean;
 auto_gate_open boolean;
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF a IS NULL OR b IS NULL OR c IS NULL OR d IS NULL
 OR to_regprocedure('farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)') IS NULL
 OR to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.native_event_control_v1') IS NULL
 OR to_regclass('farm_v2_terrace.talisman_native_control_v1') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)') IS NOT NULL
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN (a,b,c,d) AND (proowner<>owner_oid OR prosecdef))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR EXISTS(SELECT FROM unnest(ARRAY[a,b,c,d]) f WHERE
    has_function_privilege('farm_v2_runtime',f,'EXECUTE')
 OR has_function_privilege('anon',f,'EXECUTE')
 OR has_function_privilege('authenticated',f,'EXECUTE')
 OR has_function_privilege('service_role',f,'EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_FORWARD_BASE_REQUIRED'; END IF;
 -- Current production takes FOR SHARE here before every native manual write.
 -- Wait for those transactions rather than setting enabled=false.
 PERFORM FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_TALISMAN_FORMAL_MANUAL_BASE_REQUIRED'; END IF;
 -- Old direct adapter and auto writers must remain blocked during the swap.
 IF to_regclass('farm_v2_terrace.grid_write_control_v1') IS NOT NULL THEN
   EXECUTE 'SELECT enabled FROM farm_v2_terrace.grid_write_control_v1 WHERE singleton FOR UPDATE' INTO old_gate_open;
   IF old_gate_open IS DISTINCT FROM false THEN RAISE EXCEPTION 'TERRACE_TALISMAN_OLD_WRITE_PATH_OPEN'; END IF;
 END IF;
 IF to_regclass('farm_v2_terrace.auto_hunt_run_control_v1') IS NOT NULL THEN
   EXECUTE 'SELECT enabled FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton FOR UPDATE' INTO auto_gate_open;
   IF auto_gate_open IS DISTINCT FROM false THEN RAISE EXCEPTION 'TERRACE_TALISMAN_AUTO_PATH_OPEN'; END IF;
 END IF;
 IF (SELECT encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') FROM pg_proc WHERE oid=a)
      NOT IN ('d4297a1509503349f5ad17e46aa6705d765164c6367c8ecad43f23ae81a74f1e','48574f7035967d552d7a15f796d03688706d1e367750a15d60564c3e4205469c')
 OR (SELECT encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') FROM pg_proc WHERE oid=b)
      NOT IN ('2c3a829195056bce60fd79b291b201e5f7bf29e86b4fe2fc5fa3449edf4f3c12','4463e1ebc74f499b672f802fc3a43c8a5039c47b30bd556a6698d10132f02f3e')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_RULE_BODY_DRIFT'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.activate_native_mark_effect_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_id text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $activate$
DECLARE clock_row record; atime timestamptz; joined timestamptz; previous jsonb;
 params jsonb; limit_ integer; actual_layer integer; item text;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_id IS NULL OR p_id NOT IN ('T01','T02','T03','T05','T11','T12') OR (p_layer=13 AND p_id='T05')
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 params:=jsonb_build_object('id',p_id);
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO clock_row FROM farm_v2_terrace.live_clock_v1(atime);
 IF clock_row.weekly_closed OR clock_row.week IS DISTINCT FROM p_week
 THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT coalesce(min(layer_no),13) INTO actual_layer FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
 IF actual_layer<>p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_layer=13 AND NOT EXISTS(SELECT FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(p_week,p_team) AND is_open)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- Final approved T01/T03 coexist; resolver gives T03 priority without
 -- consuming T01 charges. Still reject same-ID and T11/T12 overlap.
 IF EXISTS(SELECT FROM farm_v2_terrace.native_mark_effects_v1 e
  WHERE (e.actor_id,e.week,e.team_id,e.joined_at)=(p_actor,p_week,p_team,joined) AND e.remaining>0
  AND (e.talisman=p_id
     OR (e.talisman IN ('T11','T12') AND p_id IN ('T11','T12'))))
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 limit_:=CASE WHEN p_id IN('T03','T12') THEN 1 WHEN p_id IN('T05','T11') THEN 3 ELSE 5 END;
 IF (SELECT count(*) FROM farm_v2_terrace.native_mark_effects_v1
   WHERE (actor_id,week,talisman)=(p_actor,p_week,p_id))>=limit_
 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 item:='farm_tian_gong_'||lower(p_id);
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,atime)
 WHERE user_id=p_actor::text AND item_id=item AND quantity>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES (p_actor::text,item,-1,'farm_v2_terrace_mark_talisman',p_key,atime);
 INSERT INTO farm_v2_terrace.native_mark_effects_v1 VALUES
  (p_actor,p_key,p_week,p_team,p_id,CASE WHEN p_id IN('T03','T11','T12') THEN 1 ELSE 3 END,atime,joined);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params,'{"status":"ok"}');
END $activate$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.resolve_native_amplification_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_kind text,p_base int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $amp$
DECLARE
 prior farm_v2_terrace.native_primary_amplification_uses_v1%ROWTYPE; charge farm_v2_terrace.native_mark_effects_v1%ROWTYPE;
 c record; joined timestamptz; display jsonb; has_t05 boolean; has_ding boolean; proc boolean:=false; t05_proc boolean:=false; ding_proc boolean:=false; plan jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_kind IS NULL OR p_kind NOT IN ('mark','assist') OR p_base IS NULL OR p_base NOT BETWEEN 30 AND 157
 OR p_at IS NULL OR NOT isfinite(p_at) THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_primary_amplification_uses_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id) IS DISTINCT FROM (p_week,p_team)
  THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_REPLAY_MISMATCH'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR UPDATE;
 IF NOT FOUND OR c.week IS DISTINCT FROM p_week OR c.weekly_closed THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 IF to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 display:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF display->'double_damage_chance_bps' IS NULL OR display->>'double_damage_chance_bps' NOT IN ('0','1000')
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 has_ding:=display->>'double_damage_chance_bps'='1000';
 SELECT * INTO charge FROM farm_v2_terrace.native_mark_effects_v1
 WHERE (actor_id,team_id,week,joined_at)=(p_actor,p_team,p_week,joined)
   AND talisman='T05' AND remaining>0 AND activated_at<=p_at
 ORDER BY activated_at,request_key LIMIT 1 FOR UPDATE;
 has_t05:=FOUND;
 -- Final approved 12/14 authority: independently roll each active effect,
 -- then cap primary impact at double; T02 damage-only remains separate.
 IF has_t05 THEN
  t05_proc:=random()<0.30;
  UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=remaining-1 WHERE (actor_id,request_key)=(p_actor,charge.request_key);
 END IF;
 IF has_ding THEN ding_proc:=random()<0.10; END IF;
 proc:=t05_proc OR ding_proc;
 plan:=jsonb_build_object('status','ok','baseStrike',p_base,'primaryDamage',p_base*(CASE WHEN proc THEN 2 ELSE 1 END),
  'primaryKind',p_kind,'amplifier',CASE WHEN has_t05 AND has_ding THEN 'T05+DING' WHEN has_t05 THEN 'T05' WHEN has_ding THEN 'DING' END);
 INSERT INTO farm_v2_terrace.native_primary_amplification_uses_v1 VALUES(p_actor,p_key,p_week,p_team,plan);
 RETURN plan;
END $amp$;
REVOKE ALL ON FUNCTION farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text),farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.talisman_native_control_v1(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.talisman_native_control_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.talisman_native_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.talisman_native_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,
 p_operation text,p_id text,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $talisman$
DECLARE action_ text; params jsonb; previous jsonb; cap integer;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_request LIKE 'auto-hunt:v1:%' OR p_request LIKE 'auto-event:v1:%'
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_id IS NULL
 OR p_operation IS NULL OR p_operation NOT IN ('talisman','damage')
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 cap:=(ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[p_layer];
 IF p_operation='damage' THEN
   IF p_id NOT IN ('T04','T06') OR (p_id='T04')<>(p_slot IS NOT NULL)
     OR (p_slot IS NOT NULL AND (p_slot<0 OR p_slot>=cap)) THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
   action_:='POST:/farm/v2/terrace/grid/talisman/damage';
   params:=jsonb_build_object('id',p_id,'slot',p_slot);
 ELSE
   IF p_slot IS NOT NULL OR p_id NOT IN ('T01','T02','T03','T05','T07','T08','T09','T10','T11','T12')
   THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
   action_:='POST:/farm/v2/terrace/grid/talisman';
   params:=jsonb_build_object('id',p_id);
 END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=(p_attempt,p_actor::text,p_request,action_,'OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE
  (p.id,p.user_id,p.request_id,p.action,p.state)=(p_attempt,p_actor,p_request,action_,'OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 PERFORM FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_request,p_team,p_week,p_layer,p_operation,params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 -- The fortune effects are only meaningful when actual event delivery is open.
 IF p_id IN ('T11','T12') THEN
   PERFORM FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
 IF p_operation='damage' THEN
   RETURN farm_v2_terrace.commit_private_damage_spell_v1(p_actor,p_request,p_team,p_week,p_layer,p_id,p_slot);
 ELSIF p_id IN ('T07','T08','T09','T10') THEN
   RETURN farm_v2_terrace.activate_native_fruit_talisman_v1(p_actor,p_request,p_team,p_week,p_layer,p_id);
 ELSE
   RETURN farm_v2_terrace.activate_native_mark_effect_v1(p_actor,p_request,p_team,p_week,p_layer,p_id);
 END IF;
END $talisman$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
 OR has_function_privilege('anon','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_CONTROL_OR_ACL_INVALID'; END IF;
END $verify$;
COMMIT;
