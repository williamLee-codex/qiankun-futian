-- Approved Harmony eligibility: 72h in current team at cutoff, >=10 actual
-- player-bound mark taps in that team (not assists/events), current member at
-- Monday 05:00, team rank threshold. User approval bbb21ee3 / e5e55760.
-- Prospective only: install before registering any future Harmony week.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_harmony_recipients_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1)
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regclass('farm_v2_terrace.personal_score_receipts_v1') IS NULL
 OR to_regclass('farm_v2_terrace.break_score_occurrence_v1') IS NULL
 OR to_regclass('farm_v2_terrace.native_seat_mark_entries_v1') IS NULL
 OR to_regclass('farm_v2_terrace.harmony_week_frozen_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.approved_rank_award_v1(text,integer)') IS NULL
 OR (SELECT count(*) FROM (VALUES
  ('break_score_week_lock','personal_score_receipts_v1','guard_break_week_score_v1()'),
  ('break_score_truncate_closed','personal_score_receipts_v1','break_snapshot_no_edit_v1()'),
  ('break_times_immutable','break_score_occurrence_v1','break_snapshot_no_edit_v1()'),
  ('native_seat_mark_entries_immutable_v1','native_seat_mark_entries_v1','break_snapshot_no_edit_v1()'),
  ('personal_score_receipt_scope','personal_score_receipts_v1','verify_personal_score_scope_v1()')
 ) v(t,r,fn) JOIN pg_trigger t ON t.tgrelid=to_regclass('farm_v2_terrace.'||v.r) AND t.tgname=v.t
 WHERE t.tgenabled IN ('O','A') AND t.tgfoid=to_regprocedure('farm_v2_terrace.'||v.fn))<>5
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
 CROSS JOIN unnest(ARRAY['farm_v2_terrace.personal_score_receipts_v1','farm_v2_terrace.break_score_occurrence_v1','farm_v2_terrace.native_seat_mark_entries_v1','farm_v2_terrace.mutation_receipts_v1']) x
 WHERE has_table_privilege(r.role_name,x,'INSERT,UPDATE,DELETE,TRUNCATE'))
 THEN RAISE EXCEPTION 'HARMONY_RECIPIENT_SOURCE_PROSPECTIVE_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.harmony_membership_events_v1(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,week date NOT NULL REFERENCES farm_v2_terrace.harmony_time_weeks_v1,
 team_id uuid NOT NULL,seat_no smallint NOT NULL CHECK(seat_no BETWEEN 1 AND 50),occupant_id uuid,seated_at timestamptz,
 captured_at timestamptz NOT NULL CHECK(isfinite(captured_at)),CHECK((occupant_id IS NULL AND seated_at IS NULL) OR (occupant_id IS NOT NULL AND seated_at IS NOT NULL AND seated_at<=captured_at))
);
CREATE INDEX harmony_membership_cutoff_idx_v1 ON farm_v2_terrace.harmony_membership_events_v1(week,team_id,seat_no,captured_at DESC,event_id DESC);
CREATE TABLE farm_v2_terrace.harmony_week_recipients_v1(
 week date PRIMARY KEY REFERENCES farm_v2_terrace.harmony_week_frozen_v1,cutoff timestamptz NOT NULL,sealed_at timestamptz NOT NULL,
 ranking_sha text NOT NULL CHECK(ranking_sha~'^[a-f0-9]{64}$'),source_sha text NOT NULL CHECK(source_sha~'^[a-f0-9]{64}$'),recipients jsonb NOT NULL CHECK(jsonb_typeof(recipients)='array'));
ALTER TABLE farm_v2_terrace.harmony_membership_events_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.harmony_week_recipients_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.harmony_membership_events_v1,farm_v2_terrace.harmony_week_recipients_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER harmony_membership_events_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_membership_events_v1 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER harmony_week_recipients_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_week_recipients_v1 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE FUNCTION farm_v2_terrace.guard_harmony_membership_registration_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $register$
BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 WHERE week=NEW.week) THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_REGISTRATION_REQUIRES_EMPTY_WEEK'; END IF;
 RETURN NEW;
