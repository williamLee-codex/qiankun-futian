BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('terrace_tap_qa.ordinary_seat_mode') IS NULL OR to_regclass('farm_v2_terrace.layer_clears') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_QA_ONLY'; END IF;
END $guard$;

ALTER TABLE terrace_spirit_qa.hit ADD COLUMN occurred_at timestamptz;
CREATE INDEX spirit_progress_clock ON terrace_spirit_qa.hit(team_id,week_key,occurred_at DESC) WHERE occurred_at IS NOT NULL;

CREATE TABLE terrace_tap_qa.progress_bridge (
 team_id uuid NOT NULL, week_key date NOT NULL,
 PRIMARY KEY(team_id,week_key), FOREIGN KEY(team_id,week_key) REFERENCES terrace_tap_qa.ordinary_seat_mode
);
ALTER TABLE terrace_tap_qa.progress_bridge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.progress_bridge FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.arm_progress_bridge(p_team uuid,p_week date) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE x record;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 SELECT layer,effective_progress INTO x FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE team_id=p_team AND week_key=p_week) THEN RETURN jsonb_build_object('status','ready'); END IF;
 IF x.layer<>1 OR x.effective_progress<>0 OR NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_mode WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.layer_clears WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM terrace_spirit_qa.tile WHERE team_id=p_team AND week_key=p_week AND hp<>max_hp)
 OR EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE team_id=p_team AND week_key=p_week)
 THEN RETURN jsonb_build_object('status','unverified_clean_board'); END IF;
 INSERT INTO terrace_tap_qa.progress_bridge VALUES(p_team,p_week);
 RETURN jsonb_build_object('status','ready');
END $$;

CREATE FUNCTION terrace_tap_qa.apply_spirit_progress() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE x farm_v2_terrace.week_runs%rowtype; g record; c record; hp_now int; delta int:=0; cleared boolean:=false; upcoming int;
BEGIN
 IF NOT EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE team_id=NEW.team_id AND week_key=NEW.week_key) THEN RETURN NEW; END IF;
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NEW.occurred_at IS NULL OR NOT isfinite(NEW.occurred_at)
 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_QA_ONLY'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(NEW.occurred_at);
 IF c.opens IS DISTINCT FROM true OR c.week_key IS DISTINCT FROM NEW.week_key OR c.day_key IS DISTINCT FROM NEW.day_key
 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_TIME_MISMATCH'; END IF;
 IF EXISTS(SELECT FROM terrace_spirit_qa.hit h WHERE h.team_id=NEW.team_id AND h.week_key=NEW.week_key AND h.occurred_at>NEW.occurred_at)
 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_STALE_TIME'; END IF;
 SELECT * INTO STRICT x FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key) AND sealed FOR UPDATE;
 IF x.layer<>NEW.layer THEN RAISE EXCEPTION 'TERRACE_PROGRESS_LAYER_MISMATCH'; END IF;
 SELECT hp INTO STRICT hp_now FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(NEW.team_id,NEW.week_key,NEW.layer,NEW.slot);
 IF (NEW.receipt->>'hp')::int IS DISTINCT FROM hp_now THEN RAISE EXCEPTION 'TERRACE_PROGRESS_HP_MISMATCH'; END IF;

 IF hp_now=0 THEN
  -- Old numeric progress is only the old 735-unit compatibility sentinel. The
  -- actual rank scores are taken solely from the new damage receipts.
  UPDATE farm_v2_terrace.obstacles o SET damage=o.capacity
   WHERE (o.team_id,o.week_key,o.layer,o.slot)=(NEW.team_id,NEW.week_key,NEW.layer,NEW.slot) AND o.damage=0
   RETURNING o.capacity INTO delta;
  IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_PROGRESS_TILE_ALREADY_MIRRORED'; END IF;
  cleared:=NOT EXISTS(SELECT FROM terrace_spirit_qa.tile t WHERE (t.team_id,t.week_key,t.layer)=(NEW.team_id,NEW.week_key,NEW.layer) AND hp>0);
 END IF;
 upcoming:=NEW.layer+cleared::int;
 IF delta>0 THEN
  UPDATE farm_v2_terrace.week_runs SET effective_progress=x.effective_progress+delta,layer=upcoming
   WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key);
 END IF;

 IF cleared THEN
  -- Primary keys and the team lock make both the gate and all deliveries once-only.
  INSERT INTO farm_v2_terrace.layer_clears(team_id,week_key,layer,cleared_at)
   VALUES(NEW.team_id,NEW.week_key,NEW.layer,NEW.occurred_at);
  -- Existing statement trigger applies the pre-approved mixed fruit benefits.
  INSERT INTO farm_v2_terrace.base_fruit_grants(team_id,week_key,layer,actor_id,zhu,bodhi,creation)
  SELECT NEW.team_id,NEW.week_key,NEW.layer,m.actor_id,r.zhu,r.bodhi,r.creation
   FROM farm_v2_terrace.members m JOIN farm_v2_terrace.layer_rules r ON r.layer=NEW.layer
   WHERE (m.team_id,m.week_key)=(NEW.team_id,NEW.week_key) AND m.active
    AND m.joined_at<=NEW.occurred_at AND NEW.layer>m.law_fruit_floor
   ORDER BY m.actor_id;
 END IF;

 NEW.receipt:=NEW.receipt||jsonb_build_object('layer_cleared',cleared,'water_gate_open',cleared,'next_layer',upcoming,'buzhou_open',upcoming=13);
 RETURN NEW;
