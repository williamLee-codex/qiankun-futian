\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-personal-score-receipts-v1-up.sql
\set week '2026-12-07'
INSERT INTO farm_v2_terrace.weeks_v1 VALUES(:'week');
CREATE TEMP TABLE scope_664 AS
 SELECT * FROM (VALUES
 ('d5100000-0000-4000-8000-000000000001'::uuid,'d5200000-0000-4000-8000-000000000001'::uuid,21,140,0,'a-low'),
 ('d5100000-0000-4000-8000-000000000001','d5200000-0000-4000-8000-000000000002',20,150,21,'a-high'),
 ('d5100000-0000-4000-8000-000000000002','d5200000-0000-4000-8000-000000000001',18,152,0,'b'),
 ('d5100000-0000-4000-8000-000000000003','d5200000-0000-4000-8000-000000000002',18,150,0,'c'),
 ('d5100000-0000-4000-8000-000000000004','d5200000-0000-4000-8000-000000000003',18,150,0,'d'))
 v(actor,team,hit_count,points,offset_n,tag);
INSERT INTO farm_v2_terrace.team_weeks_v1(week,team_id) SELECT DISTINCT :'week'::date,team FROM scope_664;
SELECT farm_v2_terrace.seed_sealed_team_grid_v1(:'week'::date,team_id)
FROM farm_v2_terrace.team_weeks_v1;
CREATE TEMP TABLE hit_664 AS
 SELECT actor,team,points,tag||'-'||n request_key,:'week'::date+((n-1)/3) day_key,
 (1+(n-1)%3)::smallint ordinal, (offset_n+n)::smallint week_ord,
 ((:'week'::date+((n-1)/3))+time '09:00'+n*interval '1 second') AT TIME ZONE 'Asia/Taipei' at_time
 FROM scope_664 CROSS JOIN LATERAL generate_series(1,hit_count) g(n);
BEGIN;
INSERT INTO farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt,completed_at)
 SELECT actor,request_key,team,:'week',1,'tap','{}',jsonb_build_object('status','ok','kind','mark','damage',points),at_time FROM hit_664;
INSERT INTO farm_v2_terrace.personal_score_receipts_v1
 SELECT actor,request_key,team,:'week',day_key,ordinal,week_ord,1,points FROM hit_664;
COMMIT;
\ir ../../deploy/farm-v2-api/migrations/terrace-break-week-snapshot-v1-up.sql
INSERT INTO farm_v2_terrace.break_score_occurrence_v1
 SELECT actor,request_key,at_time FROM hit_664 WHERE request_key<>'a-low-1';
DO $incomplete$
BEGIN
 IF farm_v2_terrace.freeze_break_week_v1('2026-12-07')->>'status' IS DISTINCT FROM 'source_incomplete'
 THEN RAISE EXCEPTION 'BREAK_RANK_PUBLISHED_WITHOUT_COMPLETE_SOURCE'; END IF;
END $incomplete$;
INSERT INTO farm_v2_terrace.break_score_occurrence_v1
 SELECT actor,request_key,at_time FROM hit_664 WHERE request_key='a-low-1';
DO $assert$
DECLARE s jsonb; r record;
BEGIN
 s:=farm_v2_terrace.freeze_break_week_v1('2026-12-07');
 IF s->>'status' IS DISTINCT FROM 'frozen' OR s IS DISTINCT FROM farm_v2_terrace.freeze_break_week_v1('2026-12-07')
 OR (SELECT count(*) FROM farm_v2_terrace.break_week_places_v1)<>4
 THEN RAISE EXCEPTION 'BREAK_RANK_SNAPSHOT_REPLAY_OR_MULTITEAM'; END IF;
 SELECT * INTO r FROM farm_v2_terrace.break_week_places_v1 WHERE actor_id='d5100000-0000-4000-8000-000000000001';
 IF (r.place,r.score,r.team_id,r.approved_top_ten_threshold) IS DISTINCT FROM
   (1,3000,'d5200000-0000-4000-8000-000000000002'::uuid,2750) THEN RAISE EXCEPTION 'BREAK_RANK_CROSS_TEAM_SUM'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.break_week_places_v1 WHERE place=2 AND score=2736 AND approved_top_ten_threshold=2750)
 OR (SELECT count(*) FROM farm_v2_terrace.break_week_places_v1 WHERE place=3 AND score=2700 AND exact_tie AND approved_top_ten_threshold=2700)<>2
 THEN RAISE EXCEPTION 'BREAK_RANK_THRESHOLD_OR_EXACT_TIE_DRIFT'; END IF;
 BEGIN
  UPDATE farm_v2_terrace.personal_score_receipts_v1 SET effective_base_breaks=1;
  RAISE EXCEPTION 'BREAK_SOURCE_WAS_EDITABLE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_BREAK_SOURCE_IMMUTABLE' THEN RAISE; END IF;
 END;
 IF has_function_privilege('farm_v2_runtime','farm_v2_terrace.freeze_break_week_v1(date)','EXECUTE')
 THEN RAISE EXCEPTION 'BREAK_RANK_OWNER_SCOPE_REQUIRED'; END IF;
END $assert$;
\echo TERRACE_BREAK_RANK_NATIVE_SNAPSHOT_PG16_PASS

\if :{?rank_chest_preparation}
\ir break-chest-preparation.pg16.sql
\endif
