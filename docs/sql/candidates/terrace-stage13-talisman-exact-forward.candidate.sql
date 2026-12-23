-- Narrow owner-authority extension; no flags, grants or player data modified.
-- User approved same-tier five-valid-outcome fallback at stage13; includes direct native event settlement.
BEGIN;
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='a5078f34808ae2677946c41c92d05b70')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.read_native_talisman_panel_v1(uuid)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='a8aa8fcad34408d650a137866dabc985')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.read_native_gonggong_panel_v1(uuid)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='1bee063cce1b4134996806e8aaf46253')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='1e163fc8d888570b16534294c9eb61bc')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='0f57ccdcd46444de48257be32b4a084e')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='dfc3f4a2f70e87561f31f400bff0f27c')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.credit_native_event_fruit_v1(uuid,text,uuid,date,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='f28eaeb22d332e971fa2ca7f8d3fa580')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.credit_native_event_marks_v1(uuid,text,uuid,date,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='a37ee9b02f82b37b086fcff08ca0d118')
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.native_event_fruit_v1'::regclass AND conname='native_event_fruit_v1_layer_check' AND contype='c' AND convalidated AND pg_get_constraintdef(oid)='CHECK (((layer >= 1) AND (layer <= 12)))')
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.native_event_mark_settlements_v1'::regclass AND conname='native_event_mark_settlements_v1_layer_check' AND contype='c' AND convalidated AND pg_get_constraintdef(oid)='CHECK (((layer >= 1) AND (layer <= 12)))') THEN RAISE EXCEPTION 'TERRACE_STAGE13_OWNER_BODY_DRIFT'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,
 p_operation text,p_id text,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $talisman$
DECLARE action_ text; params jsonb; previous jsonb; cap integer;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_request LIKE 'auto-hunt:v1:%' OR p_request LIKE 'auto-event:v1:%'
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_id IS NULL
 OR p_operation IS NULL OR p_operation NOT IN ('talisman','damage')
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 cap:=(ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[p_layer];
 IF p_layer=13 AND (p_operation<>'talisman' OR p_id NOT IN ('T01','T02','T03','T11','T12')) THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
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
 IF p_layer=13 THEN
   PERFORM FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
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
CREATE OR REPLACE FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $panel$
DECLARE p_at timestamptz:=current_timestamp; c record; s farm_v2_terrace.team_seats_v1%ROWTYPE; phase smallint;
 base jsonb; panel_bag jsonb; effects jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled)
 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF NOT FOUND OR c.week IS NULL OR c.weekly_closed IS DISTINCT FROM false THEN RETURN '{"status":"weekly_closed"}'::jsonb; END IF;
 SELECT * INTO s FROM farm_v2_terrace.first_team_seat_v1(p_actor,p_at);
 IF NOT FOUND THEN
  RETURN jsonb_build_object('status',CASE WHEN EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
    WHERE (week,occupant_id)=(c.week,p_actor) AND seated_at<=p_at)
    THEN 'team_selection_required' ELSE 'not_member' END);
 END IF;
 IF s.week IS DISTINCT FROM c.week OR NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i
   WHERE (i.week,i.team_id)=(s.week,s.team_id))
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 -- Exact deployed native projection, never the legacy fallback. Same STABLE statement snapshot.
 base:=farm_v2_terrace.read_native_grid_base_at_v1(p_actor,p_at);
 IF base->>'status' IS DISTINCT FROM 'ok' THEN
   RETURN jsonb_build_object('status',CASE WHEN base->>'status' IN ('weekly_closed','not_member','team_selection_required') THEN base->>'status' ELSE 'not_published' END); END IF;
 IF base->>'snapshot_kind' IS DISTINCT FROM 'native_basic'
 OR base->>'teamId' IS DISTINCT FROM s.team_id::text
 OR base->>'week' IS DISTINCT FROM to_char(s.week,'YYYY-MM-DD')
 OR jsonb_typeof(base->'layer') IS DISTINCT FROM 'number'
 OR coalesce(base->>'layer','') !~ '^([1-9]|1[0-3])$'
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 phase:=(base->>'layer')::smallint;
 IF phase=13 THEN
   base:=farm_v2_terrace.read_native_gonggong_panel_v1(p_actor);
   IF base->>'status' IS DISTINCT FROM 'ok' OR base->>'teamId' IS DISTINCT FROM s.team_id::text
   OR base->>'week' IS DISTINCT FROM to_char(s.week,'YYYY-MM-DD') OR base->'layer' IS DISTINCT FROM '13'::jsonb
   OR base->'open' IS DISTINCT FROM 'true'::jsonb THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
 SELECT coalesce(jsonb_object_agg(upper(right(item_id,3)),quantity),'{}') INTO panel_bag
 FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text AND item_id~'^farm_tian_gong_t(0[1-9]|1[0-2])$' AND quantity>0;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'name',label.name,'remaining',sp.remaining) ORDER BY sp.id),'[]')
 INTO effects FROM (
   SELECT talisman AS id,remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE (actor_id,week,team_id,joined_at)=(p_actor,s.week,s.team_id,s.seated_at)
    AND remaining>0 AND activated_at<=p_at AND NOT (phase=13 AND talisman='T05')
   UNION ALL
   SELECT spell,1 FROM farm_v2_terrace.native_fruit_talisman_v1 WHERE
    (actor_id,week,team_id,joined_at,layer_no)=(p_actor,s.week,s.team_id,s.seated_at,phase) AND activated_at<=p_at AND phase<=12
 ) sp JOIN (VALUES('T01','天工保底符'),('T02','天工增擊符'),('T03','天工滿印符'),('T05','天工裂地符'),
   ('T07','天工豐收符'),('T08','朱果賜福符'),('T09','菩提賜福符'),('T10','造化賜福符'),
   ('T11','天工感應符'),('T12','天工問道符')) label(id,name) ON label.id=sp.id;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',to_char(s.week,'YYYY-MM-DD'),
  'layer',phase,'bag',panel_bag,'effects',effects);