END $register$;
CREATE TRIGGER harmony_membership_registration_v1 AFTER INSERT ON farm_v2_terrace.harmony_time_weeks_v1 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_harmony_membership_registration_v1();
CREATE FUNCTION farm_v2_terrace.capture_harmony_membership_v1() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $capture$
DECLARE w date;t uuid;s smallint;a uuid;joined timestamptz;atime timestamptz;
BEGIN
 IF TG_OP='TRUNCATE' THEN IF EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1) THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_SOURCE_IMMUTABLE'; END IF;RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND (OLD.week,OLD.team_id,OLD.seat_no) IS DISTINCT FROM (NEW.week,NEW.team_id,NEW.seat_no) THEN RAISE EXCEPTION 'HARMONY_MEMBERSHIP_PHYSICAL_SEAT_IMMUTABLE'; END IF;
 IF TG_OP='UPDATE' AND (OLD.occupant_id,OLD.seated_at) IS NOT DISTINCT FROM (NEW.occupant_id,NEW.seated_at) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN w:=OLD.week;t:=OLD.team_id;s:=OLD.seat_no;a:=NULL;joined:=NULL;
 ELSE w:=NEW.week;t:=NEW.team_id;s:=NEW.seat_no;a:=NEW.occupant_id;joined:=NEW.seated_at; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1 WHERE week=w) THEN IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace-harmony-freeze-v1:'||(w-date '2000-01-01')::text,0));atime:=clock_timestamp();
 IF atime<((w+7+time '05:00') AT TIME ZONE 'Asia/Taipei') THEN
  INSERT INTO farm_v2_terrace.harmony_membership_events_v1(week,team_id,seat_no,occupant_id,seated_at,captured_at) VALUES(w,t,s,a,joined,atime);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $capture$;
