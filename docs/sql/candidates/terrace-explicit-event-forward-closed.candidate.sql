-- Event-only forward candidate: explicit daily interaction; no event from manual/auto tap.
-- Based on d732ec3a closed native manual authority. Keep existing controls, payouts and player data.
-- Never apply before target/owner authorization; this candidate does not enable any feature.
BEGIN;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['farm_v2_terrace.mutation_receipts_v1','farm_v2_terrace.native_mark_effects_v1','farm_v2_terrace.native_seat_mark_entries_v1','farm_v2_terrace.native_seat_mark_closures_v1','farm_v2_terrace.live_tiles_v1','farm_v2_terrace.team_weeks_v1','farm_v2_terrace.team_seats_v1','public.farm_v2_authorization_attempt','public.farm_v2_paid_operations','public.farm_v2_terrace_fruit_grants']) x WHERE to_regclass(x) IS NULL) THEN RAISE EXCEPTION 'TERRACE_EVENT_DEPENDENCY_ABSENT'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['farm_v2_terrace.complete_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb,jsonb)','farm_v2_terrace.break_snapshot_no_edit_v1()','farm_v2_terrace.live_clock_v1(timestamptz)','farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)','farm_v2_terrace.native_talisman_event_ticket_v1(integer,text,boolean)','public.farm_v2_identity_active(uuid)','public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)']) x WHERE to_regprocedure(x) IS NULL) THEN RAISE EXCEPTION 'TERRACE_EVENT_DEPENDENCY_ABSENT'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['farm_v2_terrace.native_obstacle_event_v1','farm_v2_terrace.native_event_control_v1','farm_v2_terrace.native_event_interactions_v1','farm_v2_terrace.native_event_fruit_v1','farm_v2_terrace.native_event_mark_settlements_v1']) x WHERE to_regclass(x) IS NOT NULL) OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=ANY(ARRAY['farm_v2_terrace.guard_obstacle_event_v1','farm_v2_terrace.apply_obstacle_event_v1','farm_v2_terrace.native_daily_event_ticket_v1','farm_v2_terrace.native_event_outcome_code_v2','farm_v2_terrace.commit_native_event_interaction_v1','farm_v2_terrace.native_event_fruit_outcome_v1','farm_v2_terrace.credit_native_event_fruit_v1','farm_v2_terrace.native_event_mark_outcome_v1','farm_v2_terrace.credit_native_event_marks_v1','farm_v2_terrace.interact_with_authorization_v1'])) OR to_regclass('farm_v2_terrace.native_terrace_event_occurrence_once_v1') IS NOT NULL THEN RAISE EXCEPTION 'TERRACE_EVENT_PARTIAL_INSTALL_CONFLICT'; END IF;
END $guard$;
DO $receipt_delta$
DECLARE p oid:=to_regprocedure('farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)'); prior_meta jsonb; after_meta jsonb; prior_body text; con text; old_body text:=$old_body$
DECLARE previous farm_v2_terrace.mutation_receipts_v1%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_team_id IS NULL OR p_request_key IS NULL
     OR p_request_key !~ '^[A-Za-z0-9._:-]{1,120}$'
     OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
     OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
     OR p_operation IS NULL OR p_operation NOT IN ('tap','talisman','damage','gonggong')
     OR jsonb_typeof(p_parameters) IS DISTINCT FROM 'object'
     OR octet_length(p_parameters::text)>8192
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_INVALID' USING ERRCODE='22023'; END IF;
  -- Lock the exact actor/request identity before querying, not the expected
  -- team or current week. Volatile/read-committed queries see a prior commit
  -- after waiting on a contender; a stale repeatable snapshot is refused.
  IF current_setting('transaction_isolation') <> 'read committed'
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_READ_COMMITTED_REQUIRED' USING ERRCODE='25001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'farm-v2-terrace-receipt-v1:' || p_actor_id::text || ':' || p_request_key,0));
  SELECT * INTO previous FROM farm_v2_terrace.mutation_receipts_v1
  WHERE actor_id=p_actor_id AND request_key=p_request_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF (previous.team_id,previous.week,previous.layer,previous.operation,previous.parameters)
     IS DISTINCT FROM (p_team_id,p_week,p_layer,p_operation,p_parameters)
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN previous.receipt;
END;
$old_body$; new_body text:=$new_body$
DECLARE previous farm_v2_terrace.mutation_receipts_v1%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_team_id IS NULL OR p_request_key IS NULL
     OR p_request_key !~ '^[A-Za-z0-9._:-]{1,120}$'
     OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
     OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
     OR p_operation IS NULL OR p_operation NOT IN ('tap','talisman','damage','gonggong','event')
     OR jsonb_typeof(p_parameters) IS DISTINCT FROM 'object'
     OR octet_length(p_parameters::text)>8192
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_INVALID' USING ERRCODE='22023'; END IF;
  -- Lock the exact actor/request identity before querying, not the expected
  -- team or current week. Volatile/read-committed queries see a prior commit
  -- after waiting on a contender; a stale repeatable snapshot is refused.
  IF current_setting('transaction_isolation') <> 'read committed'
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_READ_COMMITTED_REQUIRED' USING ERRCODE='25001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'farm-v2-terrace-receipt-v1:' || p_actor_id::text || ':' || p_request_key,0));
  SELECT * INTO previous FROM farm_v2_terrace.mutation_receipts_v1
  WHERE actor_id=p_actor_id AND request_key=p_request_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF (previous.team_id,previous.week,previous.layer,previous.operation,previous.parameters)
     IS DISTINCT FROM (p_team_id,p_week,p_layer,p_operation,p_parameters)
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN previous.receipt;
END;
$new_body$;
BEGIN
 SELECT prosrc,to_jsonb(x)-'prosrc' INTO prior_body,prior_meta FROM pg_proc x WHERE x.oid=p;
 SELECT regexp_replace(pg_get_constraintdef(oid),'[[:space:]]+','','g') INTO con FROM pg_constraint WHERE conrelid='farm_v2_terrace.mutation_receipts_v1'::regclass AND conname='mutation_receipts_v1_operation_check' AND contype='c';
 IF prior_body=old_body AND con=$old_check$CHECK((operation=ANY(ARRAY['tap'::text,'talisman'::text,'damage'::text,'gonggong'::text])))$old_check$ THEN
  ALTER TABLE farm_v2_terrace.mutation_receipts_v1 DROP CONSTRAINT mutation_receipts_v1_operation_check;
  ALTER TABLE farm_v2_terrace.mutation_receipts_v1 ADD CONSTRAINT mutation_receipts_v1_operation_check CHECK(operation IN ('tap','talisman','damage','gonggong','event'));
  EXECUTE $new_ddl$CREATE OR REPLACE FUNCTION farm_v2_terrace.find_mutation_receipt_v1(
  p_actor_id uuid, p_request_key text, p_team_id uuid, p_week date, p_layer integer,
  p_operation text, p_parameters jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog
AS $body$
DECLARE previous farm_v2_terrace.mutation_receipts_v1%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_team_id IS NULL OR p_request_key IS NULL
     OR p_request_key !~ '^[A-Za-z0-9._:-]{1,120}$'
     OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
     OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
     OR p_operation IS NULL OR p_operation NOT IN ('tap','talisman','damage','gonggong','event')
     OR jsonb_typeof(p_parameters) IS DISTINCT FROM 'object'
     OR octet_length(p_parameters::text)>8192
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_INVALID' USING ERRCODE='22023'; END IF;
  -- Lock the exact actor/request identity before querying, not the expected
  -- team or current week. Volatile/read-committed queries see a prior commit
  -- after waiting on a contender; a stale repeatable snapshot is refused.
  IF current_setting('transaction_isolation') <> 'read committed'
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_RECEIPT_READ_COMMITTED_REQUIRED' USING ERRCODE='25001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'farm-v2-terrace-receipt-v1:' || p_actor_id::text || ':' || p_request_key,0));
  SELECT * INTO previous FROM farm_v2_terrace.mutation_receipts_v1
  WHERE actor_id=p_actor_id AND request_key=p_request_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF (previous.team_id,previous.week,previous.layer,previous.operation,previous.parameters)
     IS DISTINCT FROM (p_team_id,p_week,p_layer,p_operation,p_parameters)
  THEN RAISE EXCEPTION 'TERRACE_MUTATION_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN previous.receipt;
