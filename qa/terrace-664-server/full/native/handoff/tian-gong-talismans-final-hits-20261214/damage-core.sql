BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.tian_mark_effects') IS NULL
 OR to_regprocedure('farm_v2_terrace.display_pieces_at(uuid,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TIAN_HIT_APPROVED_SYNTHETIC_ONLY'; END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.hit_log) OR EXISTS(SELECT 1 FROM farm_v2_terrace.week_runs WHERE effective_progress>0)
 THEN RAISE EXCEPTION 'TIAN_HIT_APPROVED_REQUIRES_CLEAN_PROGRESS'; END IF;
END $guard$;
ALTER TABLE farm_v2_terrace.tian_mark_effects DROP CONSTRAINT tian_mark_effects_id_check, DROP CONSTRAINT tian_mark_effects_check;
ALTER TABLE farm_v2_terrace.tian_mark_effects ADD CHECK(id IN('T01','T02','T03','T05')),
 ADD CHECK(remaining BETWEEN 0 AND CASE WHEN id='T03' THEN 1 ELSE 3 END);
DROP INDEX farm_v2_terrace.tian_mark_single_active_proof;
CREATE UNIQUE INDEX tian_hit_effect_single_kind ON farm_v2_terrace.tian_mark_effects(team_id,week_key,actor_id,id)
 WHERE remaining>0;

