-- Restore previous rewards for future claims only; keep the historical receipt display fix.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

DO $expected_current$
BEGIN
 IF NOT COALESCE((SELECT md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g')))='327cb5ca961f9f98504e7eda51c52956' FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure('public.farm_v2_task_definitions()') AND provolatile='i' AND NOT prosecdef),false)
    OR NOT COALESCE((SELECT md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g')))='f55ec6d6187fcb74fe55a639a760c634' FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure('public.farm_v2_task_rows(text,text,date)') AND provolatile='s' AND NOT prosecdef),false)
 THEN RAISE EXCEPTION 'FARM_WEEKLY_SWAP_SOURCE_DRIFT'; END IF;
END $expected_current$;

CREATE OR REPLACE FUNCTION public.farm_v2_task_definitions()
RETURNS TABLE(period text,ord integer,task_id text,target integer,item text,quantity integer,available boolean)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 VALUES ('daily',1,'plant',1,'coins',3,true),('daily',2,'harvest',1,'coins',3,true),
 ('daily',3,'trade',1,'coins',3,true),('daily',4,'all',3,'coins',6,true),
 ('weekly',1,'visit',10,'farm_protection_1h',8,true),('weekly',2,'borrow',5,'double_harvest',5,true),
 ('weekly',3,'feed',5,'instant_harvest',3,true),('weekly',4,'talisman',3,'random_yellow_pot',2,true),
 ('weekly',5,'synthesize',1,'spirit_sand',3,true),('weekly',6,'assist',10,'jade_marrow',1,true),
 ('weekly',7,'all',6,'coins',50,true)
$$;
COMMIT;