CREATE TRIGGER harmony_membership_capture_v1 AFTER INSERT OR UPDATE OR DELETE ON farm_v2_terrace.team_seats_v1 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.capture_harmony_membership_v1();
CREATE TRIGGER harmony_membership_no_truncate_v1 BEFORE TRUNCATE ON farm_v2_terrace.team_seats_v1 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.capture_harmony_membership_v1();
CREATE FUNCTION farm_v2_terrace.freeze_harmony_recipients_v1(p_week date) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $freeze$
DECLARE f farm_v2_terrace.harmony_week_frozen_v1%ROWTYPE;prior farm_v2_terrace.harmony_week_recipients_v1%ROWTYPE;cut timestamptz; result jsonb; digest text;
BEGIN
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','invalid_scope');END IF;
 cut:=(p_week+7+time '05:00') AT TIME ZONE 'Asia/Taipei';IF clock_timestamp()<cut THEN RETURN jsonb_build_object('status','not_due');END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE week=p_week ORDER BY team_id FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-harmony-freeze-v1:'||(p_week-date '2000-01-01')::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.harmony_week_recipients_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','frozen','week',p_week,'sha256',prior.source_sha,'recipients',prior.recipients);END IF;
 SELECT * INTO f FROM farm_v2_terrace.harmony_week_frozen_v1 WHERE week=p_week;
 IF NOT FOUND OR f.cutoff IS DISTINCT FROM cut OR NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1 WHERE week=p_week) THEN RETURN jsonb_build_object('status','source_unverified');END IF;
 -- Every counted tap has the original immutable personal score receipt,
 -- occurrence timestamp, native mark entry and successful actual operation.
 -- The beneficiary at award must be the actor (never a successor).
 IF EXISTS(SELECT FROM farm_v2_terrace.personal_score_receipts_v1 p
 LEFT JOIN farm_v2_terrace.break_score_occurrence_v1 o USING(actor_id,request_key)
 LEFT JOIN farm_v2_terrace.mutation_receipts_v1 m USING(actor_id,request_key)
 LEFT JOIN farm_v2_terrace.native_seat_mark_entries_v1 e ON (e.actor_id,e.request_key,e.source_kind)=(p.actor_id,p.request_key,'tap')
 WHERE p.week=p_week AND (o.actor_id IS NULL OR m.actor_id IS NULL OR e.actor_id IS NULL OR o.occurred_at<>e.earned_at OR o.occurred_at>=cut OR o.occurred_at<((p_week+time '08:00') AT TIME ZONE 'Asia/Taipei')
  OR (m.week,m.team_id,e.week,e.team_id,e.beneficiary_at_award) IS DISTINCT FROM (p.week,p.team_id,p.week,p.team_id,p.actor_id)
  OR m.receipt->>'status' IS DISTINCT FROM 'ok' OR (m.operation='gonggong' OR (m.operation='tap' AND m.receipt->>'kind'='mark')) IS NOT TRUE
  OR m.receipt->>'marks' IS DISTINCT FROM e.marks::text)) THEN RETURN jsonb_build_object('status','tap_source_unverified');END IF;
 -- The registered week started with empty seats; every native seat creation
 -- (including vacant seats) was captured before cutoff. No live/current seats
 -- are consulted for recipient eligibility after cutoff.
 IF EXISTS(SELECT FROM jsonb_to_recordset(f.ranking) r("teamId" uuid) WHERE (SELECT count(DISTINCT e.seat_no) FROM farm_v2_terrace.harmony_membership_events_v1 e WHERE e.week=p_week AND e.team_id=r."teamId" AND e.captured_at<cut)<>50) THEN RETURN jsonb_build_object('status','membership_coverage_missing');END IF;
 WITH latest AS(SELECT DISTINCT ON(team_id,seat_no) team_id,seat_no,occupant_id,seated_at FROM farm_v2_terrace.harmony_membership_events_v1 WHERE week=p_week AND captured_at<cut ORDER BY team_id,seat_no,captured_at DESC,event_id DESC),
 taps AS(SELECT p.actor_id,p.team_id,count(*)::int n FROM farm_v2_terrace.personal_score_receipts_v1 p JOIN farm_v2_terrace.native_seat_mark_entries_v1 e ON (e.actor_id,e.request_key,e.source_kind)=(p.actor_id,p.request_key,'tap') WHERE p.week=p_week GROUP BY p.actor_id,p.team_id),
 eligible AS(SELECT l.occupant_id actor_id,l.team_id,l.seated_at,t.n,r.place,r.value FROM latest l JOIN taps t ON (t.actor_id,t.team_id)=(l.occupant_id,l.team_id)
 JOIN jsonb_to_recordset(f.ranking) r("teamId" uuid,place int,value bigint) ON r."teamId"=l.team_id
 CROSS JOIN LATERAL farm_v2_terrace_sealed_private.approved_rank_award_v1('harmony',r.place) a
 WHERE l.occupant_id IS NOT NULL AND l.seated_at<=cut-interval '72 hours' AND t.n>=10 AND t.n<=21 AND r.value>=a.threshold)
 SELECT coalesce(jsonb_agg(jsonb_build_object('actorId',actor_id,'teamId',team_id,'seatedAt',seated_at,'markTaps',n,'place',place,'score',value) ORDER BY team_id,actor_id),'[]'::jsonb) INTO result FROM eligible;
 digest:=encode(sha256(convert_to(jsonb_build_object('week',p_week,'ranking',f.sha256,'recipients',result)::text,'UTF8')),'hex');
 INSERT INTO farm_v2_terrace.harmony_week_recipients_v1 VALUES(p_week,cut,clock_timestamp(),f.sha256,digest,result);
 RETURN jsonb_build_object('status','frozen','week',p_week,'sha256',digest,'recipients',result);
END $freeze$;
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_harmony_membership_registration_v1(),farm_v2_terrace.capture_harmony_membership_v1(),farm_v2_terrace.freeze_harmony_recipients_v1(date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