END $panel$;
ALTER TABLE farm_v2_terrace.native_event_fruit_v1 DROP CONSTRAINT native_event_fruit_v1_layer_check, ADD CONSTRAINT native_event_fruit_v1_layer_check CHECK(layer BETWEEN 1 AND 13);
ALTER TABLE farm_v2_terrace.native_event_mark_settlements_v1 DROP CONSTRAINT native_event_mark_settlements_v1_layer_check, ADD CONSTRAINT native_event_mark_settlements_v1_layer_check CHECK(layer BETWEEN 1 AND 13);
CREATE OR REPLACE FUNCTION farm_v2_terrace.credit_native_event_fruit_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $credit$
DECLARE
 prior farm_v2_terrace.native_event_fruit_v1%ROWTYPE; source record; reward record;
 payload jsonb; occurrence_ uuid; receivers uuid[]; n int; tier_index int;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_team IS NULL OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_SCOPE_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_event_fruit_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.team_id,prior.scope_week,prior.layer) IS DISTINCT FROM (p_team,p_week,p_layer)
  THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_SCOPE_MISMATCH'; END IF;
  RETURN jsonb_build_object('event_id',prior.occurrence,'sprite_code',prior.code,'recipient_count',cardinality(prior.recipients));
 END IF;
 SELECT i.tier,i.ambient,i.occurred_at,m.receipt,i.xmin source_xid,m.xmin receipt_xid INTO source
 FROM farm_v2_terrace.native_event_interactions_v1 i JOIN farm_v2_terrace.mutation_receipts_v1 m
   ON (m.actor_id,m.request_key,m.week,m.team_id)=(i.actor_id,i.request_key,i.week,i.team_id)
 WHERE (i.actor_id,i.request_key,i.week,i.team_id,m.layer,m.operation)
       =(p_actor,p_key,p_week,p_team,p_layer,'event')
   AND m.parameters=jsonb_build_object('ambient',i.ambient);
 IF NOT FOUND OR source.source_xid IS DISTINCT FROM pg_current_xact_id()::xid
 OR source.receipt_xid IS DISTINCT FROM source.source_xid
 OR source.receipt->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_SOURCE_UNVERIFIED'; END IF;
 payload:=source.receipt->'event';
 SELECT * INTO reward FROM farm_v2_terrace.native_event_fruit_outcome_v1(payload->>'sprite_code');
 tier_index:=array_position(ARRAY['initial','resonance','manifest','descent'],source.tier);
 IF NOT FOUND OR reward.tier IS DISTINCT FROM source.tier OR jsonb_typeof(payload) IS DISTINCT FROM 'object'
 OR payload->>'label' IS DISTINCT FROM reward.title
 OR payload->'tier' IS DISTINCT FROM to_jsonb(tier_index)
 OR payload->'at' IS DISTINCT FROM to_jsonb(floor(extract(epoch FROM source.occurred_at)*1000)::bigint)
 OR coalesce(payload->>'event_id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_OUTCOME_UNVERIFIED'; END IF;
 occurrence_:=(payload->>'event_id')::uuid;

 -- Match the native interaction's lock order and capture active occupied seats
 -- at the event time. A later entrant cannot acquire the historical grant.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_TEAM_MISSING'; END IF;
 SELECT array_agg(q.occupant_id ORDER BY q.occupant_id) INTO receivers FROM (
  SELECT s.occupant_id FROM farm_v2_terrace.team_seats_v1 s
   WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NOT NULL
    AND s.seated_at<=source.occurred_at AND (reward.whole_team OR s.occupant_id=p_actor)
   ORDER BY s.seat_no FOR SHARE
 ) q;
 IF receivers IS NULL OR (p_actor=ANY(receivers)) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_ACTOR_NOT_SEATED'; END IF;
 PERFORM FROM public.farm_v2_player_state p JOIN unnest(receivers) r(id) ON p.user_id=r.id::text
  WHERE p.first_farm_entered_at IS NOT NULL ORDER BY p.user_id FOR SHARE OF p;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>cardinality(receivers) THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_RECIPIENT_UNVERIFIED'; END IF;
 INSERT INTO farm_v2_terrace.native_event_fruit_v1 VALUES
  (p_actor,p_key,occurrence_,p_week,p_team,p_layer,payload->>'sprite_code',source.occurred_at,receivers);
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source,cleared_at)
 SELECT r.id,reward.zhu,reward.bodhi,reward.creation,'terrace_event_v1:'||occurrence_::text,source.occurred_at
  FROM unnest(receivers) r(id);
 RETURN jsonb_build_object('event_id',occurrence_,'sprite_code',payload->>'sprite_code','recipient_count',cardinality(receivers));
