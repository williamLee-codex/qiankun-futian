-- Replace two Farm V2 catalog rewards; no progress, asset or receipt writes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

DO $expected_before$
BEGIN
 IF NOT COALESCE((SELECT md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g')))='4a788eb7d7f4cf0696711bdc72017afa' FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure('public.farm_v2_task_definitions()') AND provolatile='i' AND NOT prosecdef),false)
    OR NOT COALESCE((SELECT md5(btrim(regexp_replace(prosrc,'[[:space:]]+',' ','g'))) IN ('5b013b625ee114f534550fc7b6dcb76d','f55ec6d6187fcb74fe55a639a760c634') FROM pg_catalog.pg_proc
   WHERE oid=to_regprocedure('public.farm_v2_task_rows(text,text,date)') AND provolatile='s' AND NOT prosecdef),false)
 THEN RAISE EXCEPTION 'FARM_WEEKLY_SWAP_SOURCE_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.farm_v2_task_definitions() WHERE period='weekly' AND task_id='feed' AND target=5 AND item='instant_harvest' AND quantity=3 AND available)
    OR NOT EXISTS(SELECT 1 FROM public.farm_v2_task_definitions() WHERE period='weekly' AND task_id='all' AND target=6 AND item='coins' AND quantity=50 AND available)
 THEN RAISE EXCEPTION 'FARM_WEEKLY_SWAP_UNEXPECTED_BASELINE'; END IF;
END $expected_before$;

CREATE OR REPLACE FUNCTION public.farm_v2_task_definitions()
RETURNS TABLE(period text,ord integer,task_id text,target integer,item text,quantity integer,available boolean)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 VALUES ('daily',1,'plant',1,'coins',3,true),('daily',2,'harvest',1,'coins',3,true),
 ('daily',3,'trade',1,'coins',3,true),('daily',4,'all',3,'coins',6,true),
 ('weekly',1,'visit',10,'farm_protection_1h',8,true),('weekly',2,'borrow',5,'double_harvest',5,true),
 ('weekly',3,'feed',5,'coins',20,true),('weekly',4,'talisman',3,'random_yellow_pot',2,true),
 ('weekly',5,'synthesize',1,'spirit_sand',3,true),('weekly',6,'assist',10,'jade_marrow',1,true),
 ('weekly',7,'all',6,'instant_harvest',3,true)
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_task_rows(p_user text,p_period text,p_key date)
RETURNS TABLE(ord integer,task_id text,target integer,progress integer,item text,quantity integer,available boolean,complete boolean,claimed boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH base AS (
 SELECT d.*,CASE WHEN d.available THEN (SELECT count(*)::integer FROM (
    SELECT 1 FROM public.farm_v2_task_event e
    WHERE e.user_id=p_user AND e.event_type=d.task_id
    AND e.occurred_at >= (p_key+time '05:00') AT TIME ZONE 'Asia/Taipei'
    AND e.occurred_at < (p_key+CASE p_period WHEN 'daily' THEN 1 ELSE 7 END+time '05:00') AT TIME ZONE 'Asia/Taipei'
    LIMIT d.target) matches) ELSE 0 END AS progress
 FROM public.farm_v2_task_definitions() d WHERE d.period=p_period AND d.task_id<>'all'
 ), rows AS (
 SELECT b.ord,b.task_id,b.target,b.progress,b.item,b.quantity,b.available FROM base b
 UNION ALL
 SELECT d.ord,d.task_id,d.target,(SELECT count(*)::integer FROM base b WHERE b.progress>=b.target),
 d.item,d.quantity,NOT EXISTS(SELECT 1 FROM base b WHERE NOT b.available)
 FROM public.farm_v2_task_definitions() d WHERE d.period=p_period AND d.task_id='all'
 )
 SELECT r.ord,r.task_id,r.target,r.progress,
 CASE WHEN receipt.historical THEN c.reward->>'item' ELSE r.item END,
 CASE WHEN receipt.historical THEN (c.reward->>'quantity')::integer ELSE r.quantity END,
 r.available,r.progress>=r.target,c.task_id IS NOT NULL FROM rows r
 LEFT JOIN public.farm_v2_task_claim c ON c.user_id=p_user AND c.period=p_period AND c.period_key=p_key AND c.task_id=r.task_id
 CROSS JOIN LATERAL (
   SELECT p_period='weekly' AND r.task_id IN ('feed','all')
     AND c.reward->>'item' IN ('coins','instant_harvest')
     AND c.reward->>'quantity' ~ '^[0-9]{1,9}$' AS historical
 ) receipt
 ORDER BY r.ord
$$;
COMMIT;
