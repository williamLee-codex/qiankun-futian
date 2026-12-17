\ir ../../lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-personal-score-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-break-week-snapshot-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-mark-effects-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-native-interaction-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-event-fruit-v1-up.sql

\if :{?event_marks}
\ir terrace-approved-event-marks.test.sql
\quit
\endif

-- The local fixture supplies the completed outcome to exercise only its
-- native payout. It does not model production ambient mapping or RNG.
INSERT INTO farm_v2_terrace.weeks_v1 VALUES ('2026-12-14');
INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES
 ('2026-12-14','d6700000-0000-4000-8000-000000000001'),
 ('2026-12-14','d6700000-0000-4000-8000-000000000002');
INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT 'd6700000-0000-4000-8000-00000000001'||n::text,'2026-12-15 01:00:00+08','{}','{}','{}','{}','{}'
 FROM generate_series(1,4) n;
INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at) VALUES
 ('2026-12-14','d6700000-0000-4000-8000-000000000001',1,'d6700000-0000-4000-8000-000000000011',1,'2026-12-15 04:59:00+08'),
 ('2026-12-14','d6700000-0000-4000-8000-000000000001',2,'d6700000-0000-4000-8000-000000000012',1,'2026-12-15 04:59:00+08'),
 ('2026-12-14','d6700000-0000-4000-8000-000000000001',3,'d6700000-0000-4000-8000-000000000013',1,'2026-12-15 05:01:00+08'),
 ('2026-12-14','d6700000-0000-4000-8000-000000000002',1,'d6700000-0000-4000-8000-000000000014',1,'2026-12-15 04:59:00+08');

CREATE FUNCTION pg_temp.fixture_event(p_key text,p_tier text,p_code text,p_label text,p_event uuid)
RETURNS void LANGUAGE plpgsql AS $qa$
DECLARE a uuid:='d6700000-0000-4000-8000-000000000011'; t uuid:='d6700000-0000-4000-8000-000000000001';
 w date:='2026-12-14'; atime timestamptz:='2026-12-15 05:00:00+08';
BEGIN
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,p_key,t,w,1,'event','{"ambient":"ambient-01"}',
  jsonb_build_object('status','ok','event',jsonb_build_object('sprite_code',p_code,'label',p_label,
   'at',floor(extract(epoch FROM atime)*1000)::bigint,'event_id',p_event,'tier',
   array_position(ARRAY['initial','resonance','manifest','descent'],p_tier))));
 INSERT INTO farm_v2_terrace.native_event_interactions_v1
 VALUES(a,p_key,w,t,'2026-12-15','ambient-01',p_tier,NULL,false,atime);
END $qa$;
SELECT pg_temp.fixture_event('historical','initial','initial-03','草木感恩','d6700000-0000-4000-8000-000000000020');
DO $scope$
DECLARE a uuid:='d6700000-0000-4000-8000-000000000011'; t uuid:='d6700000-0000-4000-8000-000000000001';
BEGIN
 IF EXISTS(SELECT FROM (VALUES('authenticated'),('anon'),('service_role'),('farm_v2_runtime')) roles(r)
 WHERE has_function_privilege(r,'farm_v2_terrace.credit_native_event_fruit_v1(uuid,text,uuid,date,smallint)','EXECUTE'))
 THEN RAISE EXCEPTION 'EVENT_FRUIT_ACCESS_BROADENED'; END IF;
 BEGIN
  PERFORM farm_v2_terrace.credit_native_event_fruit_v1(a,'historical',t,'2026-12-14',1::smallint);
  RAISE EXCEPTION 'HISTORIC_PAID';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_EVENT_FRUIT_SOURCE_UNVERIFIED' THEN RAISE; END IF;
 END;
END $scope$;

BEGIN;
SELECT pg_temp.fixture_event('mine','resonance','resonance-04','菩提結緣','d6700000-0000-4000-8000-000000000021');
SELECT pg_temp.fixture_event('team','descent','descent-04','萬物豐盈','d6700000-0000-4000-8000-000000000022');
DO $valid$
DECLARE a uuid:='d6700000-0000-4000-8000-000000000011'; t uuid:='d6700000-0000-4000-8000-000000000001'; reply jsonb;
BEGIN
 reply:=farm_v2_terrace.credit_native_event_fruit_v1(a,'mine',t,'2026-12-14',1::smallint);
 IF reply->>'recipient_count' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'PERSONAL_FRUIT_NOT_ISOLATED'; END IF;
 reply:=farm_v2_terrace.credit_native_event_fruit_v1(a,'team',t,'2026-12-14',1::smallint);
 IF reply->>'recipient_count' IS DISTINCT FROM '2'
 OR reply IS DISTINCT FROM farm_v2_terrace.credit_native_event_fruit_v1(a,'team',t,'2026-12-14',1::smallint)
 THEN RAISE EXCEPTION 'TEAM_FRUIT_NOT_TIME_BOUND_OR_REPLAYED'; END IF;