END $credit$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.credit_native_event_marks_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $credit$
DECLARE prior farm_v2_terrace.native_event_mark_settlements_v1%ROWTYPE;
 e record; reward record; c record; p jsonb; occurrence_ uuid; item record; n integer:=0; bps integer; raw_bps jsonb;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_team IS NULL
 OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_SCOPE_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_event_mark_settlements_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id,prior.layer) IS DISTINCT FROM (p_week,p_team,p_layer)
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_REPLAY_MISMATCH'; END IF;
  RETURN jsonb_build_object('event_id',prior.occurrence,'sprite_code',prior.code,'recipient_count',prior.credited);
 END IF;
 SELECT i.tier,i.day,i.occurred_at,m.receipt,i.xmin AS event_xid,m.xmin AS receipt_xid INTO e
 FROM farm_v2_terrace.native_event_interactions_v1 i JOIN farm_v2_terrace.mutation_receipts_v1 m
   ON (m.actor_id,m.request_key,m.week,m.team_id)=(i.actor_id,i.request_key,i.week,i.team_id)
 WHERE (i.actor_id,i.request_key,i.week,i.team_id,m.layer,m.operation)
       =(p_actor,p_key,p_week,p_team,p_layer,'event')
   AND m.parameters=jsonb_build_object('ambient',i.ambient);
 IF NOT FOUND OR e.event_xid IS DISTINCT FROM pg_current_xact_id()::xid OR e.receipt_xid IS DISTINCT FROM e.event_xid
 OR e.receipt->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_SOURCE_UNVERIFIED'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(e.occurred_at);
 IF c.weekly_closed OR (c.week,c.day) IS DISTINCT FROM (p_week,e.day)
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_DAY_UNVERIFIED'; END IF;
 p:=e.receipt->'event';
 SELECT * INTO reward FROM farm_v2_terrace.native_event_mark_outcome_v1(p->>'sprite_code');
 IF NOT FOUND OR reward.tier IS DISTINCT FROM e.tier OR p->>'label' IS DISTINCT FROM reward.title
 OR p->'tier' IS DISTINCT FROM to_jsonb(array_position(ARRAY['initial','resonance','manifest','descent'],e.tier))
 OR p->'at' IS DISTINCT FROM to_jsonb(floor(extract(epoch FROM e.occurred_at)*1000)::bigint)
 OR coalesce(p->>'event_id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_OUTCOME_UNVERIFIED'; END IF;
 occurrence_:=(p->>'event_id')::uuid;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=e.occurred_at)
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_ACTOR_NOT_SEATED'; END IF;
 FOR item IN SELECT s.seat_no,s.occupant_id FROM farm_v2_terrace.team_seats_v1 s
  WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NOT NULL
    AND s.seated_at<=e.occurred_at AND (reward.whole_team OR s.occupant_id=p_actor)
  ORDER BY s.occupant_id FOR SHARE
 LOOP
  -- Cap follows the person across a same-day seat change. Their already
  -- credited marks, however, stay with the original seat until day closure.
  IF reward.whole_team AND EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1 m
    WHERE (m.week,m.team_id,m.day,m.beneficiary_at_award)=(p_week,p_team,e.day,item.occupant_id)
     AND m.source_kind='team_event') THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_closures_v1 z
    WHERE (z.week,z.team_id,z.day,z.seat_no)=(p_week,p_team,e.day,item.seat_no))
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_AFTER_SEAT_CUTOFF'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||item.occupant_id::text,0))
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_DISPLAY_BUSY'; END IF;
  raw_bps:=public.farm_v2_terrace_treasure_effects_at(item.occupant_id,e.occurred_at)->'mark_bonus_bps';
  IF raw_bps IS NULL OR jsonb_typeof(raw_bps) IS DISTINCT FROM 'number' OR raw_bps::text NOT IN ('0','500')
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_DISPLAY_UNVERIFIED'; END IF;
  bps:=(raw_bps::text)::int;
  IF bps<>0 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_CARRY_AUTHORITY_REQUIRED'; END IF;
  INSERT INTO farm_v2_terrace.native_seat_mark_entries_v1
  VALUES(p_actor,p_key,p_week,p_team,item.seat_no,e.day,reward.marks,e.occurred_at,item.occupant_id,
    CASE WHEN reward.whole_team THEN 'team_event' ELSE 'personal_event' END);
  n:=n+1;
 END LOOP;
 INSERT INTO farm_v2_terrace.native_event_mark_settlements_v1
 VALUES(p_actor,p_key,occurrence_,p_week,p_team,p_layer,p->>'sprite_code',n);
 RETURN jsonb_build_object('event_id',occurrence_,'sprite_code',p->>'sprite_code','recipient_count',n);
