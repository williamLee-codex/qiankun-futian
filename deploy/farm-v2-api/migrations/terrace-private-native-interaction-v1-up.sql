-- Deterministic replay and native selection of the approved daily interactions.
-- The gate remains closed and the runtime cannot enable it.
BEGIN;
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
 -- Buzhou has no damage target and is not part of this layer settlement path.
 -- Abort before recording, rolling back any provisional talisman use.
 IF tier<>'none' AND p_layer=13 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_EVENT_AUTHORITY_REQUIRED'; END IF;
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
COMMIT;
