-- Prospective Harmony score time only. No historical backfill, freeze or name qualification.
BEGIN;
CREATE TABLE farm_v2_terrace.harmony_time_weeks_v1(
 week date PRIMARY KEY CHECK(isfinite(week) AND extract(isodow FROM week)=1),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(registered_at<(week+time '05:00') AT TIME ZONE 'Asia/Taipei')
);
CREATE TABLE farm_v2_terrace.harmony_score_reached_v1(
 week date NOT NULL REFERENCES farm_v2_terrace.harmony_time_weeks_v1,
 team_id uuid NOT NULL,value bigint NOT NULL CHECK(value>0),reached_at timestamptz NOT NULL CHECK(isfinite(reached_at)),
 PRIMARY KEY(week,team_id,value),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.harmony_time_weeks_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.harmony_score_reached_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.harmony_time_weeks_v1,farm_v2_terrace.harmony_score_reached_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER harmony_time_weeks_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_time_weeks_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER harmony_score_reached_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_score_reached_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.register_harmony_time_week_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $register$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-harmony-freeze-v1:'||(NEW.week-date '2000-01-01')::text,0));
 NEW.registered_at:=clock_timestamp();
 IF NEW.registered_at>=((NEW.week+time '05:00') AT TIME ZONE 'Asia/Taipei')
 OR EXISTS(SELECT FROM farm_v2_terrace.live_team_scores_v1 s WHERE s.week=NEW.week)
 THEN RAISE EXCEPTION 'HARMONY_TIME_REQUIRES_FUTURE_EMPTY_WEEK'; END IF;
 RETURN NEW;
END $register$;
CREATE TRIGGER harmony_time_register_v1 BEFORE INSERT ON farm_v2_terrace.harmony_time_weeks_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.register_harmony_time_week_v1();

CREATE FUNCTION farm_v2_terrace.capture_harmony_score_time_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $capture$
DECLARE w date; at_ timestamptz;
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1)
  THEN RAISE EXCEPTION 'HARMONY_TIME_SOURCE_IMMUTABLE'; END IF;
  RETURN NULL;
 END IF;
 IF TG_OP='UPDATE' AND (OLD.week,OLD.team_id) IS DISTINCT FROM (NEW.week,NEW.team_id) THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1 WHERE week IN (OLD.week,NEW.week))
  THEN RAISE EXCEPTION 'HARMONY_TIME_SOURCE_IMMUTABLE'; END IF;
 END IF;
 w:=CASE WHEN TG_OP='DELETE' THEN OLD.week ELSE NEW.week END;
 -- Future authoritative freezer must acquire this same key exclusively.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace-harmony-freeze-v1:'||(w-date '2000-01-01')::text,0));
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1 WHERE week=w)
 THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND NEW.harmony<OLD.harmony)
 THEN RAISE EXCEPTION 'HARMONY_TIME_SOURCE_IMMUTABLE'; END IF;
 at_:=clock_timestamp();
 IF at_<((w+time '05:00') AT TIME ZONE 'Asia/Taipei')
 OR at_>=((w+7+time '05:00') AT TIME ZONE 'Asia/Taipei')
 THEN RAISE EXCEPTION 'HARMONY_TIME_OUTSIDE_WEEK'; END IF;
 -- On INSERT ... ON CONFLICT DO UPDATE this AFTER trigger sees the actual
 -- persisted total, not the proposed increment.
 IF NEW.harmony>0 AND (TG_OP='INSERT' OR NEW.harmony>OLD.harmony) THEN
  INSERT INTO farm_v2_terrace.harmony_score_reached_v1 VALUES(w,NEW.team_id,NEW.harmony,at_);
 END IF;
 RETURN NEW;
END $capture$;
REVOKE ALL ON FUNCTION farm_v2_terrace.register_harmony_time_week_v1(),farm_v2_terrace.capture_harmony_score_time_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER harmony_score_time_capture_v1 AFTER INSERT OR UPDATE OR DELETE ON farm_v2_terrace.live_team_scores_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.capture_harmony_score_time_v1();
CREATE TRIGGER harmony_score_time_no_truncate_v1 BEFORE TRUNCATE ON farm_v2_terrace.live_team_scores_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.capture_harmony_score_time_v1();
COMMIT;
