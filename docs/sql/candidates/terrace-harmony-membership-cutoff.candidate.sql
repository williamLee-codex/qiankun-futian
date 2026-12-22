-- Prospective member-eligibility evidence only; existing Harmony rank freeze
-- and personal-score settlement unchanged. No payout, grant, cron or backfill.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_harmony_membership_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace.harmony_time_weeks_v1','farm_v2_terrace.harmony_week_frozen_v1',
  'farm_v2_terrace.team_seats_v1','farm_v2_terrace.team_admission_receipts_v1','farm_v2_terrace.team_weeks_v1',
  'farm_v2_terrace.break_week_snapshot_v1','farm_v2_terrace.personal_score_receipts_v1',
  'farm_v2_terrace.break_score_occurrence_v1','farm_v2_terrace.mutation_receipts_v1']) r WHERE to_regclass(r) IS NULL)
 OR (SELECT count(*) FROM (VALUES
  ('harmony_time_weeks_immutable_v1','harmony_time_weeks_v1'),
  ('harmony_week_frozen_immutable_v1','harmony_week_frozen_v1'),
  ('break_snapshot_immutable','break_week_snapshot_v1'),
  ('break_times_immutable','break_score_occurrence_v1')
 ) v(t,r) JOIN pg_trigger t ON t.tgrelid=to_regclass('farm_v2_terrace.'||v.r) AND t.tgname=v.t
 WHERE t.tgenabled IN('O','A') AND (t.tgtype::int&58)=58
  AND t.tgfoid=to_regprocedure('farm_v2_terrace.break_snapshot_no_edit_v1()'))<>4
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=to_regclass('farm_v2_terrace.personal_score_receipts_v1')
  AND tgname='break_score_week_lock' AND tgenabled IN('O','A')
  AND tgfoid=to_regprocedure('farm_v2_terrace.guard_break_week_score_v1()'))
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=to_regclass('farm_v2_terrace.team_admission_receipts_v1')
  AND tgname='terrace_admission_receipt_immutable' AND tgenabled IN('O','A')
  AND tgfoid=to_regprocedure('farm_v2_terrace.break_snapshot_no_edit_v1()'))
 THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_NATIVE_AUTHORITY_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.harmony_membership_weeks_v1(
 week date PRIMARY KEY REFERENCES farm_v2_terrace.harmony_time_weeks_v1,
 registered_at timestamptz NOT NULL CHECK(registered_at<(week+time '05:00') AT TIME ZONE 'Asia/Taipei')
);
CREATE TABLE farm_v2_terrace.harmony_membership_events_v1(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 week date NOT NULL REFERENCES farm_v2_terrace.harmony_membership_weeks_v1,
 team_id uuid NOT NULL,actor_id uuid NOT NULL,seat_no smallint NOT NULL CHECK(seat_no BETWEEN 1 AND 50),
 lane smallint NOT NULL CHECK(lane BETWEEN 1 AND 3),event_kind text NOT NULL CHECK(event_kind IN('join','leave')),
 seated_at timestamptz NOT NULL,occurred_at timestamptz NOT NULL,
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 CHECK(isfinite(seated_at) AND isfinite(occurred_at) AND seated_at<=occurred_at),
 CHECK(occurred_at>=(week+time '08:00') AT TIME ZONE 'Asia/Taipei' AND occurred_at<((week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei')
);
CREATE UNIQUE INDEX harmony_membership_once_v1 ON farm_v2_terrace.harmony_membership_events_v1(week,team_id,actor_id,event_kind);
CREATE TABLE farm_v2_terrace.harmony_membership_frozen_v1(
 week date PRIMARY KEY REFERENCES farm_v2_terrace.harmony_membership_weeks_v1,
 cutoff timestamptz NOT NULL CHECK(cutoff=((week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei'),
 harmony_sha text NOT NULL CHECK(harmony_sha~'^[a-f0-9]{64}$'),
 break_sha text NOT NULL CHECK(break_sha~'^[a-f0-9]{64}$'),
 source_sha text NOT NULL CHECK(source_sha~'^[a-f0-9]{64}$'),members jsonb NOT NULL CHECK(jsonb_typeof(members)='array')
);
ALTER TABLE farm_v2_terrace.harmony_membership_weeks_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.harmony_membership_events_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.harmony_membership_frozen_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.harmony_membership_weeks_v1,farm_v2_terrace.harmony_membership_events_v1,
 farm_v2_terrace.harmony_membership_frozen_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON SEQUENCE farm_v2_terrace.harmony_membership_events_v1_event_id_seq FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER harmony_membership_weeks_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_membership_weeks_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER harmony_membership_events_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_membership_events_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER harmony_membership_frozen_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_membership_frozen_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

-- The existing prospective Harmony registration is the only entry point.
-- Existing registrations, teams, and historical weeks are never imported.
CREATE FUNCTION farm_v2_terrace.register_harmony_membership_week_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $register$
BEGIN
 IF clock_timestamp()>=((NEW.week+time '05:00') AT TIME ZONE 'Asia/Taipei')
 OR EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 WHERE week=NEW.week)
 OR EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 WHERE week=NEW.week)
 THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_REQUIRES_FUTURE_EMPTY_WEEK'; END IF;
 INSERT INTO farm_v2_terrace.harmony_membership_weeks_v1 VALUES(NEW.week,clock_timestamp());
 RETURN NEW;
END $register$;
CREATE TRIGGER harmony_membership_register_v1 AFTER INSERT ON farm_v2_terrace.harmony_time_weeks_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.register_harmony_membership_week_v1();

-- Same native membership transaction, not an external caller. Role changes
-- leave tenure alone. Capture ends at the true cutoff; later changes cannot
-- rewrite history. Do not interfere with nonregistered weeks.
CREATE FUNCTION farm_v2_terrace.capture_harmony_membership_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $capture$
DECLARE w date; at_ timestamptz;
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_weeks_v1)
  THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_SOURCE_IMMUTABLE'; END IF;
  RETURN NULL;
 END IF;
 w:=CASE WHEN TG_OP='DELETE' THEN OLD.week ELSE NEW.week END;
 IF TG_OP='UPDATE' AND (OLD.week,OLD.team_id,OLD.seat_no) IS DISTINCT FROM (NEW.week,NEW.team_id,NEW.seat_no)
 AND EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_weeks_v1 WHERE week IN(OLD.week,NEW.week))
 THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_SCOPE_CHANGED'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace-harmony-freeze-v1:'||(w-date '2000-01-01')::text,0));
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_weeks_v1 WHERE week=w)
 THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='UPDATE' AND (OLD.occupant_id,OLD.occupant_team_lane,OLD.seated_at)
 IS NOT DISTINCT FROM (NEW.occupant_id,NEW.occupant_team_lane,NEW.seated_at) THEN RETURN NEW; END IF;
 at_:=clock_timestamp();
 IF at_>=((w+7+time '05:00') AT TIME ZONE 'Asia/Taipei')
 THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP IN('UPDATE','DELETE') AND OLD.occupant_id IS NOT NULL THEN
  INSERT INTO farm_v2_terrace.harmony_membership_events_v1(week,team_id,actor_id,seat_no,lane,event_kind,seated_at,occurred_at)
  VALUES(w,OLD.team_id,OLD.occupant_id,OLD.seat_no,OLD.occupant_team_lane,'leave',OLD.seated_at,at_);
 END IF;
 IF TG_OP IN('INSERT','UPDATE') AND NEW.occupant_id IS NOT NULL THEN
  INSERT INTO farm_v2_terrace.harmony_membership_events_v1(week,team_id,actor_id,seat_no,lane,event_kind,seated_at,occurred_at)
  VALUES(w,NEW.team_id,NEW.occupant_id,NEW.seat_no,NEW.occupant_team_lane,'join',NEW.seated_at,at_);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $capture$;
