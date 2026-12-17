BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regclass('farm_v2_terrace.law_seat_day') IS NULL OR to_regclass('terrace_tap_qa.receipt') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='terrace_tap_worker_qa' AND NOT(rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_ORDINARY_SEAT_QA_ONLY'; END IF;
END $guard$;
CREATE TABLE terrace_tap_qa.ordinary_seat_mode (
 team_id uuid NOT NULL, week_key date NOT NULL,
 PRIMARY KEY(team_id,week_key), FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs
);
CREATE TABLE terrace_tap_qa.ordinary_seat_receipt (
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,request_id uuid NOT NULL,
 day_key date NOT NULL,seat_no smallint NOT NULL,
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),requested_slot smallint CHECK(requested_slot BETWEEN 1 AND 110),
 control text NOT NULL CHECK(control IN ('manual','auto')),receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(team_id,actor_id,request_id),
 FOREIGN KEY(team_id,actor_id,request_id) REFERENCES terrace_tap_qa.receipt,
 FOREIGN KEY(team_id,week_key,seat_no,day_key) REFERENCES farm_v2_terrace.law_seat_day
);
ALTER TABLE terrace_tap_qa.ordinary_seat_mode ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_tap_qa.ordinary_seat_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.ordinary_seat_mode,terrace_tap_qa.ordinary_seat_receipt FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.arm_ordinary_seat(p_team uuid,p_week date) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 PERFORM FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_mode WHERE team_id=p_team AND week_key=p_week)
 THEN RETURN jsonb_build_object('status','ready'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.tile WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.obstacles o LEFT JOIN terrace_spirit_qa.tile t USING(team_id,week_key,layer,slot)
    WHERE (o.team_id,o.week_key)=(p_team,p_week) AND (t.slot IS NULL OR t.hp<>t.max_hp OR o.damage<>0))
 OR EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=p_team AND week_key=p_week)
 THEN RETURN jsonb_build_object('status','unverified_clean_board'); END IF;
 INSERT INTO terrace_tap_qa.ordinary_seat_mode VALUES(p_team,p_week);
 RETURN jsonb_build_object('status','ready');
END $$;

-- The worker is trusted for actor identity, server clock, and normalized damage.
-- It cannot assert a mark/assist kind, conjure seat quota, or bypass selected-mode eligibility.
CREATE FUNCTION terrace_tap_qa.perform_ordinary_seat(
 p_team uuid,p_week date,p_actor uuid,p_request uuid,p_layer int,p_slot int,p_control text,p_base int,p_extra int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c record; run farm_v2_terrace.week_runs%rowtype; old terrace_tap_qa.ordinary_seat_receipt%rowtype;
 active_seat smallint; stamp_used int; assist_used int; bank int; bonus int; gain int:=0;
 kind text; st jsonb; out jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_actor IS NULL OR p_request IS NULL
 OR p_at IS NULL OR NOT isfinite(p_at) OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12
 OR p_control IS NULL OR p_control NOT IN('manual','auto')
 OR (p_control='manual' AND (p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 110))
 OR (p_control='auto' AND p_slot IS NOT NULL)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 SELECT * INTO old FROM terrace_tap_qa.ordinary_seat_receipt WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request);
 IF FOUND THEN
  IF (old.week_key,old.layer,old.control) IS DISTINCT FROM (p_week,p_layer,p_control) OR old.requested_slot IS DISTINCT FROM p_slot
  THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN old.receipt;
 END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true OR c.week_key IS DISTINCT FROM p_week THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_mode WHERE team_id=p_team AND week_key=p_week)
 THEN RETURN jsonb_build_object('status','mode_unavailable'); END IF;
 IF run.layer=13 THEN RETURN jsonb_build_object('status','buzhou_only'); END IF;
 IF EXISTS(SELECT FROM terrace_tap_qa.receipt WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request))
 OR EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request))
 THEN RETURN jsonb_build_object('status','unlinked_hit'); END IF;
 PERFORM FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 IF p_control='auto' THEN
  PERFORM FROM farm_v2_terrace.auto_hit_entitlement WHERE actor_id=p_actor AND granted_at<=p_at FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
  PERFORM FROM farm_v2_terrace.auto_hit_opt_in WHERE team_id=p_team AND actor_id=p_actor AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 END IF;
 st:=farm_v2_terrace.law_settle_team_at(p_team,p_week,p_at);
 IF st->>'status' IS DISTINCT FROM 'ok' THEN RETURN st; END IF;
 SELECT s.seat_no,coalesce(d.stamp_hits,0),coalesce(d.assist_hits,0),coalesce(d.marks,0)
 INTO active_seat,stamp_used,assist_used,bank
 FROM farm_v2_terrace.law_seats s LEFT JOIN farm_v2_terrace.law_seat_day d
  ON (d.team_id,d.week_key,d.seat_no,d.day_key)=(s.team_id,s.week_key,s.seat_no,c.day_key)
 WHERE s.team_id=p_team AND s.week_key=p_week AND s.occupant=p_actor AND s.occupied_at<=p_at;
 IF active_seat IS NULL THEN RETURN jsonb_build_object('status','seat_unavailable'); END IF;
 bonus:=farm_v2_terrace.law_role_bonus(active_seat);
 IF stamp_used<3 THEN kind:='mark';
 ELSIF p_control='manual' AND assist_used<bonus THEN kind:='assist';
 ELSE RETURN jsonb_build_object('status','daily_limit'); END IF;

 out:=terrace_tap_qa.perform_tap(p_team,p_week,p_actor,p_request,p_layer,p_slot,kind,p_base,p_extra,p_at);
 IF out->>'status' IS DISTINCT FROM 'ok' THEN RETURN out; END IF;
 IF kind='mark' THEN
  stamp_used:=stamp_used+1;
  gain:=farm_v2_terrace.tian_mark_adjust_at(p_actor,p_team,p_week,p_at,1+floor(random()*5)::int);
  IF NOT coalesce(gain BETWEEN 1 AND 5,false) THEN RAISE EXCEPTION 'ORDINARY_MARK_INVALID'; END IF;
 ELSE assist_used:=assist_used+1; END IF;
 INSERT INTO farm_v2_terrace.law_seat_day AS old_day VALUES(p_team,p_week,active_seat,c.day_key,stamp_used,assist_used,bank+gain,p_at)
 ON CONFLICT(team_id,week_key,seat_no,day_key) DO UPDATE SET stamp_hits=EXCLUDED.stamp_hits,assist_hits=EXCLUDED.assist_hits,
   marks=EXCLUDED.marks,attained_at=CASE WHEN kind='mark' THEN EXCLUDED.attained_at ELSE old_day.attained_at END;
 out:=out||jsonb_build_object('kind',kind,'marks',gain,'stamp_remaining',3-stamp_used,'assist_remaining',bonus-assist_used,
  'remaining',3-stamp_used+CASE WHEN p_control='manual' THEN bonus-assist_used ELSE 0 END);
 INSERT INTO terrace_tap_qa.ordinary_seat_receipt(team_id,week_key,actor_id,request_id,day_key,seat_no,layer,requested_slot,control,receipt)
 VALUES(p_team,p_week,p_actor,p_request,c.day_key,active_seat,p_layer,p_slot,p_control,out);
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.arm_ordinary_seat(uuid,date) FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
REVOKE ALL ON FUNCTION terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz) FROM terrace_tap_worker_qa;
GRANT EXECUTE ON FUNCTION terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz) TO terrace_tap_worker_qa;
COMMIT;
