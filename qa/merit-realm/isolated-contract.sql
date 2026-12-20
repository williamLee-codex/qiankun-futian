
\set ON_ERROR_STOP on
-- Run only on a disposable isolated PostgreSQL: prerequisite roles, auth,
-- local bank (0004), donation (0017/0022), and the following Core seams.
CREATE TABLE public.farm_v2_player_state(user_id text PRIMARY KEY,warehouse_state jsonb NOT NULL,updated_at timestamptz);
CREATE TABLE public.merit_test_crystal_ledger(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,request text UNIQUE,amount int);
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) RETURNS uuid LANGUAGE sql AS $$ SELECT $1::uuid $$;
CREATE FUNCTION public.core_wallet_apply_transaction(uuid,int,text,text,text,text,text,text,uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE tx uuid;
BEGIN
  IF $3<>'crystal' OR $4<>'credit' THEN RAISE EXCEPTION 'bad request'; END IF;
  IF $1='00000000-0000-4000-a000-000000000002' AND $7='2' THEN
    RETURN '{"result_status":false}'::jsonb;
  END IF;
  INSERT INTO public.merit_test_crystal_ledger(user_id,request,amount) VALUES($1,$5,$2) RETURNING id INTO tx;
  RETURN jsonb_build_object('result_status','created','transaction',
    jsonb_build_object('id',tx,'free_crystal_amount',$2,'paid_crystal_amount',0));
END; $$;
\ir ../../lib/db/migrations/0023_farm_v2_merit_realm_rewards.sql
DO $$
DECLARE
  a uuid:='00000000-0000-4000-a000-000000000001'; b uuid:='00000000-0000-4000-a000-000000000002';
  req uuid:='00000000-0000-4000-a000-000000000011'; nxt uuid:='00000000-0000-4000-a000-000000000012';
  x jsonb; inv jsonb;
BEGIN
  INSERT INTO auth.users VALUES(a),(b);
  INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES(a,10000010),(b,1000);
  INSERT INTO public.farm_v2_player_state(user_id,warehouse_state) VALUES
    (a,'{"workshop":{"materials":{"other":9}}}'),(b,'{}');
  PERFORM set_config('TimeZone','America/Los_Angeles',true);
  x:=public.farm_v2_merit_donate(a,req,10000000,'2026-02-01 00:00:00Z');
  IF x->>'month' IS DISTINCT FROM '2026-02-01' OR jsonb_array_length(x->'rewards') IS DISTINCT FROM 15 THEN
    RAISE EXCEPTION 'all boundaries / UTC month failed: %',x;
  END IF;
  IF x IS DISTINCT FROM public.farm_v2_merit_donate(a,req,10000000,'2026-04-01 00:00:00Z') THEN RAISE EXCEPTION 'replay changed receipt'; END IF;
  IF (SELECT count(*) FROM farm_v2_bank.ledger WHERE user_id=a AND direction='debit')<>1 THEN RAISE EXCEPTION 'duplicate debit'; END IF;
  IF (SELECT coalesce(sum(amount),0) FROM public.merit_test_crystal_ledger WHERE user_id=a)<>87 THEN RAISE EXCEPTION 'bad crystal total'; END IF;
  IF (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=a)<>10780 THEN RAISE EXCEPTION 'bad coin total'; END IF;
  IF public.farm_v2_merit_owned_realms(a) IS DISTINCT FROM
    '{"medals":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15],"furnishings":["GD01","GD02","GD03","GD04","GD05","GD06"]}'::jsonb
    THEN RAISE EXCEPTION 'bad permanent ownership'; END IF;
  SELECT warehouse_state#>'{workshop,materials}' INTO inv FROM public.farm_v2_player_state WHERE user_id=a::text;
  IF inv IS DISTINCT FROM '{"蘊靈砂":849,"九霄玉髓":849,"other":9}'::jsonb THEN RAISE EXCEPTION 'bad inventory: %',inv; END IF;
  x:=public.farm_v2_merit_donate(a,nxt,1,'2026-03-01 00:00:00Z');
  IF x->>'month' IS DISTINCT FROM '2026-03-01' OR x->>'meritTotal' IS DISTINCT FROM '10000001'
    OR x->'rewards' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'new month / no further grant failed'; END IF;
  BEGIN
    PERFORM public.farm_v2_merit_donate(b,req,500,'2026-02-01 00:00:00Z');
    RAISE EXCEPTION 'expected grant failure';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'MERIT_REWARD_FREE_CRYSTAL_FAILED' THEN RAISE; END IF;
  END;
  IF (SELECT balance FROM farm_v2_bank.wallets WHERE user_id=b)<>1000
    OR EXISTS (SELECT 1 FROM public.farm_v2_merit_donations WHERE user_id=b)
    OR EXISTS (SELECT 1 FROM public.farm_v2_merit_realm_awards WHERE user_id=b)
    OR EXISTS (SELECT 1 FROM public.merit_test_crystal_ledger WHERE user_id=b)
    OR EXISTS (SELECT 1 FROM farm_v2_bank.ledger WHERE user_id=b)
    OR (SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=b::text)<>'{}'::jsonb
    THEN RAISE EXCEPTION 'partial effects after failed second grant'; END IF;
  IF has_function_privilege('anon','public.farm_v2_merit_owned_realms(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.farm_v2_merit_owned_realms(uuid)','EXECUTE')
    OR has_function_privilege('farm_v2_runtime','public.farm_v2_merit_award_realms(uuid,uuid,integer,integer)','EXECUTE')
    OR has_table_privilege('farm_v2_runtime','public.farm_v2_merit_realm_awards','INSERT')
    OR NOT has_function_privilege('farm_v2_runtime','public.farm_v2_merit_owned_realms(uuid)','EXECUTE')
    THEN RAISE EXCEPTION 'merit ACL mismatch'; END IF;
END; $$;
SELECT 'MERIT_REALM_AWARDS_15_LEVELS_REPLAY_ROLLBACK_ACL_PASS' AS result;
