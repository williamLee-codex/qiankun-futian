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
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_mark_activate_at(
 p_actor uuid,p_request uuid,p_team uuid,p_id text,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; prior farm_v2_terrace.tian_mark_effects%ROWTYPE; active_id text; active_layer smallint; n smallint; reply jsonb; settled jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   OR p_id IS NULL OR p_id NOT IN('T01','T02','T03','T05') THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- Same lock order as the debit contract: team, actor ledger, then membership.
 SELECT layer INTO active_layer FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.tian_mark_effects WHERE actor_id=p_actor AND activation_id=p_request;
 IF FOUND THEN
    IF prior.team_id=p_team AND prior.week_key=p_week AND prior.id=p_id THEN RETURN prior.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
 END IF;
 -- A debit-only receipt is not an authorization to activate another operation.
 IF active_layer=13 AND p_id='T05' THEN RETURN jsonb_build_object('status','buzhou_talisman_unavailable'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members m JOIN farm_v2_terrace.law_seats s
    ON (s.team_id,s.week_key,s.occupant)=(m.team_id,m.week_key,m.actor_id)
 WHERE m.actor_id=p_actor AND m.team_id=p_team AND m.week_key=p_week AND m.active AND m.joined_at<=p_at AND s.occupied_at<=p_at
 FOR UPDATE OF m;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 settled:=farm_v2_terrace.law_settle_team_at(p_team,p_week,p_at);
 IF settled->>'status'<>'ok' THEN RETURN settled; END IF;
 SELECT id INTO active_id FROM farm_v2_terrace.tian_mark_effects
 WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND id=p_id AND remaining>0 FOR UPDATE;
 IF FOUND THEN
   RETURN jsonb_build_object('status',CASE WHEN active_id=p_id THEN 'active' ELSE 'interaction_unconfirmed' END);
 END IF;
 reply:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_request,p_team,p_id,p_at);
 IF reply->>'status'<>'ok' THEN RETURN reply; END IF;
 IF reply->>'native_bag_connected' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TIAN_MARK_NATIVE_BAG_REQUIRED'; END IF;
 n:=CASE WHEN p_id='T03' THEN 1 ELSE 3 END;
 reply:=reply||jsonb_build_object('remaining',n,'effects_enabled',true,'scope','isolated_proof');
 INSERT INTO farm_v2_terrace.tian_mark_effects VALUES(p_actor,p_request,p_team,p_week,p_id,n,p_at,reply);
 RETURN reply;
END $$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_mark_adjust_at(p_actor uuid,p_team uuid,p_week date,p_at timestamptz,p_roll integer)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE e farm_v2_terrace.tian_mark_effects%ROWTYPE;
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR p_roll IS NULL OR p_roll NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'TIAN_MARK_AUTHORITY_UNAVAILABLE'; END IF;
 SELECT * INTO e FROM farm_v2_terrace.tian_mark_effects
 WHERE actor_id=p_actor AND team_id=p_team AND week_key=p_week AND activated_at<=p_at AND remaining>0 AND id IN('T01','T03')
 ORDER BY (id='T03') DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN p_roll; END IF;
 UPDATE farm_v2_terrace.tian_mark_effects SET remaining=remaining-1 WHERE actor_id=e.actor_id AND activation_id=e.activation_id;
 RETURN CASE WHEN e.id='T03' THEN 5 ELSE greatest(p_roll,3) END;
END $$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.hit_at(p_team uuid,p_actor uuid,p_key uuid,p_layer integer,p_slot integer,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 clock_row record; day_id date; week_id date; run farm_v2_terrace.week_runs%ROWTYPE;
 old_hit farm_v2_terrace.hit_log%ROWTYPE; tile farm_v2_terrace.obstacles%ROWTYPE;
 v_seat smallint; bank int; stamp_used int; assist_used int; grant_marks integer:=0;
 mode text; st jsonb; left_stamp int; left_assist int; dealt smallint:=0; complete boolean:=false;
 response jsonb; resolved jsonb; primary_dealt int:=0; bonus_dealt int:=0; t02 boolean; t05 boolean; ding boolean; bonus_strike boolean:=false;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_key IS NULL OR p_layer IS NULL OR p_slot IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO clock_row FROM farm_v2_terrace.clock_at(p_at);
 IF NOT clock_row.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 day_id:=clock_row.day_key;
 week_id:=clock_row.week_key;
 SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=week_id FOR UPDATE;
 IF NOT FOUND OR NOT run.sealed THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=week_id AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT * INTO old_hit FROM farm_v2_terrace.hit_log WHERE team_id=p_team AND actor_id=p_actor AND request_id=p_key;
 IF FOUND THEN
    IF old_hit.layer=p_layer AND old_hit.slot=p_slot THEN RETURN old_hit.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
 END IF;
 st:=farm_v2_terrace.law_settle_team_at(p_team,week_id,p_at);
 IF st->>'status'<>'ok' THEN RETURN st; END IF;
 SELECT seat_no INTO v_seat FROM farm_v2_terrace.law_seats WHERE team_id=p_team AND week_key=week_id AND occupant=p_actor AND occupied_at<=p_at;
 IF v_seat IS NULL THEN RETURN jsonb_build_object('status','seat_unavailable'); END IF;
 IF p_layer<>run.layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_layer=13 AND p_slot<>1 THEN RETURN jsonb_build_object('status','unknown_slot'); END IF;
 IF p_layer < 13 THEN
   SELECT * INTO tile FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=week_id AND layer=p_layer AND slot=p_slot;
   IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_slot'); END IF;
   IF tile.damage=tile.capacity THEN RETURN jsonb_build_object('status','already_clear'); END IF;
 END IF;
 SELECT stamp_hits,assist_hits,marks INTO stamp_used,assist_used,bank FROM farm_v2_terrace.law_seat_day
 WHERE team_id=p_team AND week_key=week_id AND seat_no=v_seat AND day_key=day_id;
 stamp_used:=coalesce(stamp_used,0); assist_used:=coalesce(assist_used,0);
 IF stamp_used<3 THEN
    mode:='mark'; grant_marks:=farm_v2_terrace.tian_mark_adjust_at(p_actor,p_team,week_id,p_at,1+floor(random()*5)::int); stamp_used:=stamp_used+1;
 ELSIF p_layer<13 AND assist_used<farm_v2_terrace.law_role_bonus(v_seat) THEN
    mode:='assist'; assist_used:=assist_used+1;
 ELSE
    RETURN jsonb_build_object('status','daily_limit');
 END IF;
 INSERT INTO farm_v2_terrace.law_seat_day AS d VALUES(p_team,week_id,v_seat,day_id,stamp_used,assist_used,coalesce(bank,0)+grant_marks,p_at)
 ON CONFLICT(team_id,week_key,seat_no,day_key) DO UPDATE SET stamp_hits=excluded.stamp_hits,assist_hits=excluded.assist_hits,
   marks=excluded.marks,attained_at=CASE WHEN mode='mark' THEN p_at ELSE d.attained_at END;
 left_stamp:=3-stamp_used;
 left_assist:=CASE WHEN p_layer+complete::int=13 THEN 0 ELSE farm_v2_terrace.law_role_bonus(v_seat)-assist_used END;
 IF p_layer < 13 THEN
   t02:=CASE WHEN mode='mark' THEN farm_v2_terrace.tian_strike_charge_at(p_actor,p_team,week_id,'T02',p_at) ELSE false END;
   t05:=farm_v2_terrace.tian_strike_charge_at(p_actor,p_team,week_id,'T05',p_at);
   ding:=coalesce('05'=ANY(farm_v2_terrace.display_pieces_at(p_actor,p_at)),false);
   -- Each effect rolls independently; the primary impact is at most double.
   IF t05 THEN t05:=farm_v2_terrace.tian_damage_roll(30); END IF;
   IF ding THEN ding:=farm_v2_terrace.tian_damage_roll(10); END IF;
   primary_dealt:=least(tile.capacity-tile.damage,CASE WHEN t05 OR ding THEN 2 ELSE 1 END);
   IF t02 AND farm_v2_terrace.tian_damage_roll(50) AND tile.capacity-tile.damage>primary_dealt THEN bonus_dealt:=1; bonus_strike:=true; END IF;
   resolved:=farm_v2_terrace.tian_damage_apply_locked(p_team,week_id,p_actor,p_key,p_layer,'hit',ARRAY[p_slot],ARRAY[primary_dealt+bonus_dealt],p_at);
   dealt:=(resolved->>'damage')::smallint;
   complete:=(resolved->>'layer_cleared')::boolean;
 ELSE
   -- The immortal stone is the same target; a second tap is not damage,
   -- an additional mark, a turn from the seat, or a natural interaction.
   t02:=farm_v2_terrace.tian_strike_charge_at(p_actor,p_team,week_id,'T02',p_at);
   IF t02 THEN bonus_strike:=farm_v2_terrace.tian_damage_roll(50); END IF;
 END IF;
 response:=jsonb_build_object('status','ok','week_key',week_id,'layer',p_layer,'buzhou',p_layer=13,
   'scene',CASE WHEN p_layer=13 THEN NULL ELSE run.scenes[p_layer] END,'slot',p_slot,'marks',grant_marks,
    'damage',dealt,'primary_damage',primary_dealt,'bonus_damage',bonus_dealt,'bonus_strike',bonus_strike,'kind',mode,'stamp_remaining',left_stamp,'assist_remaining',CASE WHEN p_layer+complete::int=13 THEN 0 ELSE left_assist END,
   'remaining',left_stamp+CASE WHEN p_layer+complete::int=13 THEN 0 ELSE left_assist END,
   'layer_cleared',complete,'next_layer',p_layer+complete::int,
   'fruit_notice',CASE WHEN complete THEN farm_v2_terrace.law_fruit_denial(p_team,week_id,p_actor,p_layer) END);
 INSERT INTO farm_v2_terrace.hit_log(team_id,week_key,actor_id,request_id,day_key,layer,slot,occurred_at,marks,receipt,seat_no,kind)
 VALUES (p_team,week_id,p_actor,p_key,day_id,p_layer,p_slot,p_at,grant_marks,response,v_seat,mode);
 RETURN response;
END $$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.terrace_rank_basis_at(p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE start_at timestamptz; cutoff_at timestamptz; basis jsonb;
BEGIN
 IF NOT farm_v2_terrace.terrace_rank_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 start_at:=(p_week+time '08:00') AT TIME ZONE 'Asia/Taipei';
 cutoff_at:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF EXISTS (SELECT 1 FROM farm_v2_terrace.members m WHERE m.week_key=p_week AND m.joined_at<=p_at
            GROUP BY m.actor_id HAVING count(*)>3)
 OR EXISTS (
  SELECT 1 FROM farm_v2_terrace.hit_log h WHERE h.week_key=p_week AND h.occurred_at<=p_at
  AND (h.occurred_at<start_at OR h.occurred_at>=cutoff_at
   OR h.receipt->>'status' IS DISTINCT FROM 'ok'
   OR jsonb_typeof(h.receipt->'marks') IS DISTINCT FROM 'number'
   OR h.receipt->>'marks' IS DISTINCT FROM h.marks::text
   OR h.receipt->>'kind' IS DISTINCT FROM h.kind
   OR (h.kind='assist' AND (h.marks<>0 OR h.layer=13))
   OR h.receipt->>'layer' IS DISTINCT FROM h.layer::text
   OR h.receipt->>'slot' IS DISTINCT FROM h.slot::text
   OR jsonb_typeof(h.receipt->'damage') IS DISTINCT FROM 'number'
   OR (h.layer=13 AND h.receipt->>'damage' IS DISTINCT FROM '0')
   OR (h.layer<13 AND NOT EXISTS(
      SELECT 1 FROM farm_v2_terrace.tian_damage_history d
      WHERE d.team_id=h.team_id AND d.week_key=h.week_key AND d.actor_id=h.actor_id
        AND d.request_id=h.request_id AND d.layer=h.layer AND d.source='hit' AND d.occurred_at=h.occurred_at
        AND h.receipt->>'damage'=d.damage::text
        AND d.targets=jsonb_build_array(jsonb_build_object('slot',h.slot,'damage',d.damage))))
   OR (h.layer=13 AND h.slot<>1))
 ) THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;
 IF EXISTS (
   SELECT 1 FROM farm_v2_terrace.week_runs w
   LEFT JOIN LATERAL (SELECT coalesce(sum(h.damage),0) n FROM farm_v2_terrace.tian_damage_history h
     WHERE h.team_id=w.team_id AND h.week_key=w.week_key AND h.occurred_at>=start_at AND h.occurred_at<cutoff_at AND h.occurred_at<=p_at) s ON true
   WHERE w.week_key=p_week AND w.sealed AND (w.effective_progress<>s.n OR s.n>735)
 ) OR EXISTS(
  SELECT 1 FROM farm_v2_terrace.tian_damage_history d WHERE d.week_key=p_week AND d.occurred_at<=p_at
   AND (d.occurred_at<start_at OR d.occurred_at>=cutoff_at OR CASE WHEN d.source='hit' THEN NOT EXISTS(
    SELECT 1 FROM farm_v2_terrace.hit_log h WHERE h.team_id=d.team_id AND h.week_key=d.week_key AND h.actor_id=d.actor_id
    AND h.request_id=d.request_id AND h.layer=d.layer AND h.receipt->>'damage'=d.damage::text)
    ELSE NOT EXISTS (SELECT 1 FROM farm_v2_terrace.tian_gong_usage u WHERE u.actor_id=d.actor_id AND u.request_id=d.request_id
     AND u.week_key=d.week_key AND u.team_id=d.team_id AND u.id=d.source AND u.used_at=d.occurred_at) END)
 ) THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;
 IF EXISTS (SELECT 1 FROM farm_v2_terrace.law_clock WHERE week_key=p_week AND last_action>p_at)
 THEN RETURN jsonb_build_object('status','basis_incomplete'); END IF;
 PERFORM farm_v2_terrace.law_advance_week_at(p_week,p_at);
 WITH credits AS (
   SELECT h.* FROM farm_v2_terrace.tian_damage_history h JOIN farm_v2_terrace.week_runs w USING(team_id,week_key)
   WHERE h.week_key=p_week AND w.sealed AND h.occurred_at>=start_at AND h.occurred_at<cutoff_at AND h.occurred_at<=p_at
 ), membership AS (
   SELECT m.* FROM farm_v2_terrace.members m WHERE m.week_key=p_week AND m.joined_at<cutoff_at AND m.joined_at<=p_at
 ), mine_lookup AS (
   SELECT actor_id,jsonb_agg(team_id ORDER BY team_id) team_ids FROM membership GROUP BY actor_id
 ), team_data AS (
   SELECT w.team_id,p.name,p.badge,member_count.n AS member_count,course.score,course.attained_at
   FROM farm_v2_terrace.week_runs w LEFT JOIN farm_v2_terrace.hud_team_fixture_profiles p USING(team_id,week_key)
   CROSS JOIN LATERAL(SELECT count(*) n FROM membership m WHERE m.team_id=w.team_id AND m.active) member_count
   CROSS JOIN LATERAL(SELECT coalesce(sum(c.damage),0) score,max(c.occurred_at) attained_at FROM credits c WHERE c.team_id=w.team_id AND c.layer BETWEEN 1 AND 12) course
   WHERE w.week_key=p_week AND w.sealed
 ), team_ranks AS (
   SELECT rank() OVER(ORDER BY score DESC,attained_at ASC NULLS LAST) place,t.*,NULL::text reward FROM team_data t
 ), individual_data AS (
   SELECT l.actor_id AS player_id,profile.nickname,profile.avatar_key,(scores.v->>'total')::int score,
     (scores.v->>'settled')::int settled_marks,(scores.v->>'today')::int today_marks,
     (scores.v->>'attained_at')::timestamptz attained_at,jsonb_array_length(l.team_ids) team_count
   FROM mine_lookup l
   LEFT JOIN farm_v2_terrace.rank_actor_fixture_profiles profile USING(actor_id)
   CROSS JOIN LATERAL (SELECT farm_v2_terrace.law_mark_score_at(p_week,l.actor_id,p_at) v) scores
   WHERE (scores.v->>'total')::int>0
 ), individual_ranks AS (
   SELECT rank() OVER(ORDER BY score DESC,attained_at ASC NULLS LAST) place,t.*,NULL::text reward FROM individual_data t
 )
 SELECT jsonb_build_object('status','ok','team',coalesce((SELECT jsonb_agg(t ORDER BY place,team_id) FROM team_ranks t),'[]'::jsonb),
 'personal',coalesce((SELECT jsonb_agg(t ORDER BY place,player_id) FROM individual_ranks t),'[]'::jsonb),
 'own_team_ids',coalesce((SELECT jsonb_object_agg(actor_id,team_ids) FROM mine_lookup),'{}'::jsonb),
 'pending_events',(SELECT count(*) FROM farm_v2_terrace.event_interactions e WHERE e.week_key=p_week
    AND e.occurred_at>=start_at AND e.occurred_at<cutoff_at AND e.occurred_at<=p_at AND e.receipt->>'status'='pending')) INTO basis;
 RETURN basis;
END $$;
COMMIT;
