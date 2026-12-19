CREATE FUNCTION pg_temp.good(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %',msg; END IF; RAISE NOTICE 'PASS %',msg; END $$;
SELECT pg_temp.good(farm_v2_terrace.redeem_periodic_fruit_at('31000000-0000-4000-8000-000000000001',
 'aaaaaaaa-0000-4000-8000-000000000001','protection-talisman',1,'41000000-0000-4000-8000-000000000001','2026-12-14 09:00+08')->>'status'='ok','native old protection talisman credited before installation');
CREATE TEMP TABLE saved_balances AS TABLE public.farm_v2_consumable_balances;
CREATE TEMP TABLE saved_ledger AS TABLE public.farm_v2_consumable_ledger;
INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed) VALUES
 ('30000000-0000-4000-8000-000000000001','2026-12-14',ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true);
INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES
 ('30000000-0000-4000-8000-000000000001','2026-12-14','31000000-0000-4000-8000-000000000001','2026-12-14 08:00+08');
