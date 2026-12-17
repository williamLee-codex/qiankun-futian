-- Approved Tian Gong law: before 05:00 marks belong to the specific seat;
-- at 05:00 freeze them to its occupant, or discard if the seat is vacant.
-- This does not change break scores or attach to a public writer or scheduler.
BEGIN;
CREATE TABLE farm_v2_terrace.native_seat_mark_entries_v1 (
 actor_id uuid NOT NULL, request_key text NOT NULL, week date NOT NULL, team_id uuid NOT NULL,
 seat_no smallint NOT NULL CHECK(seat_no BETWEEN 1 AND 50), day date NOT NULL CHECK(day>=week AND day<week+7),
 marks integer NOT NULL CHECK(marks>0 AND marks<=1000),
 earned_at timestamptz NOT NULL CHECK(isfinite(earned_at)),
 beneficiary_at_award uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('tap','personal_event','team_event')),
 PRIMARY KEY(actor_id,request_key,seat_no),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1,
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE INDEX native_seat_mark_day_entries_v1 ON farm_v2_terrace.native_seat_mark_entries_v1 (week,team_id,day,seat_no);
CREATE UNIQUE INDEX native_seat_mark_single_personal_receipt_v1 ON farm_v2_terrace.native_seat_mark_entries_v1 (actor_id,request_key)
 WHERE source_kind<>'team_event';
CREATE UNIQUE INDEX native_event_mark_team_daily_recipient_v1 ON farm_v2_terrace.native_seat_mark_entries_v1 (week,team_id,day,beneficiary_at_award)
 WHERE source_kind='team_event';
CREATE TABLE farm_v2_terrace.native_seat_mark_closures_v1 (
 week date NOT NULL, team_id uuid NOT NULL, day date NOT NULL CHECK(day>=week AND day<week+7),
 seat_no smallint NOT NULL CHECK(seat_no BETWEEN 1 AND 50),
 recipient uuid, marks bigint NOT NULL CHECK(marks>0), cutoff_at timestamptz NOT NULL,
 PRIMARY KEY(week,team_id,day,seat_no),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 CHECK(cutoff_at=((day+1)+time '05:00') AT TIME ZONE 'Asia/Taipei')
);
CREATE INDEX native_seat_mark_recipient_closures_v1 ON farm_v2_terrace.native_seat_mark_closures_v1 (week,team_id,recipient);
ALTER TABLE farm_v2_terrace.native_seat_mark_entries_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_seat_mark_closures_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_seat_mark_entries_v1,farm_v2_terrace.native_seat_mark_closures_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_seat_mark_entries_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_seat_mark_entries_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER native_seat_mark_closures_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_seat_mark_closures_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

-- Only a same-transaction, already verified primary tap/Gonggong receipt can
-- credit these marks. Other event sources need their own verified recipient path.
CREATE FUNCTION farm_v2_terrace.record_native_seat_marks_v1(p_actor uuid,p_key text,p_at timestamptz)
RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $marks$
DECLARE e farm_v2_terrace.native_seat_mark_entries_v1%ROWTYPE; m record; c record; s smallint; amount integer;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_at IS NULL OR NOT isfinite(p_at)
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_SCOPE_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO e FROM farm_v2_terrace.native_seat_mark_entries_v1 WHERE (actor_id,request_key)=(p_actor,p_key) AND source_kind='tap';
 IF FOUND THEN
  IF e.earned_at IS DISTINCT FROM p_at THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_REPLAY_MISMATCH'; END IF;
  RETURN e.marks;
 END IF;
 SELECT r.week,r.team_id,r.receipt,r.xmin AS source_xid INTO m FROM farm_v2_terrace.mutation_receipts_v1 r
 WHERE (r.actor_id,r.request_key)=(p_actor,p_key) AND r.operation IN ('tap','gonggong') AND r.receipt->>'status'='ok';
 IF NOT FOUND OR m.source_xid IS DISTINCT FROM pg_current_xact_id()::xid
 OR jsonb_typeof(m.receipt->'marks') IS DISTINCT FROM 'number' OR (m.receipt->>'marks') !~ '^(0|[1-9][0-9]{0,2})$'
 THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_SOURCE_UNVERIFIED'; END IF;
 amount:=(m.receipt->>'marks')::integer;
 IF amount=0 THEN RETURN 0; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(m.week,m.team_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_TEAM_MISSING'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week IS DISTINCT FROM m.week OR c.weekly_closed
 THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_DAY_INVALID'; END IF;
 SELECT seat_no INTO s FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(m.week,m.team_id,p_actor)
 AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_closures_v1 z
   WHERE (z.week,z.team_id,z.day,z.seat_no)=(m.week,m.team_id,c.day,s))
 THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_SEAT_OR_CUTOFF_INVALID'; END IF;
 INSERT INTO farm_v2_terrace.native_seat_mark_entries_v1 VALUES(p_actor,p_key,m.week,m.team_id,s,c.day,amount,p_at,p_actor,'tap');
 RETURN amount;
END $marks$;

