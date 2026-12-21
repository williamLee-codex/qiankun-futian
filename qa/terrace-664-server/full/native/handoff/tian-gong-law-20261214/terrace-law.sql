-- Local PostgreSQL proof only. Not a production migration or an authenticated API.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.week_runs') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('farm_v2_terrace','public','pg_catalog','information_schema')
             AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_LAW_CLEAN_SYNTHETIC_ONLY'; END IF;
 IF EXISTS (SELECT 1 FROM farm_v2_terrace.members) OR EXISTS (SELECT 1 FROM farm_v2_terrace.hit_log)
 THEN RAISE EXCEPTION 'TERRACE_LAW_NO_LEGACY_MAPPING'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.law_role_bonus(p_seat integer) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT CASE WHEN p_seat=1 THEN 3 WHEN p_seat BETWEEN 2 AND 3 THEN 2 WHEN p_seat BETWEEN 4 AND 6 THEN 1
             WHEN p_seat BETWEEN 7 AND 55 THEN 0 END
$$;

-- 1 captain, 2 vice, 3 foreman, and up to 49 general seats if no optional officers are appointed.
-- Capacity is 50 concurrent occupants (captain etc. included), not 55.
CREATE TABLE farm_v2_terrace.law_seats(
 team_id uuid NOT NULL, week_key date NOT NULL, seat_no smallint NOT NULL CHECK(seat_no BETWEEN 1 AND 55),
 occupant uuid, occupied_at timestamptz,
 CHECK((occupant IS NULL AND occupied_at IS NULL) OR (occupant IS NOT NULL AND occupied_at IS NOT NULL AND isfinite(occupied_at))),
 PRIMARY KEY(team_id,week_key,seat_no),
 UNIQUE(team_id,week_key,occupant) DEFERRABLE INITIALLY IMMEDIATE,
 FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs,
 FOREIGN KEY(team_id,week_key,occupant) REFERENCES farm_v2_terrace.members
);
CREATE TABLE farm_v2_terrace.law_clock(
 team_id uuid NOT NULL,week_key date NOT NULL,through_day date NOT NULL,
 last_action timestamptz NOT NULL CHECK(isfinite(last_action)),
 PRIMARY KEY(team_id,week_key), FOREIGN KEY(team_id,week_key) REFERENCES farm_v2_terrace.week_runs,
 CHECK(through_day BETWEEN week_key AND week_key+7)
);
CREATE TABLE farm_v2_terrace.law_seat_day(
 team_id uuid NOT NULL, week_key date NOT NULL,seat_no smallint NOT NULL,day_key date NOT NULL,
 stamp_hits smallint NOT NULL DEFAULT 0 CHECK(stamp_hits BETWEEN 0 AND 3),
 assist_hits smallint NOT NULL DEFAULT 0 CHECK(assist_hits BETWEEN 0 AND farm_v2_terrace.law_role_bonus(seat_no)),
 marks smallint NOT NULL DEFAULT 0 CHECK(marks>=stamp_hits AND marks<=stamp_hits*5),
 attained_at timestamptz NOT NULL CHECK(isfinite(attained_at)),
 PRIMARY KEY(team_id,week_key,seat_no,day_key),
 FOREIGN KEY(team_id,week_key,seat_no) REFERENCES farm_v2_terrace.law_seats,
 CHECK(day_key>=week_key AND day_key<week_key+7)
);
CREATE TABLE farm_v2_terrace.law_mark_close(
 team_id uuid NOT NULL, week_key date NOT NULL,seat_no smallint NOT NULL,day_key date NOT NULL,
 beneficiary uuid,marks smallint NOT NULL CHECK(marks BETWEEN 1 AND 15), attained_at timestamptz NOT NULL CHECK(isfinite(attained_at)),
 settled_at timestamptz NOT NULL CHECK(isfinite(settled_at)),
 PRIMARY KEY(team_id,week_key,seat_no,day_key),
 FOREIGN KEY(team_id,week_key,seat_no,day_key) REFERENCES farm_v2_terrace.law_seat_day,
 FOREIGN KEY(team_id,week_key,beneficiary) REFERENCES farm_v2_terrace.members
);
CREATE INDEX terrace_law_marks_beneficiary ON farm_v2_terrace.law_mark_close(week_key,beneficiary,day_key);
CREATE TABLE farm_v2_terrace.law_fruit_departures(
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,left_at timestamptz NOT NULL CHECK(isfinite(left_at)),
 highest_layer smallint NOT NULL CHECK(highest_layer BETWEEN 0 AND 12),
 PRIMARY KEY(team_id,week_key,actor_id), FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX terrace_law_departure_actor ON farm_v2_terrace.law_fruit_departures(week_key,actor_id);
ALTER TABLE farm_v2_terrace.members ADD COLUMN law_fruit_floor smallint NOT NULL DEFAULT 0 CHECK(law_fruit_floor BETWEEN 0 AND 12);
ALTER TABLE farm_v2_terrace.hit_log
 DROP CONSTRAINT hit_log_marks_check,
 ADD COLUMN seat_no smallint NOT NULL,
 ADD COLUMN kind text NOT NULL CHECK(kind IN ('mark','assist')),
 ADD FOREIGN KEY(team_id,week_key,seat_no,day_key) REFERENCES farm_v2_terrace.law_seat_day,
 ADD CHECK((kind='mark' AND marks BETWEEN 1 AND 5) OR (kind='assist' AND marks=0 AND layer<13));
ALTER TABLE farm_v2_terrace.law_seats ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.law_clock ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.law_seat_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.law_mark_close ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.law_fruit_departures ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION farm_v2_terrace.law_settle_team_at(p_team uuid,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE p_until date; old farm_v2_terrace.law_clock%ROWTYPE;
BEGIN
 IF p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_team_week'); END IF;
 p_until:=least(p_week+7,greatest(p_week,((p_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date));
 INSERT INTO farm_v2_terrace.law_clock VALUES(p_team,p_week,p_week,p_at) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT old FROM farm_v2_terrace.law_clock WHERE team_id=p_team AND week_key=p_week;
 IF p_at<old.last_action THEN RETURN jsonb_build_object('status','stale_clock'); END IF;
 -- Called under the same team lock BEFORE any occupant or quota mutation. This
 -- makes the recipient at each 05:00 exact even if the scheduled job runs late.
 INSERT INTO farm_v2_terrace.law_mark_close
 SELECT d.team_id,d.week_key,d.seat_no,d.day_key,s.occupant,d.marks,greatest(s.occupied_at,d.attained_at),
       ((d.day_key+1)+time '05:00') AT TIME ZONE 'Asia/Taipei'
 FROM farm_v2_terrace.law_seat_day d JOIN farm_v2_terrace.law_seats s USING(team_id,week_key,seat_no)
 WHERE d.team_id=p_team AND d.week_key=p_week AND d.day_key>=old.through_day AND d.day_key<p_until AND d.marks>0
 ON CONFLICT DO NOTHING;
 -- NULL beneficiary is deliberately held without score or destruction. A future
 -- approved policy may resolve those rows; next-day occupants do not receive them.
 UPDATE farm_v2_terrace.law_clock SET through_day=p_until,last_action=p_at WHERE team_id=p_team AND week_key=p_week;
 RETURN jsonb_build_object('status','ok','through_day',p_until);
END $$;

-- Shared lock namespace with the earlier invitation/search/random matching contract.
CREATE FUNCTION farm_v2_terrace.law_join_at(p_team uuid,p_actor uuid,p_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; v_seat smallint; floor_hit smallint; st text;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN 'invalid_input'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN 'weekly_closed'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||(c.week_key-date '2000-01-01')::text,0));
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=c.week_key FOR UPDATE;
 IF NOT FOUND THEN RETURN 'unknown_team_week'; END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor) THEN RETURN 'already_joined'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.members WHERE week_key=c.week_key AND actor_id=p_actor)>=3 THEN RETURN 'weekly_team_limit'; END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=c.week_key AND active)>=50 THEN RETURN 'team_full'; END IF;
 st:=farm_v2_terrace.law_settle_team_at(p_team,c.week_key,p_at)->>'status';
 IF st<>'ok' THEN RETURN st; END IF;
 SELECT n INTO v_seat FROM generate_series(7,55) n
 WHERE NOT EXISTS(SELECT 1 FROM farm_v2_terrace.law_seats s WHERE s.team_id=p_team AND s.week_key=c.week_key AND s.seat_no=n AND s.occupant IS NOT NULL)
 ORDER BY n LIMIT 1;
 IF v_seat IS NULL THEN RETURN 'general_seats_full'; END IF;
 SELECT coalesce(max(highest_layer),0) INTO floor_hit FROM farm_v2_terrace.law_fruit_departures
 WHERE actor_id=p_actor AND week_key=c.week_key AND left_at<=p_at;
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at,law_fruit_floor)
 VALUES(p_team,c.week_key,p_actor,p_at,floor_hit);
 INSERT INTO farm_v2_terrace.law_seats VALUES(p_team,c.week_key,v_seat,p_actor,p_at)
 ON CONFLICT(team_id,week_key,seat_no) DO UPDATE SET occupant=excluded.occupant,occupied_at=excluded.occupied_at;
 RETURN 'ok';