END;
$body$;$new_ddl$;
 ELSIF prior_body IS DISTINCT FROM new_body OR con IS DISTINCT FROM $new_check$CHECK((operation=ANY(ARRAY['tap'::text,'talisman'::text,'damage'::text,'gonggong'::text,'event'::text])))$new_check$ THEN RAISE EXCEPTION 'TERRACE_EVENT_RECEIPT_AUTHORITY_INCOMPATIBLE'; END IF;
 SELECT prosrc,to_jsonb(x)-'prosrc' INTO prior_body,after_meta FROM pg_proc x WHERE x.oid=p;
 IF prior_body IS DISTINCT FROM new_body OR prior_meta IS DISTINCT FROM after_meta THEN RAISE EXCEPTION 'TERRACE_EVENT_RECEIPT_METADATA_CHANGED'; END IF;
END $receipt_delta$;
-- Canonical a1c9a92 private-obstacle-events blob 36c22a5a6f1aa41422568e51b5049e8d0031c740
-- Only the four server-verified obstacle-event mappings. The art catalogue
-- does not authorize the remaining events or any loot/mutation by itself.

CREATE TABLE farm_v2_terrace.native_obstacle_event_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,team_id uuid NOT NULL,week date NOT NULL,layer smallint NOT NULL,
 occurrence uuid NOT NULL UNIQUE,sprite_code text NOT NULL,applied jsonb NOT NULL CHECK(jsonb_typeof(applied)='object'),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE farm_v2_terrace.native_obstacle_event_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_obstacle_event_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_terrace.guard_obstacle_event_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_IMMUTABLE'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  WHERE (r.actor_id,r.request_key,r.team_id,r.week,r.layer)=(NEW.actor_id,NEW.request_key,NEW.team_id,NEW.week,NEW.layer)
   AND r.operation='event' AND r.receipt->>'status'='ok'
   AND r.receipt#>>'{event,event_id}'=NEW.occurrence::text AND r.receipt#>>'{event,sprite_code}'=NEW.sprite_code)
 THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_UNLINKED'; END IF;
 RETURN NULL;
