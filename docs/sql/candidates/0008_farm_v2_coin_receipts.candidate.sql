-- 簽到／補簽／全勤金幣改入福田錢包（候選 migration 0008，NOT applied to any shared database）。
--
-- 玩法、獎勵數值、領取資格不動：函式內容逐字保留，只把金幣那一次呼叫換成
-- farm_v2_bank.apply_coin_reward；它回傳與中央交易相同形狀的收據，下游判定不需修改。
-- 全勤的水晶仍走中央錢包（水晶機制不變）。
-- 補償（farm_v2_post_coin_compensation）本來就有 p_wallet_scope='farm' 分支，由呼叫端傳 'farm'。
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only' THEN
   RAISE EXCEPTION 'COIN_RECEIPT_CANDIDATE_ON_ISOLATED_DB'; END IF;
 IF to_regprocedure('farm_v2_bank.post_coin(uuid,text,integer,text,text,text)') IS NULL
 OR to_regclass('public.farm_v2_signin_days') IS NULL
 THEN RAISE EXCEPTION 'COIN_RECEIPT_PREREQUISITE_MISSING'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION farm_v2_bank.farm_reward_reason(p_central_reason text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE p_central_reason
  WHEN 'farm_v2_signin' THEN 'farm_reward_signin'
  WHEN 'farm_v2_signin_makeup' THEN 'farm_reward_signin_makeup'
  WHEN 'farm_v2_signin_perfect' THEN 'farm_reward_signin_perfect'
  WHEN 'farm_v2_compensation' THEN 'farm_reward_compensation'
  WHEN 'farm_v2_activity' THEN 'farm_reward_daily_task'
  WHEN 'farm_v2_crop_exchange' THEN 'farm_crop_exchange'
  WHEN 'farm_v2_chest' THEN 'farm_reward_chest'
  WHEN 'farm_v2_mail' THEN 'farm_reward_mail'
  ELSE NULL END;
$$;

CREATE OR REPLACE FUNCTION farm_v2_bank.apply_coin_reward(p_owner uuid,p_amount integer,p_key text,
  p_central_reason text,p_reference text,p_app text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reason text; r jsonb;
BEGIN
 reason:=farm_v2_bank.farm_reward_reason(p_central_reason);
 IF reason IS NULL THEN RAISE EXCEPTION 'UNKNOWN_FARM_REWARD_SOURCE: %',p_central_reason; END IF;
 r:=farm_v2_bank.post_coin(p_owner,'central:'||p_key,p_amount,'credit',reason,coalesce(p_reference,p_app,''));
 RETURN jsonb_build_object('result_status',CASE WHEN (r->>'duplicate')::boolean THEN 'duplicate' ELSE 'created' END,
   'transaction',jsonb_build_object('id',r->'id'),'coins',r->'coins','wallet','farm');
END $$;
REVOKE ALL ON FUNCTION farm_v2_bank.apply_coin_reward(uuid,integer,text,text,text,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_coin_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date := (now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_amount integer;
 v_owner uuid;
 v_result jsonb;
 v_tx uuid;
begin
 v_amount:=case p_cycle_day
  when 1 then 10 when 4 then 20 when 7 then 30
  when 12 then 30 when 17 then 40 when 22 then 50 when 27 then 60
  else null end;
 if v_amount is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_amount:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  if v_amount is null or v_amount<1 then raise exception 'SIGNIN_SNAPSHOT_QUANTITY_INVALID'; end if;
 end if;
 if v_today-v_cycle.cycle_start_day+1<>p_cycle_day then
   return jsonb_build_object('status','not_today');
 end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id and cycle_number=p_cycle_number and cycle_day=p_cycle_day) then
   return jsonb_build_object('status','already_signed');
 end if;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user_id);
 if v_owner is null then return jsonb_build_object('status','unverified_identity'); end if;
 v_result:=farm_v2_bank.apply_coin_reward(v_owner,v_amount,'farm-v2:signin:'||p_user_id||':'||p_cycle_number||':'||p_cycle_day,
  'farm_v2_signin',p_cycle_number::text||':'||p_cycle_day,'farm_v2_signin');
 if v_result->>'result_status' not in ('created','duplicate') then
   raise exception 'SIGNIN_COIN_WALLET_FAILURE: %',v_result->>'result_status';
 end if;
 v_tx:=(v_result->'transaction'->>'id')::uuid;
 if v_tx is null then raise exception 'SIGNIN_COIN_MISSING_LEDGER_ID'; end if;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,false,v_tx);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,'coins',v_amount,'transactionId',v_tx);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_makeup_coin_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_current integer;
 v_granted integer;
 v_used integer;
 v_amount integer;
 v_owner uuid;
 v_result jsonb;
 v_tx uuid;
