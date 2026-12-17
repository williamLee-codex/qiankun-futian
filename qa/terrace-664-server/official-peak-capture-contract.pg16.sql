-- Only synthetic fixtures in the sealed-terrain runner's loopback database.
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
CREATE SCHEMA farm_v2_rank;
CREATE TABLE farm_v2_rank.control(scoring_enabled boolean NOT NULL);
CREATE TABLE farm_v2_rank.peak_capture_control(capture_enabled boolean NOT NULL,go_live_at timestamptz);
CREATE TABLE farm_v2_rank.participants(member_id uuid PRIMARY KEY,is_test boolean NOT NULL);
CREATE TABLE farm_v2_rank.achievement_defs(achievement_key text PRIMARY KEY,label text NOT NULL);
CREATE TABLE farm_v2_rank.achievement_facts(member_id uuid REFERENCES farm_v2_rank.participants,achievement_key text REFERENCES farm_v2_rank.achievement_defs,
 source_key text NOT NULL,PRIMARY KEY(member_id,achievement_key),UNIQUE(source_key));
CREATE TABLE farm_v2_rank.achievements(member_id uuid,achievement_key text,earned_at timestamptz NOT NULL,place bigint NOT NULL,
 PRIMARY KEY(member_id,achievement_key), UNIQUE(achievement_key,place),
 FOREIGN KEY(member_id,achievement_key) REFERENCES farm_v2_rank.achievement_facts);
CREATE TABLE farm_v2_rank.test_achievement_eligibility(member_id uuid,achievement_key text,PRIMARY KEY(member_id,achievement_key));
CREATE TABLE farm_v2_rank.merit_events(member_id uuid,species smallint,command jsonb);
CREATE TABLE farm_v2_rank.merit_totals(member_id uuid PRIMARY KEY,permanent_aura bigint);
CREATE TABLE public.farm_v2_authorization_attempt(id uuid PRIMARY KEY,user_id text NOT NULL,request_id text NOT NULL,action text NOT NULL,state text NOT NULL);
CREATE TABLE public.farm_v2_paid_operations(id uuid PRIMARY KEY,user_id uuid NOT NULL,request_id text NOT NULL,action text NOT NULL,state text NOT NULL,qualification bigint NOT NULL);
\ir original-peak-capture.pg16.sql
REVOKE ALL ON SCHEMA farm_v2_rank FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON FUNCTION public.farm_v2_note_peak_state(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_note_peak_state(uuid,text,text) TO farm_v2_runtime;
GRANT SELECT ON public.farm_v2_authorization_attempt TO farm_v2_runtime;

INSERT INTO farm_v2_rank.control VALUES(true);
INSERT INTO farm_v2_rank.peak_capture_control VALUES(false,NULL);
INSERT INTO farm_v2_rank.achievement_defs VALUES ('farm_complete','福田圓滿'),('divine_plants','六植封神'),('aura_complete','靈韻圓滿'),
 ('all_beasts','四獸齊聚'),('all_formations','三陣歸元'),('collection_complete','琳琅滿閣'),('heaven_complete','天道圓滿');
CREATE TEMP TABLE peak_fixture(actor uuid,permit uuid,label text,is_test boolean,land_count integer);
INSERT INTO peak_fixture VALUES
 ('d7310000-0000-4000-8000-000000000001','d7310000-0000-4000-8000-000000000011','test-subject',true,6),
 ('d7310000-0000-4000-8000-000000000002','d7310000-0000-4000-8000-000000000012','normal-subject',false,6),
 ('d7310000-0000-4000-8000-000000000003','d7310000-0000-4000-8000-000000000013','rollback-subject',false,5);
INSERT INTO farm_v2_rank.participants SELECT actor,is_test FROM peak_fixture;
INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 SELECT actor::text,'{}',jsonb_build_object('workshop',jsonb_build_object(
  'pots',(SELECT jsonb_agg(jsonb_build_object('id','native-pot-'||s::text,'species',s,'grade','神','displayed',true)) FROM generate_series(1,6) s),
  'formations','[{"id":"FORMATION_XUANLING_188","expiresAt":null},{"id":"FORMATION_JIUXIAO_288","expiresAt":null},{"id":"FORMATION_PREMIUM_V2","expiresAt":null}]'::jsonb,
  'decor',(SELECT jsonb_agg(jsonb_build_object('id','native-decor-'||s::text,'catalogId','DF'||to_char(s,'FM000'),'acquiredAt',s)) FROM generate_series(1,18) s),
  'decorGallery',(SELECT jsonb_object_agg('DF'||to_char(s,'FM000'),s) FROM generate_series(1,18) s)
 )),'{}','{"owned":["尋星犬","辟邪狻猊"]}','{}' FROM peak_fixture;
INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT actor::text,n,'unlocked',n<=land_count FROM peak_fixture CROSS JOIN generate_series(1,6) n;
INSERT INTO public.farm_v2_authorization_attempt SELECT permit,actor::text,label,'POST:/farm/v2/workshop','OPEN' FROM peak_fixture;
INSERT INTO public.farm_v2_paid_operations SELECT permit,actor,label,'POST:/farm/v2/workshop','OPEN',799 FROM peak_fixture;

DO $hash$
BEGIN
 IF encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_note_peak_state(uuid,text,text)'::regprocedure),'UTF8')),'hex')
 IS DISTINCT FROM '2867bc16641e92362c74ca75832f4d630b5cc015818411449e813ffe47c88f26'
 OR encode(sha256(convert_to(pg_get_functiondef('farm_v2_rank.peak_award_plan(text,bigint)'::regprocedure),'UTF8')),'hex')
 IS DISTINCT FROM 'e087eaefbbf1aafff05cca1cf4ec4b445c3b6aab4b56cac0e0020f57413f3f01'
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(role)
   WHERE has_function_privilege(r.role,'public.farm_v2_note_peak_state(uuid,text,text)','EXECUTE'))
 THEN RAISE EXCEPTION 'PEAK_ORIGINAL_FINGERPRINT_OR_ACL'; END IF;