END $guard$;
CREATE CONSTRAINT TRIGGER obstacle_event_verified_at_commit AFTER INSERT ON farm_v2_terrace.native_obstacle_event_v1
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_obstacle_event_v1();
CREATE TRIGGER obstacle_event_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_obstacle_event_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_obstacle_event_v1();

-- Only an already resolved, explicit event code reaches this private effect.
CREATE FUNCTION farm_v2_terrace.apply_obstacle_event_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_outcome_code text,p_tier integer,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $apply$
DECLARE
 code text; label text; max_targets int; barrier_min int; barrier_max int; c record;
 v_occurrence uuid; picked record; plan jsonb:='[]'; before_count int; cleared_count int:=0;
 hit int; points int:=0; applied_rows int; receipt jsonb; previous farm_v2_terrace.native_obstacle_event_v1%ROWTYPE;
 final_hit boolean; payout_ok boolean;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_SCOPE'; END IF;
 SELECT v.sprite,v.name,v.n,v.lo,v.hi INTO code,label,max_targets,barrier_min,barrier_max
 FROM (VALUES
  ('initial-04',1,'水脈初通',1,80,120),
  ('resonance-01',2,'地脈共鳴',1,160,240),
  ('manifest-01',3,'天雷破障',1,NULL,NULL),
  ('descent-01',4,'九霄雷動',3,NULL,NULL)
 ) v(sprite,tier,name,n,lo,hi) WHERE (v.sprite,v.tier)=(p_outcome_code,p_tier);
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_MAPPING_UNVERIFIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO previous FROM farm_v2_terrace.native_obstacle_event_v1 WHERE actor_id=p_actor AND request_key=p_key;
 IF FOUND THEN
  IF (previous.team_id,previous.week,previous.layer,previous.sprite_code) IS DISTINCT FROM (p_team,p_week,p_layer,code)
  THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_REPLAY_MISMATCH'; END IF;
  RETURN previous.applied;
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_UNVERIFIED_TEAM'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at)
 OR (SELECT min(layer_no) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0) IS DISTINCT FROM p_layer
 THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_SCOPE'; END IF;
 SELECT count(*) INTO before_count FROM farm_v2_terrace.live_tiles_v1
 WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer) AND barrier>0;
 FOR picked IN SELECT slot,barrier FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer)
  AND barrier>0 ORDER BY random() LIMIT max_targets FOR UPDATE
 LOOP
  hit:=CASE WHEN barrier_min IS NULL THEN picked.barrier ELSE least(picked.barrier,
   barrier_min+floor(random()*(barrier_max-barrier_min+1))::int) END;
  plan:=plan||jsonb_build_array(jsonb_build_object('slot',picked.slot,'damage',hit,'barrier_left',picked.barrier-hit));
  points:=points+hit;
  IF hit=picked.barrier THEN cleared_count:=cleared_count+1; END IF;
 END LOOP;
 -- Refuse the entire triggering tap until the native layer-reward producer is
 -- present; do not consume the event or invalidate the initial tap.
 final_hit:=cleared_count=before_count;
 IF plan='[]'::jsonb OR (final_hit
   AND to_regprocedure('farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)') IS NULL)
 THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_LAYER_PAYOUT_REQUIRED'; END IF;
 UPDATE farm_v2_terrace.live_tiles_v1 AS t SET barrier=(j->>'barrier_left')::int
 FROM jsonb_array_elements(plan) j WHERE (t.week,t.team_id,t.layer_no)=(p_week,p_team,p_layer)
 AND t.slot=(j->>'slot')::int AND t.barrier=(j->>'barrier_left')::int+(j->>'damage')::int;
 GET DIAGNOSTICS applied_rows=ROW_COUNT;
 IF applied_rows<>jsonb_array_length(plan) THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_TARGET_DRIFT'; END IF;
 IF final_hit THEN
  EXECUTE 'select farm_v2_terrace.settle_native_layer_fruit_v1($1,$2,$3,$4,$5,$6)'
   INTO payout_ok USING p_actor,p_key,p_team,p_week,p_layer,p_at;
  IF payout_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_OBSTACLE_EVENT_LAYER_SETTLEMENT_FAILED'; END IF;
 END IF;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 AS s(week,team_id,harmony) VALUES(p_week,p_team,points)
 ON CONFLICT(week,team_id) DO UPDATE SET harmony=s.harmony+excluded.harmony;
 v_occurrence:=gen_random_uuid();
 receipt:=jsonb_build_object('event',jsonb_build_object('event_id',v_occurrence,'sprite_code',code,
  'at',floor(extract(epoch FROM p_at)*1000)::bigint,'label',label,'tier',p_tier),'targets',plan);
 INSERT INTO farm_v2_terrace.native_obstacle_event_v1
 VALUES(p_actor,p_key,p_team,p_week,p_layer,v_occurrence,code,receipt);
 RETURN receipt;
