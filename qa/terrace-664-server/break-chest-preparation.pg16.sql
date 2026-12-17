CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY);
INSERT INTO public.core_wallets SELECT DISTINCT actor FROM scope_664;
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user_id text) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $qa$
 SELECT owner_id FROM public.core_wallets WHERE owner_id::text=p_user_id
 AND current_database()='farm_terrace_sealed_local' AND inet_server_addr()='127.0.0.1'::inet
$qa$;
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC;
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-awards-v1-up.sql
BEGIN;
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-rank-publication-private.sql
\ir ../../artifacts/api-server/docs/sql/farm-v2-terrace-dig-policy-private.sql
COMMIT;
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-draw-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-break-chest-preparation-v1-up.sql
DO $closed$
BEGIN
 IF farm_v2_terrace_sealed_private.prepare_break_chest_v1('2026-12-07')->>'status' IS DISTINCT FROM 'paused'
 THEN RAISE EXCEPTION 'BREAK_RANK_CHESTS_WERE_OPEN'; END IF;
END $closed$;
UPDATE farm_v2_terrace_sealed_private.break_chest_policy_v1
 SET enabled=true,policy_id='d5200000-0000-4000-8000-000000000333',first_week='2026-11-30';
DO $ties$
BEGIN
 IF farm_v2_terrace_sealed_private.prepare_break_chest_v1('2026-12-07')->>'status' IS DISTINCT FROM 'tie_requires_authorized_rule'
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt)
 THEN RAISE EXCEPTION 'RANK_EXACT_TIE_RECEIVED_UNAUTHORIZED_PAYOUT'; END IF;
END $ties$;
INSERT INTO farm_v2_terrace.weeks_v1 VALUES('2026-11-30');
INSERT INTO farm_v2_terrace.team_weeks_v1 SELECT '2026-11-30',team_id FROM farm_v2_terrace.team_weeks_v1 WHERE week='2026-12-07';
INSERT INTO farm_v2_terrace.break_week_snapshot_v1 VALUES
 ('2026-11-30','2026-12-07 05:00+08','2026-12-07 05:01+08',59,repeat('3',64));
INSERT INTO farm_v2_terrace.break_week_places_v1 VALUES
 ('2026-11-30','d5100000-0000-4000-8000-000000000001','d5200000-0000-4000-8000-000000000001',1,2800,'2026-12-06 11:00+08',false,2750),
 ('2026-11-30','d5100000-0000-4000-8000-000000000002','d5200000-0000-4000-8000-000000000001',2,2736,'2026-12-06 11:00+08',false,2750),
 ('2026-11-30','d5100000-0000-4000-8000-000000000003','d5200000-0000-4000-8000-000000000002',3,2700,'2026-12-06 12:00+08',false,2700);
INSERT INTO farm_v2_terrace_sealed_private.talisman_pool_policy_v1 VALUES(91,repeat('8',64),true);
INSERT INTO farm_v2_terrace_sealed_private.talisman_pool_weight_v1 VALUES
 (91,'F','T01',2500),(91,'F','T03',2500),(91,'F','T04',2500),(91,'F','T08',2500),
 (91,'L','T02',2000),(91,'L','T05',2000),(91,'L','T06',2000),(91,'L','T09',2000),(91,'L','T11',2000),
 (91,'X','T07',3000),(91,'X','T10',3000),(91,'X','T12',4000);
DO $prepared$
DECLARE r jsonb;
BEGIN
 r:=farm_v2_terrace_sealed_private.prepare_break_chest_v1('2026-11-30');
 IF r->>'status' IS DISTINCT FROM 'prepared_for_mail' OR r->>'receipts' IS DISTINCT FROM '2'
 OR r IS DISTINCT FROM farm_v2_terrace_sealed_private.prepare_break_chest_v1('2026-11-30')
 OR (SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt)<>2
 OR (SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item)<>4
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt WHERE place=2)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r
  JOIN farm_v2_terrace_sealed_private.rank_receipt_item i USING(payout_id)
  WHERE i.tier IS DISTINCT FROM CASE r.place WHEN 1 THEN 'X' WHEN 3 THEN 'L' END)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards)
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace_sealed_private.prepare_break_chest_v1(date)','EXECUTE')
 THEN RAISE EXCEPTION 'BREAK_CHEST_NOT_CORRECTLY_RESERVED_FOR_MAIL'; END IF;
END $prepared$;
\echo TERRACE_BREAK_RANK_CHESTS_RESERVED_NOT_DELIVERED_PG16_PASS

\if :{?mail_original}
\ir break-common-mail.pg16.sql
\endif
