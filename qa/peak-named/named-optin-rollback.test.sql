\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
 IF current_database() <> 'farm_peak_named_rollback_qa'
    OR current_user <> 'postgres' OR session_user <> current_user
    OR pg_catalog.inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR pg_catalog.to_regnamespace('farm_v2_rank') IS NOT NULL
    OR pg_catalog.to_regnamespace('farm_peak_named_qa') IS NOT NULL
    OR pg_catalog.to_regrole('farm_peak_qa_william_synthetic') IS NOT NULL
 THEN RAISE EXCEPTION 'PEAK_NAMED_QA_WRONG_SCOPE'; END IF;
END $$;
CREATE ROLE farm_peak_qa_william_synthetic NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE SCHEMA farm_v2_rank;
REVOKE ALL ON SCHEMA farm_v2_rank FROM PUBLIC;
CREATE TABLE farm_v2_rank.control(scoring_enabled boolean NOT NULL);
CREATE TABLE farm_v2_rank.participants(member_id uuid PRIMARY KEY,is_test boolean NOT NULL);
CREATE TABLE farm_v2_rank.achievement_defs(achievement_key text PRIMARY KEY,label text NOT NULL);
CREATE TABLE farm_v2_rank.achievement_facts(member_id uuid,achievement_key text,source_key text,PRIMARY KEY(member_id,achievement_key));
CREATE TABLE farm_v2_rank.achievements(member_id uuid,achievement_key text,earned_at timestamptz,place bigint,PRIMARY KEY(member_id,achievement_key),UNIQUE(achievement_key,place));
CREATE TABLE farm_v2_rank.test_achievement_eligibility(member_id uuid,achievement_key text,PRIMARY KEY(member_id,achievement_key));
CREATE TABLE farm_v2_rank.peak_capture_control(capture_enabled boolean,go_live_at timestamptz);
SELECT set_config('check_function_bodies','off',true);
\i :original_source
SELECT set_config('check_function_bodies','on',true);
INSERT INTO farm_v2_rank.control VALUES(true);
INSERT INTO farm_v2_rank.peak_capture_control VALUES(true,clock_timestamp());
INSERT INTO farm_v2_rank.participants VALUES ('d7310000-0000-4000-8000-000000000001',true),('d7310000-0000-4000-8000-000000000002',false);
INSERT INTO farm_v2_rank.achievement_defs VALUES ('farm_complete','Isolated known-qualified fact');
-- Existing qualified state is a synthetic fixture, not a credential or a real award.
INSERT INTO farm_v2_rank.achievement_facts VALUES ('d7310000-0000-4000-8000-000000000001','farm_complete','synthetic-fixture');
\ir named-optin-review.sql
SET SESSION AUTHORIZATION farm_peak_qa_william_synthetic;
DO $$
DECLARE actor uuid:='d7310000-0000-4000-8000-000000000001';
BEGIN
 BEGIN PERFORM farm_peak_named_qa.set_entry('d7310000-0000-4000-8000-000000000002','farm_complete',true,'request-1');
   RAISE EXCEPTION 'FOREIGN_ACTOR_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM farm_peak_named_qa.set_entry(actor,'farm_complete',true,'not-owner-issued');
   RAISE EXCEPTION 'UNKNOWN_REQUEST_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   IF farm_peak_named_qa.set_entry(actor,'farm_complete',true,'request-1') IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FIRST_PLACE_EXPECTED'; END IF;
   RAISE EXCEPTION 'SYNTHETIC_RETRY_ROLLBACK' USING ERRCODE='P1234';
 EXCEPTION WHEN SQLSTATE 'P1234' THEN NULL; END;
 IF farm_peak_named_qa.set_entry(actor,'farm_complete',true,'request-1') IS DISTINCT FROM 1
    OR farm_peak_named_qa.set_entry(actor,'farm_complete',true,'request-1') IS DISTINCT FROM 1
 THEN RAISE EXCEPTION 'RETRY_NOT_STABLE'; END IF;
 BEGIN PERFORM farm_peak_named_qa.set_entry(actor,'farm_complete',false,'request-1');
   RAISE EXCEPTION 'CHANGED_REQUEST_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM farm_v2_rank.achievements;
   RAISE EXCEPTION 'PRIVATE_RANK_SCHEMA_GRANTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
DO $$
BEGIN
 BEGIN
   SET CONSTRAINTS farm_peak_named_qa.rollback_only IMMEDIATE;
   RAISE EXCEPTION 'ROLLBACK_ONLY_TRIGGER_MISSING';
 EXCEPTION WHEN SQLSTATE 'P4242' THEN NULL; END;
 IF (SELECT count(*) FROM farm_v2_rank.achievements) <> 1
 OR (SELECT count(*) FROM farm_peak_named_qa.approved WHERE done) <> 1 THEN RAISE EXCEPTION 'MULTIPLE_WRITES'; END IF;
END $$;
ROLLBACK;
DO $$
BEGIN
 IF to_regnamespace('farm_peak_named_qa') IS NOT NULL OR to_regnamespace('farm_v2_rank') IS NOT NULL OR to_regrole('farm_peak_qa_william_synthetic') IS NOT NULL THEN
 RAISE EXCEPTION 'PEAK_QA_RESIDUE'; END IF;
END $$;
SELECT 'PEAK_NAMED_OPTIN_ROLLBACK_PG16_PASS' AS result;