CREATE TABLE farm_v2_terrace.tian_damage_history(
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,request_id uuid NOT NULL,
 source text NOT NULL CHECK (source IN('hit','T04','T06')),
 layer smallint NOT NULL CHECK (layer BETWEEN 1 AND 12), occurred_at timestamptz NOT NULL,
 damage smallint NOT NULL CHECK(damage BETWEEN 1 AND 3), targets jsonb NOT NULL CHECK(jsonb_typeof(targets)='array'),
 receipt jsonb,PRIMARY KEY(team_id,week_key,actor_id,request_id,source),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX tian_damage_week_team ON farm_v2_terrace.tian_damage_history(week_key,team_id,occurred_at);
ALTER TABLE farm_v2_terrace.tian_damage_history ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION farm_v2_terrace.tian_damage_chance_at(p_percent int,p_roll double precision) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT p_percent BETWEEN 0 AND 100 AND p_roll>=0 AND p_roll<1 AND p_roll<p_percent::double precision/100
$$;
CREATE FUNCTION farm_v2_terrace.tian_damage_roll(p_percent int) RETURNS boolean
LANGUAGE sql VOLATILE STRICT SET search_path='' AS $$
 SELECT farm_v2_terrace.tian_damage_chance_at(p_percent,random())
$$;
CREATE FUNCTION farm_v2_terrace.tian_strike_charge_at(p_actor uuid,p_team uuid,p_week date,p_id text,p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_id NOT IN('T02','T05') THEN RAISE EXCEPTION 'TIAN_WRONG_CHARGE_TYPE'; END IF;
 UPDATE farm_v2_terrace.tian_mark_effects SET remaining=remaining-1
 WHERE actor_id=p_actor AND team_id=p_team AND week_key=p_week AND id=p_id AND remaining>0 AND activated_at<=p_at;
 RETURN FOUND;
END $$;

-- Called only after the team/week is locked and targets/actor are authorized.
CREATE FUNCTION farm_v2_terrace.tian_damage_apply_locked(
 p_team uuid,p_week date,p_actor uuid,p_key uuid,p_layer int,p_source text,p_slots integer[],p_request integer[],p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE j int; actual smallint; total smallint:=0; now_clear boolean; tiles jsonb:='[]'::jsonb;
BEGIN
 IF cardinality(p_slots) IS DISTINCT FROM cardinality(p_request) OR cardinality(p_slots) NOT BETWEEN 1 AND 3
 OR cardinality(p_slots) <> (SELECT count(DISTINCT s) FROM unnest(p_slots) s)
 THEN RAISE EXCEPTION 'TIAN_DAMAGE_TARGET_INVALID'; END IF;
 FOR j IN 1..cardinality(p_slots) LOOP
  IF p_request[j] NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'TIAN_DAMAGE_AMOUNT_INVALID'; END IF;
  SELECT least(p_request[j],capacity-damage) INTO actual FROM farm_v2_terrace.obstacles
  WHERE team_id=p_team AND week_key=p_week AND layer=p_layer AND slot=p_slots[j] AND damage<capacity;
  IF NOT FOUND THEN RAISE EXCEPTION 'TIAN_DAMAGE_TARGET_STALE'; END IF;
  UPDATE farm_v2_terrace.obstacles SET damage=damage+actual WHERE team_id=p_team AND week_key=p_week AND layer=p_layer AND slot=p_slots[j];
  total:=total+actual;
  tiles:=tiles||jsonb_build_array(jsonb_build_object('slot',p_slots[j],'damage',actual));
 END LOOP;
 now_clear:=NOT EXISTS(SELECT 1 FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=p_week AND layer=p_layer AND damage<capacity);
 IF now_clear THEN
  INSERT INTO farm_v2_terrace.layer_clears(team_id,week_key,layer,cleared_at) VALUES(p_team,p_week,p_layer,p_at);
  INSERT INTO farm_v2_terrace.base_fruit_grants(team_id,week_key,layer,actor_id,zhu,bodhi,creation)
  SELECT p_team,p_week,p_layer,m.actor_id,r.zhu,r.bodhi,r.creation
  FROM farm_v2_terrace.members m CROSS JOIN farm_v2_terrace.layer_rules r
  WHERE m.team_id=p_team AND m.week_key=p_week AND m.active AND m.joined_at<=p_at AND r.layer=p_layer AND p_layer>m.law_fruit_floor;
 END IF;
 UPDATE farm_v2_terrace.week_runs SET effective_progress=effective_progress+total,layer=layer+now_clear::int
 WHERE team_id=p_team AND week_key=p_week AND layer=p_layer;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIAN_DAMAGE_LAYER_STALE'; END IF;
 INSERT INTO farm_v2_terrace.tian_damage_history(team_id,week_key,actor_id,request_id,source,layer,occurred_at,damage,targets)
 VALUES(p_team,p_week,p_actor,p_key,p_source,p_layer,p_at,total,tiles);
 RETURN jsonb_build_object('damage',total,'targets',tiles,'layer_cleared',now_clear,'next_layer',p_layer+now_clear::int);
END $$;

CREATE FUNCTION farm_v2_terrace.tian_damage_use_at(p_actor uuid,p_key uuid,p_team uuid,p_id text,p_week date,p_layer int,p_slot int,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; existing farm_v2_terrace.tian_gong_usage%ROWTYPE; state farm_v2_terrace.week_runs%ROWTYPE;
 tile farm_v2_terrace.obstacles%ROWTYPE; status jsonb; recipient uuid; chosen integer[]; requested integer[]; outbox jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_key IS NULL OR p_team IS NULL OR p_id IS NULL OR p_week IS NULL OR p_layer IS NULL OR p_at IS NULL
 OR NOT isfinite(p_at) OR p_id NOT IN('T04','T06') OR (p_id='T04')<>(p_slot IS NOT NULL)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO state FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 IF NOT EXISTS (SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week
   AND actor_id=p_actor AND active AND joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 -- A direct item can close a layer and touch several players' fractional
 -- fruit balances. Pre-acquire all affected actor locks in dispatch order so
 -- simultaneous clears in teams that share members cannot invert the locks.
 FOR recipient IN SELECT m.actor_id FROM farm_v2_terrace.members m
   WHERE m.team_id=p_team AND m.week_key=p_week AND m.active ORDER BY m.actor_id
 LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||recipient::text,0));
 END LOOP;
 PERFORM 1 FROM farm_v2_terrace.members m JOIN farm_v2_terrace.law_seats s
    ON (s.team_id,s.week_key,s.occupant)=(m.team_id,m.week_key,m.actor_id)
 WHERE m.team_id=p_team AND m.week_key=p_week AND m.actor_id=p_actor AND m.active AND m.joined_at<=p_at AND s.occupied_at<=p_at FOR UPDATE OF m;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 SELECT * INTO existing FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_key;
 IF FOUND THEN
  IF existing.team_id<>p_team OR existing.week_key<>p_week OR existing.id<>p_id THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  SELECT receipt INTO outbox FROM farm_v2_terrace.tian_damage_history
   WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND request_id=p_key AND source=p_id AND layer=p_layer;
  IF outbox IS NULL OR (outbox->>'selected_slot')::int IS DISTINCT FROM p_slot THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN outbox;
 END IF;
 IF state.layer<>p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_layer=13 THEN RETURN jsonb_build_object('status','mountain_not_eligible'); END IF;
 status:=farm_v2_terrace.law_settle_team_at(p_team,p_week,p_at);
 IF status->>'status'<>'ok' THEN RETURN status; END IF;
 IF p_id='T04' THEN
  SELECT * INTO tile FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=p_week AND layer=p_layer
    AND slot=p_slot AND material='rock' AND damage<capacity;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','rock_required'); END IF;
  chosen:=ARRAY[p_slot];requested:=ARRAY[(tile.capacity-tile.damage)::integer];
 ELSE
  SELECT array_agg(slot::int ORDER BY slot) INTO chosen FROM (
    SELECT slot FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=p_week AND layer=p_layer AND damage<capacity
    ORDER BY random(),slot LIMIT 3
  ) candidates;
  IF coalesce(cardinality(chosen),0)=0 THEN RETURN jsonb_build_object('status','no_obstacles'); END IF;
  requested:=array_fill(1,ARRAY[cardinality(chosen)]);
 END IF;
 status:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_key,p_team,p_id,p_at);
 IF status->>'status'<>'ok' THEN RETURN status; END IF;
 IF status->>'native_bag_connected' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TIAN_MARK_NATIVE_BAG_REQUIRED'; END IF;
 outbox:=status||farm_v2_terrace.tian_damage_apply_locked(p_team,p_week,p_actor,p_key,p_layer,p_id,chosen,requested,p_at)
    ||jsonb_build_object('marks',0,'selected_slot',p_slot,'effects_enabled',true,'scope','isolated_proof');
 UPDATE farm_v2_terrace.tian_damage_history SET receipt=outbox
 WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND request_id=p_key AND source=p_id;
 RETURN outbox;
END $$;
REVOKE ALL ON farm_v2_terrace.tian_damage_history FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_damage_chance_at(int,double precision),farm_v2_terrace.tian_damage_roll(int),
 farm_v2_terrace.tian_strike_charge_at(uuid,uuid,date,text,timestamptz),
 farm_v2_terrace.tian_damage_apply_locked(uuid,date,uuid,uuid,int,text,integer[],integer[],timestamptz),
 farm_v2_terrace.tian_damage_use_at(uuid,uuid,uuid,text,date,int,int,timestamptz) FROM PUBLIC,anon,authenticated;