END $valid$;
COMMIT;

CREATE FUNCTION pg_temp.fail_test_fruit_grant() RETURNS trigger LANGUAGE plpgsql AS $qa$
BEGIN
 IF NEW.user_id='d6700000-0000-4000-8000-000000000012' THEN RAISE EXCEPTION 'QA_FRUIT_GRANT_FAILED'; END IF;
 RETURN NEW;
END $qa$;
CREATE TRIGGER qa_fail_event_fruit BEFORE INSERT ON public.farm_v2_terrace_fruit_grants
 FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_test_fruit_grant();
BEGIN;
SELECT pg_temp.fixture_event('wrong','initial','initial-03','水脈初通','d6700000-0000-4000-8000-000000000023');
DO $invalid$
DECLARE a uuid:='d6700000-0000-4000-8000-000000000011'; t uuid:='d6700000-0000-4000-8000-000000000001';
BEGIN
 BEGIN
  PERFORM farm_v2_terrace.credit_native_event_fruit_v1(a,'wrong',t,'2026-12-14',1::smallint);
  RAISE EXCEPTION 'WRONG_ART_WAS_PAID';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_EVENT_FRUIT_OUTCOME_UNVERIFIED' THEN RAISE; END IF;
 END;
END $invalid$;
ROLLBACK;
BEGIN;
SELECT pg_temp.fixture_event('failed','manifest','manifest-04','地湧金蓮','d6700000-0000-4000-8000-000000000024');
DO $failure$
DECLARE a uuid:='d6700000-0000-4000-8000-000000000011'; t uuid:='d6700000-0000-4000-8000-000000000001';
BEGIN
 BEGIN
  PERFORM farm_v2_terrace.credit_native_event_fruit_v1(a,'failed',t,'2026-12-14',1::smallint);
  RAISE EXCEPTION 'MISSING_ROLLBACK';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'QA_FRUIT_GRANT_FAILED' THEN RAISE; END IF;
 END;
END $failure$;
ROLLBACK;
UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=NULL,occupant_team_lane=NULL,seated_at=NULL
 WHERE (week,team_id,seat_no)=('2026-12-14','d6700000-0000-4000-8000-000000000001',2);
DO $duplicate$
BEGIN
 BEGIN
  PERFORM pg_temp.fixture_event('other-request','manifest','manifest-04','地湧金蓮','d6700000-0000-4000-8000-000000000022');
  RAISE EXCEPTION 'SAME_OCCURRENCE_PUBLISHED_AGAIN';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
END $duplicate$;
DO $final$
DECLARE a uuid:='d6700000-0000-4000-8000-000000000011'; b uuid:='d6700000-0000-4000-8000-000000000012';
 t uuid:='d6700000-0000-4000-8000-000000000001';
BEGIN
 IF (SELECT array[sum(zhu),sum(bodhi),sum(creation)] FROM public.farm_v2_terrace_fruit_grants WHERE user_id=a)
     IS DISTINCT FROM ARRAY[1,2,1]::bigint[]
 OR (SELECT array[sum(zhu),sum(bodhi),sum(creation)] FROM public.farm_v2_terrace_fruit_grants WHERE user_id=b)
     IS DISTINCT FROM ARRAY[1,1,1]::bigint[]
 OR (SELECT count(*) FROM public.farm_v2_terrace_fruit_grants WHERE source LIKE 'terrace_event_v1:%')<>3
 OR (SELECT count(*) FROM farm_v2_terrace.native_event_fruit_v1)<>2
 OR EXISTS(SELECT FROM farm_v2_terrace.native_event_interactions_v1 WHERE request_key IN ('wrong','failed','other-request'))
 OR farm_v2_terrace.credit_native_event_fruit_v1(a,'team',t,'2026-12-14',1::smallint)->>'recipient_count' IS DISTINCT FROM '2'
 THEN RAISE EXCEPTION 'EVENT_FRUIT_BALANCE_OR_REPLAY_DRIFT'; END IF;
END $final$;
SELECT 'FARM_TERRACE_NATIVE_EVENT_FRUIT_PG16_PASS';