CREATE TRIGGER harmony_membership_capture_v1 AFTER INSERT OR UPDATE OR DELETE ON farm_v2_terrace.team_seats_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.capture_harmony_membership_v1();
CREATE TRIGGER harmony_membership_no_truncate_v1 BEFORE TRUNCATE ON farm_v2_terrace.team_seats_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.capture_harmony_membership_v1();
-- Native admission inserts its immutable receipt after seating in the SAME
-- transaction. Defer this witness until that receipt exists. A leave must
-- close its original tenure, not fabricate one.
CREATE FUNCTION farm_v2_terrace.verify_harmony_membership_event_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $witness$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 a WHERE
  (a.week,a.team_id,a.actor_id,a.seat_no,a.lane)=(NEW.week,NEW.team_id,NEW.actor_id,NEW.seat_no,NEW.lane)
  AND (NEW.event_kind<>'join' OR a.xmin=pg_current_xact_id()::xid))
 OR (NEW.event_kind='leave' AND NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_events_v1 j WHERE
  (j.week,j.team_id,j.actor_id,j.seat_no,j.lane,j.seated_at)=(NEW.week,NEW.team_id,NEW.actor_id,NEW.seat_no,NEW.lane,NEW.seated_at)
  AND j.event_kind='join' AND j.occurred_at<=NEW.occurred_at))
 THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_ADMISSION_WITNESS_REQUIRED'; END IF;
 RETURN NULL;
END $witness$;
CREATE CONSTRAINT TRIGGER harmony_membership_admission_witness_v1 AFTER INSERT ON farm_v2_terrace.harmony_membership_events_v1
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.verify_harmony_membership_event_v1();

