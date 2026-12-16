-- Existing rollback-only QA worker, not a deployment or production cutover.
BEGIN;
SET LOCAL statement_timeout = '55s';
DO $test_only$
BEGIN
 IF current_setting('neon.project_id',true) IS DISTINCT FROM 'cool-heart-51218275'
 OR current_setting('neon.branch_id',true) IS DISTINCT FROM 'br-billowing-star-bi0jjh9p'
 OR current_database()<>'neondb' OR current_user<>'neondb_owner'
 OR (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.farm_v2_rank_mail_preview_qa_v1()')) IS DISTINCT FROM 'f9226374b46966c87a1cfbca933d585b'
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname LIKE 'f90mail_qa_%')
 THEN RAISE EXCEPTION 'RANK_TEST_TARGET_OR_PROCEDURE_CHANGED';
 END IF;
END $test_only$;
SELECT public.farm_v2_rank_mail_preview_qa_v1() AS rank_preview;
ROLLBACK;
SELECT NOT EXISTS(SELECT FROM pg_namespace WHERE nspname LIKE 'f90mail_qa_%')
 AND to_regclass('core.mail_messages') IS NULL
 AND to_regclass('farm_v2_rank.reward_mail_intents') IS NULL AS no_test_residue;