END $credit$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_native_event_interaction_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_ambient text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $event$
DECLARE
 c record; atime timestamptz; joined timestamptz; current_layer int; team_used int; all_used int;
 e farm_v2_terrace.native_mark_effects_v1%ROWTYPE; old jsonb; params jsonb;
 treasure jsonb; wheel boolean; tier text; result jsonb;
 outcome_code text; outcome_tier integer; reroll integer; omitted integer; reward record; outcome_result jsonb; completed jsonb;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_ambient IS NULL OR p_ambient !~ '^ambient-0[1-6]$'
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 params:=jsonb_build_object('ambient',p_ambient);
 old:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'event',params);
 IF old IS NOT NULL THEN RETURN old; END IF;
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
 IF p_layer=13 THEN
  PERFORM FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
  PERFORM FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(p_week,p_team) AND is_open FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 END IF;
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
 -- Approved mountain-only fallback: same-tier uniform draw among the remaining five.
 -- The original six-outcome draw and tier selection remain unchanged for layers 1..12.
 IF p_layer=13 AND outcome_code IN ('initial-04','resonance-01','manifest-01','descent-01') THEN
  omitted:=CASE tier WHEN 'initial' THEN 3 ELSE 0 END;
  reroll:=floor(random()*5)::int;
  outcome_code:=farm_v2_terrace.native_event_outcome_code_v2(tier,reroll+(reroll>=omitted)::int);
 END IF;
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
DO $verify$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='d82477cf12a1ce014f86e65ff7dc10f3')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.read_native_talisman_panel_v1(uuid)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='26e7296015cb65ae607bcda8fee951c7')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='f744d8997fc9336589bfe11b5954524e')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='dfc3f4a2f70e87561f31f400bff0f27c')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.credit_native_event_fruit_v1(uuid,text,uuid,date,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='b9577d36816f400881c210d72db11557')
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.credit_native_event_marks_v1(uuid,text,uuid,date,smallint)') AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND md5(replace(prosrc,E'\r\n',E'\n'))='5283677fabd3da53a7307cf36e1b3ddc')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
  WHERE has_function_privilege(r,'farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE') OR has_function_privilege(r,'farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_STAGE13_OWNER_OR_ACL_DRIFT'; END IF;
END $verify$;
COMMIT;
