-- Freeze the one-team individual break ranking from native settled receipts.
-- Preserve slot/role-independent actor scores. No rewards, lottery or mail.
BEGIN;
CREATE TABLE farm_v2_terrace.break_score_occurrence_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL, occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.personal_score_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE farm_v2_terrace.break_week_snapshot_v1(
 week date PRIMARY KEY CHECK(isfinite(week) AND extract(isodow FROM week)=1),
 cutoff timestamptz NOT NULL, sealed_at timestamptz NOT NULL, receipt_count bigint NOT NULL CHECK(receipt_count>=0),
 snapshot_sha256 text NOT NULL CHECK(snapshot_sha256 ~ '^[a-f0-9]{64}$')
);
CREATE TABLE farm_v2_terrace.break_week_places_v1(
 week date NOT NULL REFERENCES farm_v2_terrace.break_week_snapshot_v1,actor_id uuid NOT NULL,team_id uuid NOT NULL,
 place int NOT NULL CHECK(place>0),score int NOT NULL CHECK(score BETWEEN 1 AND 3297),
 attained_at timestamptz NOT NULL CHECK(isfinite(attained_at)),
 exact_tie boolean NOT NULL,approved_top_ten_threshold integer,
 PRIMARY KEY(week,actor_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.break_score_occurrence_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.break_week_snapshot_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.break_week_places_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.break_score_occurrence_v1,farm_v2_terrace.break_week_snapshot_v1,
 farm_v2_terrace.break_week_places_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $no$
BEGIN RAISE EXCEPTION 'TERRACE_BREAK_SNAPSHOT_IMMUTABLE'; END $no$;
CREATE TRIGGER break_snapshot_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.break_week_snapshot_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER break_places_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.break_week_places_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER break_times_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.break_score_occurrence_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.guard_break_week_score_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'TERRACE_BREAK_SOURCE_IMMUTABLE'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace-break-freeze-v1:'||(NEW.week-date '2000-01-01')::text,0));
 IF clock_timestamp()>=((NEW.week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei'
  OR EXISTS(SELECT FROM farm_v2_terrace.break_week_snapshot_v1 WHERE week=NEW.week)
 THEN RAISE EXCEPTION 'TERRACE_BREAK_SOURCE_WEEK_CLOSED'; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER break_score_week_lock BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace.personal_score_receipts_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_break_week_score_v1();
CREATE TRIGGER break_score_truncate_closed BEFORE TRUNCATE ON farm_v2_terrace.personal_score_receipts_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.freeze_break_week_v1(p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $freeze$
DECLARE cut timestamptz; now_at timestamptz; n bigint; digest text;
 existing farm_v2_terrace.break_week_snapshot_v1%ROWTYPE;
BEGIN
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','invalid_week'); END IF;
 cut:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF clock_timestamp()<cut THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-break-freeze-v1:'||(p_week-date '2000-01-01')::text,0));
 now_at:=clock_timestamp();
 SELECT * INTO existing FROM farm_v2_terrace.break_week_snapshot_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','frozen','week',p_week,
   'cutoff',existing.cutoff,'receipts',existing.receipt_count,'sha256',existing.snapshot_sha256); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 WHERE week=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 w
   WHERE w.week=p_week AND ((SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 t WHERE (t.week,t.team_id)=(w.week,w.team_id))<>664
      OR (SELECT count(*) FROM farm_v2_terrace.live_tile_geometry_v1 g WHERE (g.week,g.team_id)=(w.week,w.team_id))<>664))
 THEN RETURN jsonb_build_object('status','coverage_missing'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.personal_score_receipts_v1 s
   LEFT JOIN farm_v2_terrace.break_score_occurrence_v1 h USING(actor_id,request_key)
   LEFT JOIN farm_v2_terrace.mutation_receipts_v1 r USING(actor_id,request_key)
   WHERE s.week=p_week AND (
     h.occurred_at IS NULL OR h.occurred_at<((p_week+time '08:00') AT TIME ZONE 'Asia/Taipei') OR h.occurred_at>=cut
     OR s.effective_base_breaks NOT BETWEEN 1 AND 157
     OR (((h.occurred_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date IS DISTINCT FROM s.day)
     OR (r.team_id,r.week,r.layer) IS DISTINCT FROM (s.team_id,s.week,s.layer)
     OR r.receipt->>'status' IS DISTINCT FROM 'ok'
     OR NOT coalesce((s.layer=13 AND r.operation='gonggong') OR
                     (s.layer<=12 AND r.operation='tap' AND r.receipt->>'kind'='mark'),false)))
 THEN RETURN jsonb_build_object('status','source_incomplete'); END IF;
 SELECT count(*),encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(
   s.actor_id,s.team_id,s.request_key,s.day,s.daily_ordinal,s.weekly_ordinal,s.layer,s.effective_base_breaks,
   extract(epoch FROM h.occurred_at))
   ORDER BY s.actor_id,s.weekly_ordinal),'[]'::jsonb)::text,'UTF8')),'hex')
 INTO n,digest FROM farm_v2_terrace.personal_score_receipts_v1 s
 JOIN farm_v2_terrace.break_score_occurrence_v1 h USING(actor_id,request_key) WHERE s.week=p_week;
 INSERT INTO farm_v2_terrace.break_week_snapshot_v1 VALUES(p_week,cut,now_at,n,digest);
 INSERT INTO farm_v2_terrace.break_week_places_v1(week,actor_id,team_id,place,score,attained_at,exact_tie,approved_top_ten_threshold)
 WITH team_totals AS (
  SELECT s.actor_id,s.team_id,sum(s.effective_base_breaks) score,max(h.occurred_at) reached
  FROM farm_v2_terrace.personal_score_receipts_v1 s
  JOIN farm_v2_terrace.break_score_occurrence_v1 h USING(actor_id,request_key)
  WHERE s.week=p_week GROUP BY s.actor_id,s.team_id
 ), best AS (
  SELECT DISTINCT ON(actor_id) actor_id,team_id,score,reached FROM team_totals
  ORDER BY actor_id,score DESC,reached,team_id
 ), ranked AS (
  SELECT *,rank() OVER(ORDER BY score DESC,reached)::int place,
     count(*) OVER(PARTITION BY score,reached)>1 AS tied FROM best
 )
 SELECT p_week,actor_id,team_id,place,score,reached,tied,
  CASE WHEN place<=2 THEN 2750 WHEN place<=10 THEN 2700 END
 FROM ranked;
 RETURN jsonb_build_object('status','frozen','week',p_week,'cutoff',cut,'receipts',n,'sha256',digest);
END $freeze$;
REVOKE ALL ON FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1(),farm_v2_terrace.guard_break_week_score_v1(),
 farm_v2_terrace.freeze_break_week_v1(date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