CREATE FUNCTION farm_v2_terrace.freeze_harmony_membership_v1(p_week date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $freeze$
DECLARE cut timestamptz; h record; b record; prior record; entries jsonb; result jsonb; digest text; hits_sha text; hits_count bigint;
BEGIN
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','invalid_scope'); END IF;
 cut:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF clock_timestamp()<cut THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-harmony-freeze-v1:'||(p_week-date '2000-01-01')::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.harmony_membership_frozen_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','frozen','sha256',prior.source_sha,'members',prior.members); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_weeks_v1 WHERE week=p_week)
 THEN RETURN jsonb_build_object('status','membership_source_unverified'); END IF;
 SELECT * INTO h FROM farm_v2_terrace.harmony_week_frozen_v1 WHERE week=p_week AND cutoff=cut;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','harmony_source_unverified'); END IF;
 SELECT * INTO b FROM farm_v2_terrace.break_week_snapshot_v1 WHERE week=p_week AND cutoff=cut;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','mark_hit_source_unverified'); END IF;
 IF h.sha256 IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_object('week',p_week,'ranking',h.ranking)::text,'UTF8')),'hex')
 THEN RETURN jsonb_build_object('status','harmony_source_unverified'); END IF;
 -- Read the original frozen digest contract; do not invoke or rerun its
 -- settlement function. A changed source cannot certify membership hits.
 SELECT count(*),encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(
   p.actor_id,p.team_id,p.request_key,p.day,p.daily_ordinal,p.weekly_ordinal,p.layer,p.effective_base_breaks,extract(epoch FROM t.occurred_at))
   ORDER BY p.actor_id,p.weekly_ordinal),'[]'::jsonb)::text,'UTF8')),'hex')
 INTO hits_count,hits_sha FROM farm_v2_terrace.personal_score_receipts_v1 p
 JOIN farm_v2_terrace.break_score_occurrence_v1 t USING(actor_id,request_key) WHERE p.week=p_week;
 IF hits_count IS DISTINCT FROM b.receipt_count OR hits_sha IS DISTINCT FROM b.snapshot_sha256
 THEN RETURN jsonb_build_object('status','mark_hit_source_unverified'); END IF;
 -- All original immutable admission receipts must have a matching join
 -- event. No current seats are consulted, even for a missing join.
 IF EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 a
  WHERE a.week=p_week AND NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_events_v1 e
   WHERE (e.week,e.team_id,e.actor_id,e.lane,e.seat_no,e.event_kind)=(a.week,a.team_id,a.actor_id,a.lane,a.seat_no,'join')))
 OR EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_events_v1 e
  WHERE e.week=p_week AND e.event_kind='join' AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 a
   WHERE (a.week,a.team_id,a.actor_id,a.lane,a.seat_no)=(e.week,e.team_id,e.actor_id,e.lane,e.seat_no)))
 THEN RETURN jsonb_build_object('status','membership_source_incomplete'); END IF;
 -- The existing break-week freeze already validated scope and occurrence
 -- for every personal mark strike. Its immutable source digest remains bound.
 SELECT coalesce(jsonb_agg(jsonb_build_array(event_id,team_id,actor_id,seat_no,lane,event_kind,
  extract(epoch FROM seated_at),extract(epoch FROM occurred_at)) ORDER BY event_id),'[]')
 INTO entries FROM farm_v2_terrace.harmony_membership_events_v1 WHERE week=p_week;
 WITH occupants AS (
  SELECT j.* FROM farm_v2_terrace.harmony_membership_events_v1 j
  WHERE j.week=p_week AND j.event_kind='join' AND NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_membership_events_v1 l
    WHERE (l.week,l.team_id,l.actor_id,l.event_kind)=(j.week,j.team_id,j.actor_id,'leave'))
 ), eligible AS (
  SELECT j.actor_id,j.team_id,j.occurred_at joined,
   (r->>'place')::int place,(r->>'value')::bigint score,
   (SELECT count(*) FROM farm_v2_terrace.personal_score_receipts_v1 p
     JOIN farm_v2_terrace.break_score_occurrence_v1 t USING(actor_id,request_key)
     WHERE (p.week,p.team_id,p.actor_id)=(j.week,j.team_id,j.actor_id)
     AND t.occurred_at>=j.occurred_at AND t.occurred_at<cut) hits
  FROM occupants j JOIN LATERAL jsonb_array_elements(h.ranking) r ON (r->>'teamId')::uuid=j.team_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('actorId',actor_id,'teamId',team_id,'joinedAt',joined,
  'place',place,'score',score,'markHits',hits,'tenureMet',joined<=cut-interval '72 hours','markHitsMet',hits>=10,
  'membershipEligible',joined<=cut-interval '72 hours' AND hits>=10)
  ORDER BY place,actor_id),'[]') INTO result FROM eligible;
 digest:=encode(sha256(convert_to(jsonb_build_object('week',p_week,'harmonySha',h.sha256,
  'breakSha',b.snapshot_sha256,'entries',entries,'members',result)::text,'UTF8')),'hex');
 INSERT INTO farm_v2_terrace.harmony_membership_frozen_v1 VALUES(p_week,cut,h.sha256,b.snapshot_sha256,digest,result);
 RETURN jsonb_build_object('status','frozen','sha256',digest,'members',result);
END $freeze$;
REVOKE ALL ON FUNCTION farm_v2_terrace.register_harmony_membership_week_v1(),farm_v2_terrace.capture_harmony_membership_v1(),
 farm_v2_terrace.verify_harmony_membership_event_v1(),farm_v2_terrace.freeze_harmony_membership_v1(date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