END $apply$;
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_obstacle_event_v1(),
 farm_v2_terrace.apply_obstacle_event_v1(uuid,text,uuid,date,smallint,text,integer,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Canonical a1c9a92 private-native-interaction blob e5f07461ed6dd92ba65d1fce5f561298fa7efd73
-- Deterministic replay and native selection of the approved daily interactions.
-- The gate remains closed and the runtime cannot enable it.

CREATE TABLE farm_v2_terrace.native_event_control_v1(
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.native_event_control_v1(singleton) VALUES(true);
CREATE TABLE farm_v2_terrace.native_event_interactions_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 day date NOT NULL CHECK(day>=week AND day<week+7),ambient text NOT NULL CHECK(ambient ~ '^ambient-0[1-6]$'),
 tier text NOT NULL CHECK(tier IN ('none','initial','resonance','manifest','descent')),
 charged_activation text, wheel_applied boolean NOT NULL,occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(actor_id,charged_activation) REFERENCES farm_v2_terrace.native_mark_effects_v1,
 UNIQUE(actor_id,charged_activation)
);
CREATE INDEX native_event_actor_day_v1 ON farm_v2_terrace.native_event_interactions_v1(actor_id,day,team_id);
ALTER TABLE farm_v2_terrace.native_event_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_event_interactions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_event_control_v1,farm_v2_terrace.native_event_interactions_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_interaction_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_event_interactions_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.native_daily_event_ticket_v1(p_ticket integer,p_wheel boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $ticket$
BEGIN
 IF p_ticket NOT BETWEEN 0 AND 99 THEN RAISE EXCEPTION 'TERRACE_NATIVE_EVENT_TICKET_INVALID'; END IF;
 RETURN CASE WHEN p_ticket<(CASE WHEN p_wheel THEN 65 ELSE 70 END) THEN 'none'
  WHEN p_ticket<(CASE WHEN p_wheel THEN 83 ELSE 86 END) THEN 'initial'
  WHEN p_ticket<(CASE WHEN p_wheel THEN 92 ELSE 94 END) THEN 'resonance'
  WHEN p_ticket<(CASE WHEN p_wheel THEN 97 ELSE 98 END) THEN 'manifest'
  ELSE 'descent' END;
END $ticket$;

-- A separate uniform six-way draw, independent of the input interaction art.
CREATE FUNCTION farm_v2_terrace.native_event_outcome_code_v2(p_tier text,p_ticket integer)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $draw$
 SELECT CASE WHEN p_tier IN ('initial','resonance','manifest','descent')
                  AND p_ticket BETWEEN 0 AND 5 THEN p_tier||'-0'||(p_ticket+1)::text END
$draw$;

CREATE FUNCTION farm_v2_terrace.commit_native_event_interaction_v1(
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
REVOKE ALL ON FUNCTION farm_v2_terrace.native_daily_event_ticket_v1(integer,boolean),
 farm_v2_terrace.native_event_outcome_code_v2(text,integer), farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Canonical a1c9a92 private-event-fruit blob 5051ac3f041ae57e2687dd0eabe58ad917323d2f
-- Unmounted payout for the ten confirmed fruit outcomes. This transaction
-- does not choose an event, infer its ambient pairing or draw any randomness.

-- One canonical occurrence across settled natural event types, not just fruits.
CREATE UNIQUE INDEX native_terrace_event_occurrence_once_v1 ON farm_v2_terrace.mutation_receipts_v1
 ((lower(receipt#>>'{event,event_id}')))
 WHERE operation='event' AND receipt->>'status'='ok' AND jsonb_typeof(receipt#>'{event,event_id}')='string';
CREATE TABLE farm_v2_terrace.native_event_fruit_v1(
 actor_id uuid NOT NULL, request_key text NOT NULL, occurrence uuid NOT NULL UNIQUE,
 scope_week date NOT NULL, team_id uuid NOT NULL, layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 code text NOT NULL, occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 recipients uuid[] NOT NULL CHECK(cardinality(recipients) BETWEEN 1 AND 50),
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.native_event_interactions_v1,
 FOREIGN KEY(scope_week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.native_event_fruit_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_event_fruit_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_event_fruit_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_event_fruit_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.native_event_fruit_outcome_v1(p_code text)
RETURNS TABLE(tier text, title text, whole_team boolean,zhu int,bodhi int,creation int)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $map$
 SELECT v.tier,v.title,v.whole_team,v.zhu,v.bodhi,v.creation FROM (VALUES
  ('initial-03','initial','草木感恩',false,1,0,0),
  ('resonance-02','resonance','仙泉賜福',false,3,0,0),
  ('resonance-04','resonance','菩提結緣',false,0,1,0),
  ('resonance-05','resonance','福澤靈田',true,1,0,0),
  ('manifest-03','manifest','菩提賜福',false,0,3,0),
  ('manifest-04','manifest','地湧金蓮',true,0,1,0),
  ('manifest-05','manifest','造化初現',false,0,0,1),
  ('descent-03','descent','造化賜福',false,0,0,3),
  ('descent-04','descent','萬物豐盈',true,1,1,1),
  ('descent-06','descent','天道賜恩',false,0,0,5)
 ) v(code,tier,title,whole_team,zhu,bodhi,creation) WHERE v.code=p_code
$map$;

-- Called only by a future approved resolver after recording the exact outcome,
-- in the very same transaction. No runtime grants and no late backpay. An old
-- successful receipt can be returned without re-reading changing membership.
CREATE FUNCTION farm_v2_terrace.credit_native_event_fruit_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $credit$
DECLARE
 prior farm_v2_terrace.native_event_fruit_v1%ROWTYPE; source record; reward record;
 payload jsonb; occurrence_ uuid; receivers uuid[]; n int; tier_index int;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_team IS NULL OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR current_setting('transaction_isolation')<>'read committed'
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
REVOKE ALL ON FUNCTION farm_v2_terrace.native_event_fruit_outcome_v1(text),
 farm_v2_terrace.credit_native_event_fruit_v1(uuid,text,uuid,date,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Canonical a1c9a92 private-event-marks blob b74ac85e69499224b70c63aa75842d464cb611f7
-- Owner-only settlement for confirmed event mark outcomes. Does not select
-- ambient outcomes or invent fractions for a displayed Realm Scroll.

CREATE TABLE farm_v2_terrace.native_event_mark_settlements_v1 (
 actor_id uuid NOT NULL, request_key text NOT NULL, occurrence uuid NOT NULL UNIQUE,
 week date NOT NULL, team_id uuid NOT NULL, layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 code text NOT NULL, credited smallint NOT NULL CHECK(credited BETWEEN 0 AND 50),
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.native_event_interactions_v1,
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.native_event_mark_settlements_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_event_mark_settlements_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_event_mark_receipt_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_event_mark_settlements_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.native_event_mark_outcome_v1(p_code text)
RETURNS TABLE(tier text,title text,whole_team boolean,marks integer)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $mark$
 SELECT v.tier,v.title,v.whole_team,v.marks FROM (VALUES
   ('initial-01','initial','靈泉洗心',false,1),
   ('initial-02','initial','清風拂塵',false,2),
   ('initial-05','initial','天降甘霖',true,1),
   ('initial-06','initial','靈氣入體',false,3),
   ('resonance-03','resonance','天地同心',true,1),
   ('resonance-06','resonance','靈光照身',false,3),
   ('manifest-02','manifest','紫氣東來',true,1),
   ('manifest-06','manifest','天道垂青',false,4),
   ('descent-02','descent','天恩普降',true,1),
   ('descent-05','descent','天人合一',false,5)
  ) v(code,tier,title,whole_team,marks) WHERE v.code=p_code
$mark$;

CREATE FUNCTION farm_v2_terrace.credit_native_event_marks_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $credit$
DECLARE prior farm_v2_terrace.native_event_mark_settlements_v1%ROWTYPE;
 e record; reward record; c record; p jsonb; occurrence_ uuid; item record; n integer:=0; bps integer; raw_bps jsonb;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_team IS NULL
 OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12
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
REVOKE ALL ON FUNCTION farm_v2_terrace.native_event_mark_outcome_v1(text),
 farm_v2_terrace.credit_native_event_marks_v1(uuid,text,uuid,date,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Canonical a1c9a92 event-authorized-boundary blob 10c3ed2e73a95c6f152be3a0c8630af8aa1cf4ac
-- Scoped live interactivity. Existing native event control remains disabled.

CREATE FUNCTION farm_v2_terrace.interact_with_authorization_v1(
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
REVOKE ALL ON FUNCTION farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND NOT enabled) OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)','EXECUTE') OR has_function_privilege('anon','farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)','EXECUTE') OR has_function_privilege('authenticated','farm_v2_terrace.interact_with_authorization_v1(uuid,uuid,text,uuid,date,smallint,text)','EXECUTE') THEN RAISE EXCEPTION 'TERRACE_EVENT_CONTROL_OR_ACL_INVALID'; END IF;
END $verify$;
COMMIT;