END $$;

CREATE FUNCTION farm_v2_terrace.law_leave_at(p_team uuid,p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; v_seat smallint; st jsonb;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||(c.week_key-date '2000-01-01')::text,0));
 st:=farm_v2_terrace.law_settle_team_at(p_team,c.week_key,p_at);
 IF st->>'status'<>'ok' THEN RETURN st; END IF;
 SELECT seat_no INTO v_seat FROM farm_v2_terrace.law_seats WHERE team_id=p_team AND week_key=c.week_key AND occupant=p_actor;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 UPDATE farm_v2_terrace.law_seats SET occupant=NULL,occupied_at=NULL WHERE team_id=p_team AND week_key=c.week_key AND seat_no=v_seat;
 UPDATE farm_v2_terrace.members SET active=false WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_LAW_SEAT_MEMBERSHIP_MISMATCH'; END IF;
 INSERT INTO farm_v2_terrace.law_fruit_departures
 SELECT p_team,c.week_key,p_actor,p_at,coalesce(max(layer),0) FROM farm_v2_terrace.base_fruit_grants
 WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor;
 RETURN jsonb_build_object('status','ok','notice','受天工法則影響，今日於此席位取得的天工印記不得帶走，將由繼任仙友承繼。');
END $$;

-- Private primitive: a role service must authorize the assignment/succession first.
-- Both expected occupants are required to prevent a stale control overwriting new roles.
CREATE FUNCTION farm_v2_terrace.law_swap_at(p_team uuid,p_left integer,p_right integer,p_expected_left uuid,p_expected_right uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; a uuid; b uuid; st jsonb;
BEGIN
 IF p_team IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_left IS NULL OR p_right IS NULL OR p_left=p_right
    OR p_left NOT BETWEEN 1 AND 55 OR p_right NOT BETWEEN 1 AND 55 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 st:=farm_v2_terrace.law_settle_team_at(p_team,c.week_key,p_at);
 IF st->>'status'<>'ok' THEN RETURN st; END IF;
 SELECT occupant INTO a FROM farm_v2_terrace.law_seats WHERE team_id=p_team AND week_key=c.week_key AND seat_no=p_left;
 SELECT occupant INTO b FROM farm_v2_terrace.law_seats WHERE team_id=p_team AND week_key=c.week_key AND seat_no=p_right;
 IF a IS DISTINCT FROM p_expected_left OR b IS DISTINCT FROM p_expected_right OR (a IS NULL AND b IS NULL)
 THEN RETURN jsonb_build_object('status','seat_changed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=c.week_key AND active AND actor_id IN(a,b))
    <> ((a IS NOT NULL)::int+(b IS NOT NULL)::int) THEN RETURN jsonb_build_object('status','not_member'); END IF;
 INSERT INTO farm_v2_terrace.law_seats VALUES(p_team,c.week_key,p_left,NULL,NULL),(p_team,c.week_key,p_right,NULL,NULL)
 ON CONFLICT(team_id,week_key,seat_no) DO NOTHING;
 UPDATE farm_v2_terrace.law_seats SET occupant=CASE WHEN seat_no=p_left THEN b ELSE a END,
 occupied_at=CASE WHEN (CASE WHEN seat_no=p_left THEN b ELSE a END) IS NULL THEN NULL ELSE p_at END
 WHERE team_id=p_team AND week_key=c.week_key AND seat_no IN(p_left,p_right);
 RETURN jsonb_build_object('status','ok','notice','受天工法則影響，今日於此席位取得的天工印記不得帶走，將由繼任仙友承繼。');
END $$;

CREATE FUNCTION farm_v2_terrace.law_fruit_denial(p_team uuid,p_week date,p_actor uuid,p_layer integer)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT '受天工法則影響，您本週已領取此層級或更高層級的仙果，無法再次領取。'::text
 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND p_layer BETWEEN 1 AND law_fruit_floor
$$;

CREATE FUNCTION farm_v2_terrace.law_mark_score_at(p_week date,p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH c AS (SELECT * FROM farm_v2_terrace.clock_at(p_at)), vals AS (
   SELECT coalesce(sum(m.marks),0) pts,max(m.attained_at) attained FROM farm_v2_terrace.law_mark_close m,c
   WHERE m.week_key=p_week AND m.beneficiary=p_actor AND m.settled_at<=p_at
 ), open_marks AS (
   SELECT coalesce(sum(q.marks),0) pts,max(greatest(q.attained_at,s.occupied_at)) attained
   FROM farm_v2_terrace.law_seat_day q JOIN farm_v2_terrace.law_seats s USING(team_id,week_key,seat_no),c
   WHERE q.week_key=p_week AND q.week_key=c.week_key AND q.day_key=c.day_key AND s.occupant=p_actor
      AND q.attained_at<=p_at AND s.occupied_at<=p_at
 )
 SELECT jsonb_build_object('settled',v.pts,'today',o.pts,'total',v.pts+o.pts,'attained_at',greatest(v.attained,o.attained))
 FROM vals v CROSS JOIN open_marks o
$$;

-- Scheduler/read fallback. Lock only teams not yet closed for the requested boundary.
CREATE FUNCTION farm_v2_terrace.law_advance_week_at(p_week date,p_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE upto date; item record; answer text;
BEGIN
 IF p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN; END IF;
 upto:=least(p_week+7,((p_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date);
 IF upto<=p_week THEN RETURN; END IF;
 FOR item IN SELECT w.team_id FROM farm_v2_terrace.week_runs w LEFT JOIN farm_v2_terrace.law_clock c USING(team_id,week_key)
 WHERE w.week_key=p_week AND w.sealed AND coalesce(c.through_day,p_week)<upto
 ORDER BY w.team_id FOR UPDATE OF w LOOP
   -- Another connection may have closed the day while this one waited.
   IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.law_clock c
     WHERE c.team_id=item.team_id AND c.week_key=p_week AND c.through_day>=upto) THEN
     answer:=farm_v2_terrace.law_settle_team_at(item.team_id,p_week,(upto+time '05:00') AT TIME ZONE 'Asia/Taipei')->>'status';
     IF answer<>'ok' THEN RAISE EXCEPTION 'TERRACE_LAW_CLOSE_UNAVAILABLE'; END IF;
   END IF;
 END LOOP;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace FROM PUBLIC,anon,authenticated;
COMMIT;
