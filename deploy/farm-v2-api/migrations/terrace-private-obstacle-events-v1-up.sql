-- Only the four server-verified obstacle-event mappings. The art catalogue
-- does not authorize the remaining events or any loot/mutation by itself.
BEGIN;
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
   AND r.operation IN ('tap','event') AND r.receipt->>'status'='ok'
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
COMMIT;
