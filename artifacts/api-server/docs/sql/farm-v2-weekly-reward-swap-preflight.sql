-- Read-only. Match the two hashes before applying the migration.
-- Before: 4a788eb7d7f4cf0696711bdc72017afa 5b013b625ee114f534550fc7b6dcb76d
-- After rollback (also accepted by install): 4a788eb7d7f4cf0696711bdc72017afa f55ec6d6187fcb74fe55a639a760c634
-- After: 327cb5ca961f9f98504e7eda51c52956 f55ec6d6187fcb74fe55a639a760c634
SELECT
 (SELECT md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g'))) FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure('public.farm_v2_task_definitions()') AND provolatile='i' AND NOT prosecdef) AS definitions_hash,
 (SELECT md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g'))) FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure('public.farm_v2_task_rows(text,text,date)') AND provolatile='s' AND NOT prosecdef) AS rows_hash;
