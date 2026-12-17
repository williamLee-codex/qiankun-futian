\set ON_ERROR_STOP on
DO $local$
BEGIN
 IF current_database()<>'farm_break_medals_pg16'
  OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
END $local$;
BEGIN;
\ir fixture-bootstrap.sql
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-sealed-private.sql
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-rank-publication-private.sql
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-break-medals-verified-read.review.sql
DO $fixture$
DECLARE
 actor uuid:='d2000000-0000-4000-8000-000000000001';
 empty_actor uuid:='d2000000-0000-4000-8000-000000000002';
 unverified uuid:='d2000000-0000-4000-8000-000000000003';
 week date:=date_trunc('week',(now() AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date;
 payout uuid; chest uuid; r jsonb; at_time timestamptz;
BEGIN
 INSERT INTO auth.users(id) VALUES(actor),(empty_actor),(unverified);
 INSERT INTO core.users(auth_user_id,status) VALUES(actor,'active'),(empty_actor,'active'),(unverified,'active');
 INSERT INTO public.core_wallets(owner_id,status) VALUES(actor,'active'),(empty_actor,'active'),(unverified,'active');
 INSERT INTO public.farm_v2_player_state(user_id) VALUES(actor::text),(empty_actor::text),(unverified::text);
 -- Two settled, actually awarded championship weeks. Opening the first
 -- chest cannot remove honorary progress.
 FOR i IN 2..3 LOOP
  payout:=gen_random_uuid();at_time:=((week-(i*7)+7)+time '05:01') AT TIME ZONE 'Asia/Taipei';
  INSERT INTO farm_v2_terrace_sealed_private.rank_receipt VALUES(payout,actor,week-i*7,'breaks',1,repeat('a',64),gen_random_uuid(),1,at_time);
  INSERT INTO farm_v2_terrace_sealed_private.rank_receipt_item VALUES(payout,1,'X','vermilion_fruit',1,1);
  r:=farm_v2_terrace_sealed_private.seal_published_rank(payout,1::smallint);
  IF i=2 THEN
   chest:=(r->>'chest_id')::uuid;
   INSERT INTO farm_v2_terrace_sealed_private.opened_evidence(chest_id,owner_id,source_kind,native_receipt,receipt_ordinal,opened_at)
    VALUES(chest,actor,'rank',gen_random_uuid(),1,at_time+interval '1 minute');
  END IF;
 END LOOP;
 -- A different board, a runner-up, an unsealed item, and an in-progress
 -- week all have private receipt rows but none are a completed break win.
 FOR i IN 4..7 LOOP
  payout:=gen_random_uuid();at_time:=((week-(i*7)+7)+time '05:01') AT TIME ZONE 'Asia/Taipei';
  INSERT INTO farm_v2_terrace_sealed_private.rank_receipt VALUES(payout,actor,CASE WHEN i=7 THEN week ELSE week-i*7 END,
    CASE WHEN i=4 THEN 'marks' ELSE 'breaks' END,CASE WHEN i=5 THEN 2 ELSE 1 END,repeat('a',64),gen_random_uuid(),1,at_time);
  INSERT INTO farm_v2_terrace_sealed_private.rank_receipt_item VALUES(payout,1,'X','vermilion_fruit',1,1);
  IF i<>6 THEN PERFORM farm_v2_terrace_sealed_private.seal_published_rank(payout,1::smallint); END IF;
 END LOOP;
 INSERT INTO farm_v2_terrace_sealed_private.source_watermark VALUES
  (actor,'rank',gen_random_uuid(),gen_random_uuid(),now()),
  (empty_actor,'rank',gen_random_uuid(),gen_random_uuid(),now());
END $fixture$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $assertions$
DECLARE x jsonb;
BEGIN
 x:=public.farm_v2_read_break_championships_v1('d2000000-0000-4000-8000-000000000001');
 IF x IS DISTINCT FROM '{"authority":"eligible_settled_break_championships","actorId":"d2000000-0000-4000-8000-000000000001","wins":2}'::jsonb
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MEDALS_WRONG_TALLY'; END IF;
 IF public.farm_v2_read_break_championships_v1('d2000000-0000-4000-8000-000000000002')->>'wins' IS DISTINCT FROM '0'
  OR public.farm_v2_read_break_championships_v1('d2000000-0000-4000-8000-000000000003') IS NOT NULL
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MEDALS_FALSE_ZERO'; END IF;
 IF has_function_privilege('anon','public.farm_v2_read_break_championships_v1(uuid)','EXECUTE')
  OR has_function_privilege('authenticated','public.farm_v2_read_break_championships_v1(uuid)','EXECUTE')
  OR has_schema_privilege(current_user,'farm_v2_terrace_sealed_private','USAGE')
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MEDALS_ACL_LEAK'; END IF;
END $assertions$;
RESET SESSION AUTHORIZATION;
ROLLBACK;
\echo TERRACE_BREAK_MEDALS_NATIVE_PG16_PASS