END $hash$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $paused$
BEGIN
 IF public.farm_v2_note_peak_state('d7310000-0000-4000-8000-000000000012','d7310000-0000-4000-8000-000000000002','normal-subject') IS DISTINCT FROM 'paused'
 THEN RAISE EXCEPTION 'PEAK_PRELAUNCH_GRANTED'; END IF;
END $paused$;
RESET SESSION AUTHORIZATION;
DO $pre$
BEGIN
 IF EXISTS(SELECT FROM farm_v2_rank.achievement_facts) OR EXISTS(SELECT FROM farm_v2_rank.achievements)
 THEN RAISE EXCEPTION 'PEAK_PRELAUNCH_ROWS'; END IF;
END $pre$;
-- Explicit test activation only. No production clock change.
SELECT farm_v2_rank.set_peak_capture(true,clock_timestamp());
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $claims$
BEGIN
 BEGIN
  PERFORM public.farm_v2_note_peak_state('d7310000-0000-4000-8000-000000000012','d7310000-0000-4000-8000-000000000001','test-subject');
  RAISE EXCEPTION 'PEAK_WRONG_PERMIT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 IF public.farm_v2_note_peak_state('d7310000-0000-4000-8000-000000000011','d7310000-0000-4000-8000-000000000001','test-subject') IS DISTINCT FROM 'verified'
 OR public.farm_v2_note_peak_state('d7310000-0000-4000-8000-000000000012','d7310000-0000-4000-8000-000000000002','normal-subject') IS DISTINCT FROM 'verified'
 THEN RAISE EXCEPTION 'PEAK_QUALIFIED_SOURCE_NOT_ACCEPTED'; END IF;
END $claims$;
RESET SESSION AUTHORIZATION;
DO $results$
DECLARE a uuid:='d7310000-0000-4000-8000-000000000001'; b uuid:='d7310000-0000-4000-8000-000000000002';
 plan jsonb;
BEGIN
 IF (SELECT count(*) FROM farm_v2_rank.achievement_facts WHERE member_id=a)<>7
 OR EXISTS(SELECT FROM farm_v2_rank.achievements WHERE member_id=a)
 OR (SELECT count(*) FROM farm_v2_rank.achievements WHERE member_id=b AND place=1)<>7
 THEN RAISE EXCEPTION 'PEAK_TEST_OPT_IN_OR_SEVEN_SOURCES'; END IF;
 IF farm_v2_rank.set_peak_source_opt_in(a,'farm_complete',true,'d7310000-0000-4000-8000-000000000011','test-subject') IS DISTINCT FROM 2::bigint
 THEN RAISE EXCEPTION 'PEAK_TEST_OPT_IN_NOT_AWARDED'; END IF;
 PERFORM farm_v2_rank.set_peak_source_opt_in(a,'farm_complete',false,NULL,'test-subject');
 IF (SELECT count(*) FROM farm_v2_rank.achievements WHERE (member_id,achievement_key,place)=(a,'farm_complete',2))<>1
 THEN RAISE EXCEPTION 'PEAK_OPT_OUT_REVOKED_FOREVER_AWARD'; END IF;
 plan:=farm_v2_rank.peak_award_plan('farm_complete',1);
 IF plan->>'title'<>'至尊' OR plan #>> '{resources,crystals}'<>'5' OR plan #>> '{decoration,label}'<>'乾坤豐穰鼎'
 OR farm_v2_rank.peak_award_plan('farm_complete',101)->>'title'<>'圓滿修士'
 THEN RAISE EXCEPTION 'PEAK_REWARD_SPEC_DRIFT'; END IF;
END $results$;
BEGIN;
UPDATE public.farm_v2_land SET access_active=true WHERE user_id='d7310000-0000-4000-8000-000000000003' AND land_id=6;
SET SESSION AUTHORIZATION farm_v2_runtime;
SELECT public.farm_v2_note_peak_state('d7310000-0000-4000-8000-000000000013','d7310000-0000-4000-8000-000000000003','rollback-subject');
ROLLBACK;
SET SESSION AUTHORIZATION farm_v2_runtime;
SELECT public.farm_v2_note_peak_state('d7310000-0000-4000-8000-000000000012','d7310000-0000-4000-8000-000000000002','normal-subject');
RESET SESSION AUTHORIZATION;
DO $rollback$
BEGIN
 IF EXISTS(SELECT FROM public.farm_v2_land WHERE user_id='d7310000-0000-4000-8000-000000000003' AND land_id=6 AND access_active)
 OR EXISTS(SELECT FROM farm_v2_rank.achievement_facts WHERE member_id='d7310000-0000-4000-8000-000000000003')
 OR (SELECT count(*) FROM farm_v2_rank.achievements)<>8
 THEN RAISE EXCEPTION 'PEAK_ATOMIC_ROLLBACK_OR_DUPLICATE'; END IF;
END $rollback$;
SELECT 'FARM_PEAK_ORIGINAL_CAPTURE_AUTHORITY_ISOLATED_PG16_PASS';