CREATE FUNCTION farm_v2_terrace.close_native_seat_mark_days_v1(p_week date,p_team uuid,p_now timestamptz)
RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $close$
DECLARE n integer;
BEGIN
 IF p_week IS NULL OR p_team IS NULL OR p_now IS NULL OR NOT isfinite(p_now) OR p_now>clock_timestamp()
 THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_CUTOFF_INVALID'; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_TEAM_MISSING'; END IF;
 INSERT INTO farm_v2_terrace.native_seat_mark_closures_v1(week,team_id,day,seat_no,recipient,marks,cutoff_at)
 SELECT m.week,m.team_id,m.day,m.seat_no,
  CASE WHEN s.seated_at<m.cutoff_at THEN s.occupant_id ELSE NULL END,m.marks,m.cutoff_at
 FROM (
  SELECT a.week,a.team_id,a.day,a.seat_no,sum(a.marks) AS marks,
    ((a.day+1)+time '05:00') AT TIME ZONE 'Asia/Taipei' AS cutoff_at
  FROM farm_v2_terrace.native_seat_mark_entries_v1 a
  WHERE (a.week,a.team_id)=(p_week,p_team) GROUP BY a.week,a.team_id,a.day,a.seat_no
 ) m LEFT JOIN farm_v2_terrace.team_seats_v1 s ON (s.week,s.team_id,s.seat_no)=(m.week,m.team_id,m.seat_no)
 WHERE m.cutoff_at<=p_now
 ON CONFLICT(week,team_id,day,seat_no) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $close$;

-- Before changing an occupant after cutoff, the existing membership writer
-- must settle prior days while the previous occupant is still authoritative.
-- Changing a role without changing the occupied seat does not transfer marks.
CREATE FUNCTION farm_v2_terrace.guard_native_seat_mark_transfer_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $seat$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.week,OLD.team_id,OLD.seat_no) IS DISTINCT FROM (NEW.week,NEW.team_id,NEW.seat_no)
 THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_PHYSICAL_SEAT_IMMUTABLE'; END IF;
 IF TG_OP='UPDATE' AND (OLD.occupant_id,OLD.seated_at) IS NOT DISTINCT FROM (NEW.occupant_id,NEW.seated_at)
 THEN RETURN NEW; END IF;
 IF EXISTS (
  SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1 a
  LEFT JOIN farm_v2_terrace.native_seat_mark_closures_v1 c USING(week,team_id,day,seat_no)
  WHERE (a.week,a.team_id,a.seat_no)=(OLD.week,OLD.team_id,OLD.seat_no)
   AND ((a.day+1)+time '05:00') AT TIME ZONE 'Asia/Taipei'<=clock_timestamp()
   AND c.seat_no IS NULL
 ) THEN RAISE EXCEPTION 'TERRACE_SEAT_MARK_PRIOR_DAY_UNSETTLED'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $seat$;
CREATE TRIGGER native_seat_mark_transfer_v1 BEFORE UPDATE OR DELETE ON farm_v2_terrace.team_seats_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_native_seat_mark_transfer_v1();

CREATE FUNCTION farm_v2_terrace.read_native_seat_marks_at_v1(p_actor uuid,p_week date,p_team uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STRICT STABLE SET search_path=pg_catalog AS $view$
 WITH c AS(SELECT * FROM farm_v2_terrace.live_clock_v1(p_at)),
 closed AS(SELECT coalesce(sum(z.marks),0) marks FROM farm_v2_terrace.native_seat_mark_closures_v1 z
  WHERE (z.week,z.team_id,z.recipient)=(p_week,p_team,p_actor) AND z.cutoff_at<=p_at),
 live AS(SELECT coalesce(sum(a.marks),0) marks FROM farm_v2_terrace.native_seat_mark_entries_v1 a
  JOIN farm_v2_terrace.team_seats_v1 s USING(week,team_id,seat_no),c
  WHERE (a.week,a.team_id,s.occupant_id,a.day)=(p_week,p_team,p_actor,c.day)
   AND s.seated_at<=p_at AND a.earned_at<=p_at
   AND c.day=(SELECT x.day FROM farm_v2_terrace.live_clock_v1(statement_timestamp()) x)),
 stalled AS(SELECT 1 FROM farm_v2_terrace.native_seat_mark_entries_v1 a
  LEFT JOIN farm_v2_terrace.native_seat_mark_closures_v1 z USING(week,team_id,day,seat_no)
  WHERE (a.week,a.team_id)=(p_week,p_team) AND a.earned_at<=p_at
   AND ((a.day+1)+time '05:00') AT TIME ZONE 'Asia/Taipei'<=p_at AND z.seat_no IS NULL LIMIT 1)
 SELECT CASE WHEN EXISTS(SELECT FROM stalled) THEN jsonb_build_object('status','unconfirmed')
  ELSE jsonb_build_object('status','ok','settled',closed.marks,'today',live.marks,'total',closed.marks+live.marks) END
 FROM closed,live
$view$;

REVOKE ALL ON FUNCTION farm_v2_terrace.record_native_seat_marks_v1(uuid,text,timestamptz),
 farm_v2_terrace.close_native_seat_mark_days_v1(date,uuid,timestamptz),
 farm_v2_terrace.guard_native_seat_mark_transfer_v1(),
 farm_v2_terrace.read_native_seat_marks_at_v1(uuid,date,uuid,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
