-- Candidate prospective Harmony freeze. Exact native seat-mark epoch and immutable weekly label source.
-- No historical import, rewards, or runtime grants.
BEGIN;
CREATE TABLE farm_v2_terrace.harmony_week_frozen_v1(
 week date PRIMARY KEY REFERENCES farm_v2_terrace.harmony_time_weeks_v1,
 cutoff timestamptz NOT NULL,finalized_at timestamptz NOT NULL,
 ranking jsonb NOT NULL CHECK(jsonb_typeof(ranking)='array'),
 sha256 text NOT NULL CHECK(sha256~'^[a-f0-9]{64}$')
);
ALTER TABLE farm_v2_terrace.harmony_week_frozen_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.harmony_week_frozen_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER harmony_week_frozen_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.harmony_week_frozen_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

-- Protect the existing registered ordinary-team identity as a cutoff name
-- source. No lineage/renewal ID is generated or inferred from matching names.
CREATE FUNCTION farm_v2_terrace.guard_harmony_cutoff_name_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $name$
DECLARE w date;
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1) THEN RAISE EXCEPTION 'HARMONY_CUTOFF_NAME_IMMUTABLE'; END IF;
  RETURN NULL;
 END IF;
 FOR w IN SELECT DISTINCT k FROM unnest(CASE WHEN TG_OP='INSERT' THEN ARRAY[NEW.week]
  WHEN TG_OP='UPDATE' THEN ARRAY[OLD.week,NEW.week] ELSE ARRAY[OLD.week] END) k ORDER BY k LOOP
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace-harmony-freeze-v1:'||(w-date '2000-01-01')::text,0));
  IF EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1 WHERE week=w) THEN
   IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN CONTINUE; END IF;
   IF TG_OP<>'INSERT' OR clock_timestamp()>=((w+7+time '05:00') AT TIME ZONE 'Asia/Taipei')
   THEN RAISE EXCEPTION 'HARMONY_CUTOFF_NAME_IMMUTABLE'; END IF;
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $name$;
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_harmony_cutoff_name_v1() FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER harmony_cutoff_name_v1 BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace.ordinary_team_identity_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_harmony_cutoff_name_v1();
CREATE TRIGGER harmony_cutoff_name_no_truncate_v1 BEFORE TRUNCATE ON farm_v2_terrace.ordinary_team_identity_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_harmony_cutoff_name_v1();

CREATE FUNCTION farm_v2_terrace.freeze_harmony_name_deed_week_v1(p_week date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $freeze$
DECLARE cutoff_ timestamptz; at_ timestamptz; previous record; result jsonb; bad boolean; ties boolean; digest text;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR p_week IS NULL
 OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 THEN RETURN jsonb_build_object('status','invalid_scope'); END IF;
 cutoff_:=(p_week+7+time '05:00') AT TIME ZONE 'Asia/Taipei';
 IF clock_timestamp()<cutoff_ THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-harmony-freeze-v1:'||(p_week-date '2000-01-01')::text,0));
 at_:=clock_timestamp();
 SELECT * INTO previous FROM farm_v2_terrace.harmony_week_frozen_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','frozen','count',jsonb_array_length(previous.ranking),'sha256',previous.sha256); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.harmony_time_weeks_v1 WHERE week=p_week)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.board_source_epochs_v1 WHERE week=p_week AND canonical_source_version='native-terrace-seat-marks-v1')
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 WITH basis AS (
 SELECT t.team_id,i.name_key,coalesce(s.harmony,0) AS value,cap.reached_at,
  i.team_id IS NULL OR length(btrim(i.display_name)) NOT BETWEEN 1 AND 120
  OR i.display_name ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR i.display_name ~ '[[:cntrl:]]'
  OR (s.harmony>0 AND (cap.reached_at IS NULL OR cap.reached_at<((p_week+time '08:00') AT TIME ZONE 'Asia/Taipei') OR cap.reached_at>=cutoff_))
  OR EXISTS(SELECT FROM farm_v2_terrace.harmony_score_reached_v1 h WHERE (h.week,h.team_id)=(p_week,t.team_id)
     AND h.value>coalesce(s.harmony,0)) AS invalid
 FROM farm_v2_terrace.team_weeks_v1 t
 LEFT JOIN farm_v2_terrace.weekly_team_identity_v1 i USING(week,team_id)
 LEFT JOIN farm_v2_terrace.live_team_scores_v1 s USING(week,team_id)
 LEFT JOIN farm_v2_terrace.harmony_score_reached_v1 cap ON (cap.week,cap.team_id,cap.value)=(t.week,t.team_id,s.harmony)
 WHERE t.week=p_week
 ), ranked AS (
   SELECT row_number() OVER(ORDER BY value DESC,reached_at ASC)::int place,team_id,name_key,value,reached_at,
   count(*) OVER(PARTITION BY value,reached_at)>1 tied FROM basis WHERE value>0
 )
 SELECT coalesce((SELECT bool_or(invalid) FROM basis),false) OR
   EXISTS(SELECT FROM farm_v2_terrace.live_team_scores_v1 l WHERE l.week=p_week
     AND NOT EXISTS(SELECT FROM basis b WHERE b.team_id=l.team_id)),
   EXISTS(SELECT FROM ranked WHERE tied),
   coalesce((SELECT jsonb_agg(jsonb_build_object('place',place,'teamId',team_id,'nameKey',name_key,'value',value,
    'reachedAtUs',floor(extract(epoch FROM reached_at)*1000000)::bigint) ORDER BY place) FROM ranked),'[]'::jsonb)
 INTO bad,ties,result;
 IF bad THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 IF ties THEN RETURN jsonb_build_object('status','exact_tie_unresolved'); END IF;
 digest:=encode(sha256(convert_to(jsonb_build_object('week',p_week,'ranking',result)::text,'UTF8')),'hex');
 INSERT INTO farm_v2_terrace.harmony_week_frozen_v1 VALUES(p_week,cutoff_,at_,result,digest);
 INSERT INTO farm_v2_terrace.name_deed_finalized_harmony_evidence_v1(week,team_id,name_key,place,board,settlement_sha,finalized_at)
 SELECT p_week,(r->>'teamId')::uuid,r->>'nameKey',(r->>'place')::smallint,'harmony',digest,at_
 FROM jsonb_array_elements(result) r WHERE (r->>'place')::int<=3;
 RETURN jsonb_build_object('status','frozen','count',jsonb_array_length(result),'sha256',digest);
END $freeze$;
REVOKE ALL ON FUNCTION farm_v2_terrace.freeze_harmony_name_deed_week_v1(date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