begin
 v_amount:=case p_cycle_day when 1 then 10 when 4 then 20 when 7 then 30
  when 12 then 30 when 17 then 40 when 22 then 50 when 27 then 60 else null end;
 if v_amount is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
  where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_amount:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  if v_amount is null or v_amount<1 then raise exception 'SIGNIN_SNAPSHOT_QUANTITY_INVALID'; end if;
 end if;
 v_current:=v_today-v_cycle.cycle_start_day+1;
 if v_current not between 1 and 30 then return jsonb_build_object('status','cycle_inactive'); end if;
 if p_cycle_day>=v_current then return jsonb_build_object('status','not_past_day'); end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id
  and cycle_number=p_cycle_number and cycle_day=p_cycle_day) then
  return jsonb_build_object('status','already_signed'); end if;
 select count(*) into v_granted from public.farm_v2_signin_makeup_grants
  where user_id=p_user_id and cycle_number=p_cycle_number and grant_day<=v_current;
 select count(*) into v_used from public.farm_v2_signin_days
  where user_id=p_user_id and cycle_number=p_cycle_number and is_makeup;
 if v_used>=v_granted then return jsonb_build_object('status','no_makeup_credit'); end if;
 if exists(select 1 from pg_catalog.generate_series(1,p_cycle_day-1) as d
  where not exists(select 1 from public.farm_v2_signin_days s
   where s.user_id=p_user_id and s.cycle_number=p_cycle_number and s.cycle_day=d)) then
  return jsonb_build_object('status','earlier_day_missing'); end if;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user_id);
 if v_owner is null then return jsonb_build_object('status','unverified_identity'); end if;
 v_result:=farm_v2_bank.apply_coin_reward(v_owner,v_amount,'farm-v2:signin:'||p_user_id||':'||p_cycle_number||':'||p_cycle_day,
  'farm_v2_signin_makeup',p_cycle_number::text||':'||p_cycle_day,'farm_v2_signin');
 if v_result->>'result_status' not in ('created','duplicate') then
  raise exception 'SIGNIN_MAKEUP_WALLET_FAILURE: %',v_result->>'result_status'; end if;
 v_tx:=(v_result->'transaction'->>'id')::uuid;
 if v_tx is null then raise exception 'SIGNIN_MAKEUP_MISSING_LEDGER_ID'; end if;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,true,v_tx);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,
  'coins',v_amount,'transactionId',v_tx,'makeupCreditsRemaining',v_granted-v_used-1);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_perfect(p_user_id text, p_cycle_number integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_owner uuid;
 v_count integer;
 v_state jsonb;
 v_materials jsonb;
 v_sand integer;
 v_jade integer;
 v_coin jsonb;
 v_crystal jsonb;
 v_reward jsonb;
 v_coins integer;
 v_crystals integer;
 v_sand_award integer;
 v_jade_award integer;
begin
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.perfect_reward_claimed_at is not null then
  return jsonb_build_object('status','already_claimed'); end if;
 select count(*) into v_count from public.farm_v2_signin_days
 where user_id=p_user_id and cycle_number=p_cycle_number;
 if v_count<>30 then return jsonb_build_object('status','incomplete','signedDays',v_count); end if;
 v_reward:=case when v_cycle.reward_snapshot is null then farm_v2_rewards.signin_v21_catalog()#>'{perfect,0}' else v_cycle.reward_snapshot->'perfect' end;
 v_coins:=(v_reward->>'coins')::integer;
 v_crystals:=(v_reward->>'crystals')::integer;
 v_sand_award:=(v_reward->>'spirit_sand')::integer;
 v_jade_award:=(v_reward->>'jade_marrow')::integer;
 if least(v_coins,v_crystals,v_sand_award,v_jade_award)<1
 or v_coins is null or v_crystals is null or v_sand_award is null or v_jade_award is null
 or (v_reward->>'perfect_attendance_badge')::integer is distinct from 1
 then raise exception 'SIGNIN_SNAPSHOT_PERFECT_INVALID'; end if;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user_id);
 if v_owner is null then return jsonb_build_object('status','unverified_identity'); end if;
 select warehouse_state into v_state from public.farm_v2_player_state where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_materials:=v_state#>'{workshop,materials}';
 if jsonb_typeof(v_materials)<>'object'
 or (v_materials ? '蘊靈砂' and jsonb_typeof(v_materials->'蘊靈砂')<>'number')
 or (v_materials ? '九霄玉髓' and jsonb_typeof(v_materials->'九霄玉髓')<>'number')
 then return jsonb_build_object('status','invalid_inventory'); end if;
 v_sand:=coalesce((v_materials->>'蘊靈砂')::integer,0);
 v_jade:=coalesce((v_materials->>'九霄玉髓')::integer,0);
 if v_sand<0 or v_jade<0 or v_sand>2147483647-v_sand_award or v_jade>2147483647-v_jade_award
 then return jsonb_build_object('status','invalid_inventory'); end if;
 v_coin:=farm_v2_bank.apply_coin_reward(v_owner,v_coins,'farm-v2:signin:perfect:'||p_user_id||':'||p_cycle_number||':coin',
 'farm_v2_signin_perfect',p_cycle_number::text,'farm_v2_signin');
 if v_coin->>'result_status' not in ('created','duplicate')
 or nullif(v_coin#>>'{transaction,id}','') is null then
  raise exception 'PERFECT_COIN_LEDGER_FAILED'; end if;
 v_crystal:=public.core_wallet_apply_transaction(v_owner,v_crystals,'crystal','credit',
 'farm-v2:signin:perfect:'||p_user_id||':'||p_cycle_number||':crystal',
 'farm_v2_signin_perfect',p_cycle_number::text,'farm_v2_signin',null);
 if v_crystal->>'result_status' not in ('created','duplicate')
 or nullif(v_crystal#>>'{transaction,id}','') is null then
  raise exception 'PERFECT_CRYSTAL_LEDGER_FAILED'; end if;
 update public.farm_v2_player_state set warehouse_state=
 jsonb_set(jsonb_set(v_state,'{workshop,materials,蘊靈砂}',to_jsonb(v_sand+v_sand_award),true),
 '{workshop,materials,九霄玉髓}',to_jsonb(v_jade+v_jade_award),true),updated_at=now()
 where user_id=p_user_id;
 insert into public.farm_v2_signin_perfect_badges(user_id,cycle_number)
 values(p_user_id,p_cycle_number);
 update public.farm_v2_signin_cycles set perfect_reward_claimed_at=now()
 where user_id=p_user_id and cycle_number=p_cycle_number;
 return jsonb_build_object('status','claimed','badge',1,'coins',v_coins,'crystals',v_crystals,
 '蘊靈砂',v_sand_award,'九霄玉髓',v_jade_award);
end; $function$;
COMMIT;