END $$;
-- The earlier break_hit_week_lock trigger runs first (alphabetical).
CREATE TRIGGER spirit_advance_with_hit BEFORE INSERT ON terrace_spirit_qa.hit FOR EACH ROW
 EXECUTE FUNCTION terrace_tap_qa.apply_spirit_progress();

DO $patch$
DECLARE sql text; anchor text; expansion text;
BEGIN
 SELECT pg_get_functiondef('terrace_spirit_qa.apply(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)'::regprocedure) INTO sql;
 anchor:='points int:=0; r jsonb;';
 IF cardinality(string_to_array(sql,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_UNKNOWN_DECLARE_ANCHOR'; END IF;
 sql:=replace(sql,anchor,anchor||' display_owner uuid;');
 anchor:='-- Protect the actor''s personal limit across different teams, not seat numbers.';
 IF cardinality(string_to_array(sql,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_UNKNOWN_LOCK_ANCHOR'; END IF;
 expansion:=$p$
 -- Existing native auto acquires display locks in sorted player order. Take
 -- the same order before the actor/week lock, so final-fruit triggers cannot
 -- invert the lock order against an auto clearing a different team.
 IF EXISTS(SELECT FROM terrace_tap_qa.progress_bridge WHERE team_id=p_team AND week_key=p_week) THEN
  FOR display_owner IN SELECT m.actor_id FROM farm_v2_terrace.members m
   WHERE (m.team_id,m.week_key)=(p_team,p_week) AND m.active AND m.joined_at<=p_at ORDER BY m.actor_id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||display_owner::text,0));
  END LOOP;
 END IF;
 $p$||anchor;
 sql:=replace(sql,anchor,expansion);
 anchor:='INSERT INTO terrace_spirit_qa.hit VALUES(p_team,p_week,p_actor,p_request,c.day_key,p_layer,target,p_source,p_base,p_extra,r);';
 IF cardinality(string_to_array(sql,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_UNKNOWN_HIT_ANCHOR'; END IF;
 expansion:=$p$INSERT INTO terrace_spirit_qa.hit
 (team_id,week_key,actor_id,request_id,day_key,layer,slot,source,base,extra,receipt,occurred_at)
 VALUES(p_team,p_week,p_actor,p_request,c.day_key,p_layer,target,p_source,p_base,p_extra,r,p_at)
 RETURNING receipt INTO r;$p$;
 EXECUTE replace(sql,anchor,expansion);
 SELECT pg_get_functiondef('terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)'::regprocedure) INTO sql;
 anchor:='''assist_remaining'',bonus-assist_used,';
 IF cardinality(string_to_array(sql,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_UNKNOWN_SEAT_ANCHOR'; END IF;
 sql:=replace(sql,anchor,$p$'assist_remaining',CASE WHEN out->>'buzhou_open'='true' THEN 0 ELSE bonus-assist_used END,$p$);
 anchor:='CASE WHEN p_control=''manual'' THEN bonus-assist_used ELSE 0 END';
 IF cardinality(string_to_array(sql,anchor))<>2 THEN RAISE EXCEPTION 'TERRACE_PROGRESS_UNKNOWN_REMAINING_ANCHOR'; END IF;
 EXECUTE replace(sql,anchor,$p$CASE WHEN p_control='manual' AND out->>'buzhou_open' IS DISTINCT FROM 'true' THEN bonus-assist_used ELSE 0 END$p$);
END $patch$;
REVOKE ALL ON FUNCTION terrace_tap_qa.arm_progress_bridge(uuid,date),terrace_tap_qa.apply_spirit_progress()
 FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
