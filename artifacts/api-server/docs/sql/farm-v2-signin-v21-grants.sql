-- Applied in the same transaction as the generated snapshot migration.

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
 v_result:=public.core_wallet_apply_transaction(v_owner,v_amount,'coin','credit',
  'farm-v2:signin:'||p_user_id||':'||p_cycle_number||':'||p_cycle_day,
  'farm_v2_signin',p_cycle_number::text||':'||p_cycle_day,'farm_v2_signin',null);
 if v_result->>'result_status' not in ('created','duplicate') then
   raise exception 'SIGNIN_COIN_WALLET_FAILURE: %',v_result->>'result_status';
 end if;
 v_tx:=(v_result->'transaction'->>'id')::uuid;
 if v_tx is null then raise exception 'SIGNIN_COIN_MISSING_LEDGER_ID'; end if;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,false,v_tx);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,'coins',v_amount,'transactionId',v_tx);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_consumable_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_item text;
 v_qty integer;
 v_receipt uuid;
begin
 v_item:=case when p_cycle_day in (3,13) then 'instant_harvest'
 when p_cycle_day in (5,14,23) then 'double_harvest'
 when p_cycle_day in (8,18,28) then 'farm_protection_1h'
 when p_cycle_day=9 then 'yellow_upgrade'
 when p_cycle_day in (19,26) then 'mystic_upgrade' end;
 v_qty:=case p_cycle_day when 3 then 1 when 5 then 1 when 8 then 2 when 9 then 1
 when 13 then 2 when 14 then 2 when 18 then 3 when 19 then 1 when 23 then 3
 when 26 then 1 when 28 then 5 end;
 if v_item is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_qty:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  if v_qty is null or v_qty<1 then raise exception 'SIGNIN_SNAPSHOT_QUANTITY_INVALID'; end if;
 end if;
 if v_today-v_cycle.cycle_start_day+1<>p_cycle_day then
 return jsonb_build_object('status','not_today'); end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id
 and cycle_number=p_cycle_number and cycle_day=p_cycle_day) then
 return jsonb_build_object('status','already_signed'); end if;
 if not exists(select 1 from public.farm_v2_player_state where user_id=p_user_id)
 then return jsonb_build_object('status','player_not_found'); end if;
 insert into public.farm_v2_consumable_balances(user_id,item_id,quantity)
 values(p_user_id,v_item,0) on conflict do nothing;
 update public.farm_v2_consumable_balances
 set quantity=quantity+v_qty,updated_at=now()
 where user_id=p_user_id and item_id=v_item and quantity<=2147483647-v_qty;
 if not found then return jsonb_build_object('status','inventory_overflow'); end if;
 insert into public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
 values(p_user_id,v_item,v_qty,'signin',p_cycle_number::text||':'||p_cycle_day)
 returning id into v_receipt;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,false,v_receipt);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,
 'item',v_item,'quantity',v_qty,'transactionId',v_receipt);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_crystal_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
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
 v_amount:=case p_cycle_day when 10 then 1 when 25 then 2 else null end;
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
 if exists(select 1 from public.farm_v2_signin_days
   where user_id=p_user_id and cycle_number=p_cycle_number and cycle_day=p_cycle_day) then
   return jsonb_build_object('status','already_signed');
 end if;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user_id);
 if v_owner is null then return jsonb_build_object('status','unverified_identity'); end if;
 v_result:=public.core_wallet_apply_transaction(v_owner,v_amount,'crystal','credit',
   'farm-v2:signin:'||p_user_id||':'||p_cycle_number||':'||p_cycle_day,
   'farm_v2_signin',p_cycle_number::text||':'||p_cycle_day,'farm_v2_signin',null);
 if v_result->>'result_status' not in ('created','duplicate') then
   raise exception 'SIGNIN_CRYSTAL_WALLET_FAILURE: %',v_result->>'result_status';
 end if;
 v_tx:=(v_result->'transaction'->>'id')::uuid;
 if v_tx is null then raise exception 'SIGNIN_CRYSTAL_MISSING_LEDGER_ID'; end if;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,false,v_tx);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,'crystals',v_amount,'transactionId',v_tx);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_material_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date := (now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_day integer;
 v_material text;
 v_quantity integer;
 v_state jsonb;
 v_workshop jsonb;
 v_materials jsonb;
 v_old integer;
begin
 if p_cycle_day not in (2,6,11,16,21,24,29) then
   return jsonb_build_object('status','unsupported_reward');
 end if;
 v_material:=case when p_cycle_day in (6,16,24) then '九霄玉髓' else '蘊靈砂' end;
 v_quantity:=case p_cycle_day when 2 then 1 when 6 then 1 when 11 then 2 when 16 then 2 when 21 then 3 when 24 then 3 when 29 then 5 end;
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_quantity:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  if v_quantity is null or v_quantity<1 then raise exception 'SIGNIN_SNAPSHOT_QUANTITY_INVALID'; end if;
 end if;
 v_day:=v_today-v_cycle.cycle_start_day+1;
 if v_day<>p_cycle_day or v_day not between 1 and 30 then
   return jsonb_build_object('status','not_today');
 end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id and cycle_number=p_cycle_number and cycle_day=p_cycle_day) then
   return jsonb_build_object('status','already_signed');
 end if;
 select warehouse_state into v_state from public.farm_v2_player_state
 where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_workshop:=v_state->'workshop';
 v_materials:=v_workshop->'materials';
 if jsonb_typeof(v_materials)<>'object' then
   return jsonb_build_object('status','invalid_inventory');
 end if;
 if v_materials ? v_material and jsonb_typeof(v_materials->v_material)<>'number' then
   return jsonb_build_object('status','invalid_inventory');
 end if;
 v_old:=coalesce((v_materials->>v_material)::integer,0);
 if v_old<0 or v_old>2147483647-v_quantity then
   return jsonb_build_object('status','invalid_inventory');
 end if;
 update public.farm_v2_player_state
 set warehouse_state=jsonb_set(v_state,array['workshop','materials',v_material],to_jsonb(v_old+v_quantity),true),
 updated_at=now()
 where user_id=p_user_id;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
 values(p_user_id,p_cycle_number,p_cycle_day,false);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,'item',v_material,'quantity',v_quantity);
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
 v_coin:=public.core_wallet_apply_transaction(v_owner,v_coins,'coin','credit',
 'farm-v2:signin:perfect:'||p_user_id||':'||p_cycle_number||':coin',
 'farm_v2_signin_perfect',p_cycle_number::text,'farm_v2_signin',null);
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

CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_pot_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_grade text;
 v_state jsonb;
 v_pots jsonb;
 v_id uuid:=gen_random_uuid();
 v_species integer;
 v_pot jsonb;
 v_awarded jsonb := '[]'::jsonb;
 v_quantity integer := 1;
begin
 v_grade:=case p_cycle_day when 15 then '黃' when 20 then '玄' when 30 then '地' else null end;
 if v_grade is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_quantity:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  v_grade:=case v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'grade' when 'yellow' then '黃' when 'mystic' then '玄' when 'earth' then '地' when 'heaven' then '天' when 'immortal' then '仙' end;
  if v_quantity is null or v_quantity not between 1 and 2 or v_grade is null then raise exception 'SIGNIN_SNAPSHOT_POT_INVALID'; end if;
 end if;
 if v_today-v_cycle.cycle_start_day+1<>p_cycle_day then return jsonb_build_object('status','not_today'); end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id and cycle_number=p_cycle_number and cycle_day=p_cycle_day)
 then return jsonb_build_object('status','already_signed'); end if;
 select warehouse_state into v_state from public.farm_v2_player_state where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_pots:=v_state #> '{workshop,pots}';
 if jsonb_typeof(v_pots)<>'array' then return jsonb_build_object('status','invalid_workshop'); end if;
 for i in 1..v_quantity loop
  v_species:=1+floor(random()*6)::integer;
  v_pot:=jsonb_build_object('id',case when i=1 then v_id else gen_random_uuid() end,'grade',v_grade,'species',v_species,
    'displayed',false,'acquiredAt',floor(extract(epoch from clock_timestamp())*1000)::bigint);
  v_awarded:=v_awarded||jsonb_build_array(v_pot);
 end loop;
 update public.farm_v2_player_state
 set warehouse_state=jsonb_set(v_state,'{workshop,pots}',v_pots||v_awarded,false),
 updated_at=now() where user_id=p_user_id;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,false,v_id);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,'pot',v_awarded->0,'pots',v_awarded);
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
 v_result:=public.core_wallet_apply_transaction(v_owner,v_amount,'coin','credit',
  'farm-v2:signin:'||p_user_id||':'||p_cycle_number||':'||p_cycle_day,
  'farm_v2_signin_makeup',p_cycle_number::text||':'||p_cycle_day,'farm_v2_signin',null);
 if v_result->>'result_status' not in ('created','duplicate') then
  raise exception 'SIGNIN_MAKEUP_WALLET_FAILURE: %',v_result->>'result_status'; end if;
 v_tx:=(v_result->'transaction'->>'id')::uuid;
 if v_tx is null then raise exception 'SIGNIN_MAKEUP_MISSING_LEDGER_ID'; end if;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,true,v_tx);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,
  'coins',v_amount,'transactionId',v_tx,'makeupCreditsRemaining',v_granted-v_used-1);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_makeup_consumable_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_current integer;
 v_granted integer;
 v_used integer;
 v_item text;
 v_qty integer;
 v_receipt uuid;
begin
 v_item:=case when p_cycle_day in (3,13) then 'instant_harvest'
 when p_cycle_day in (5,14,23) then 'double_harvest'
 when p_cycle_day in (8,18,28) then 'farm_protection_1h'
 when p_cycle_day=9 then 'yellow_upgrade'
 when p_cycle_day in (19,26) then 'mystic_upgrade' end;
 v_qty:=case p_cycle_day when 3 then 1 when 5 then 1 when 8 then 2 when 9 then 1
 when 13 then 2 when 14 then 2 when 18 then 3 when 19 then 1 when 23 then 3
 when 26 then 1 when 28 then 5 end;
 if v_item is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_qty:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  if v_qty is null or v_qty<1 then raise exception 'SIGNIN_SNAPSHOT_QUANTITY_INVALID'; end if;
 end if;
 v_current:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date-v_cycle.cycle_start_day+1;
 if v_current not between 1 and 30 then return jsonb_build_object('status','cycle_inactive'); end if;
 if p_cycle_day>=v_current then return jsonb_build_object('status','not_past_day'); end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id
 and cycle_number=p_cycle_number and cycle_day=p_cycle_day)
 then return jsonb_build_object('status','already_signed'); end if;
 select count(*) into v_granted from public.farm_v2_signin_makeup_grants
 where user_id=p_user_id and cycle_number=p_cycle_number and grant_day<=v_current;
 select count(*) into v_used from public.farm_v2_signin_days
 where user_id=p_user_id and cycle_number=p_cycle_number and is_makeup;
 if v_used>=v_granted then return jsonb_build_object('status','no_makeup_credit'); end if;
 if exists(select 1 from pg_catalog.generate_series(1,p_cycle_day-1) d
 where not exists(select 1 from public.farm_v2_signin_days s
 where s.user_id=p_user_id and s.cycle_number=p_cycle_number and s.cycle_day=d))
 then return jsonb_build_object('status','earlier_day_missing'); end if;
 if not exists(select 1 from public.farm_v2_player_state where user_id=p_user_id)
 then return jsonb_build_object('status','player_not_found'); end if;
 insert into public.farm_v2_consumable_balances(user_id,item_id,quantity)
 values(p_user_id,v_item,0) on conflict do nothing;
 update public.farm_v2_consumable_balances set quantity=quantity+v_qty,updated_at=now()
 where user_id=p_user_id and item_id=v_item and quantity<=2147483647-v_qty;
 if not found then return jsonb_build_object('status','inventory_overflow'); end if;
 insert into public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
 values(p_user_id,v_item,v_qty,'signin_makeup',p_cycle_number::text||':'||p_cycle_day)
 returning id into v_receipt;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,true,v_receipt);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,
 'item',v_item,'quantity',v_qty,'transactionId',v_receipt,
 'makeupCreditsRemaining',v_granted-v_used-1);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_makeup_crystal_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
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
 v_amount:=case p_cycle_day when 10 then 1 when 25 then 2 else null end;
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
 v_result:=public.core_wallet_apply_transaction(v_owner,v_amount,'crystal','credit',
  'farm-v2:signin:'||p_user_id||':'||p_cycle_number||':'||p_cycle_day,
  'farm_v2_signin_makeup',p_cycle_number::text||':'||p_cycle_day,'farm_v2_signin',null);
 if v_result->>'result_status' not in ('created','duplicate') then
  raise exception 'SIGNIN_MAKEUP_WALLET_FAILURE: %',v_result->>'result_status'; end if;
 v_tx:=(v_result->'transaction'->>'id')::uuid;
 if v_tx is null then raise exception 'SIGNIN_MAKEUP_MISSING_LEDGER_ID'; end if;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,true,v_tx);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,
  'crystals',v_amount,'transactionId',v_tx,'makeupCreditsRemaining',v_granted-v_used-1);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_makeup_material_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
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
 v_material text;
 v_qty integer;
 v_state jsonb;
 v_materials jsonb;
 v_old integer;
begin
 v_material:=case when p_cycle_day in (6,16,24) then '九霄玉髓'
  when p_cycle_day in (2,11,21,29) then '蘊靈砂' else null end;
 v_qty:=case p_cycle_day when 2 then 1 when 6 then 1 when 11 then 2
  when 16 then 2 when 21 then 3 when 24 then 3 when 29 then 5 end;
 if v_material is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
  where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_qty:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  if v_qty is null or v_qty<1 then raise exception 'SIGNIN_SNAPSHOT_QUANTITY_INVALID'; end if;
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
 -- Prevent skipping an earlier missed date; signed earlier dates need not be made up.
 if exists(select 1 from pg_catalog.generate_series(1,p_cycle_day-1) as d
  where not exists(select 1 from public.farm_v2_signin_days s
   where s.user_id=p_user_id and s.cycle_number=p_cycle_number and s.cycle_day=d)) then
  return jsonb_build_object('status','earlier_day_missing'); end if;
 select warehouse_state into v_state from public.farm_v2_player_state where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_materials:=v_state#>'{workshop,materials}';
 if jsonb_typeof(v_materials)<>'object' or
  (v_materials ? v_material and jsonb_typeof(v_materials->v_material)<>'number') then
  return jsonb_build_object('status','invalid_inventory'); end if;
 v_old:=coalesce((v_materials->>v_material)::integer,0);
 if v_old<0 or v_old>2147483647-v_qty then return jsonb_build_object('status','invalid_inventory'); end if;
 update public.farm_v2_player_state
 set warehouse_state=jsonb_set(v_state,array['workshop','materials',v_material],to_jsonb(v_old+v_qty),true),
 updated_at=now() where user_id=p_user_id;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
 values(p_user_id,p_cycle_number,p_cycle_day,true);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,
  'item',v_material,'quantity',v_qty,'makeupCreditsRemaining',v_granted-v_used-1);
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_makeup_pot_day(p_user_id text, p_cycle_number integer, p_cycle_day integer)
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
 v_grade text;
 v_state jsonb;
 v_pots jsonb;
 v_id uuid:=gen_random_uuid();
 v_species integer;
 v_pot jsonb;
 v_awarded jsonb := '[]'::jsonb;
 v_quantity integer := 1;
begin
 v_grade:=case p_cycle_day when 15 then '黃' when 20 then '玄' when 30 then '地' else null end;
 if v_grade is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
  where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.reward_snapshot is not null then
  v_quantity:=(v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'quantity')::integer;
  v_grade:=case v_cycle.reward_snapshot->'daily'->(p_cycle_day-1)->>'grade' when 'yellow' then '黃' when 'mystic' then '玄' when 'earth' then '地' when 'heaven' then '天' when 'immortal' then '仙' end;
  if v_quantity is null or v_quantity not between 1 and 2 or v_grade is null then raise exception 'SIGNIN_SNAPSHOT_POT_INVALID'; end if;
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
 select warehouse_state into v_state from public.farm_v2_player_state where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_pots:=v_state #> '{workshop,pots}';
 if jsonb_typeof(v_pots)<>'array' then return jsonb_build_object('status','invalid_workshop'); end if;
 for i in 1..v_quantity loop
  v_species:=1+floor(random()*6)::integer;
  v_pot:=jsonb_build_object('id',case when i=1 then v_id else gen_random_uuid() end,'grade',v_grade,'species',v_species,
    'displayed',false,'acquiredAt',floor(extract(epoch from clock_timestamp())*1000)::bigint);
  v_awarded:=v_awarded||jsonb_build_array(v_pot);
 end loop;
 update public.farm_v2_player_state
 set warehouse_state=jsonb_set(v_state,'{workshop,pots}',v_pots||v_awarded,false),
 updated_at=now() where user_id=p_user_id;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,true,v_id);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,'pot',v_awarded->0,'pots',v_awarded,'makeupCreditsRemaining',v_granted-v_used-1);
end; $function$;

CREATE OR REPLACE FUNCTION farm_v2_rewards.signin(p_user_id text, p_action text, p_cycle_day integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_current jsonb; v_result jsonb; v_cycle integer; v_pending integer;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('status','claim','makeup','perfect') THEN
  RETURN jsonb_build_object('status','unknown_action');
 END IF;
 IF p_action='makeup' AND (p_cycle_day IS NULL OR p_cycle_day NOT BETWEEN 1 AND 30) THEN
  RETURN jsonb_build_object('status','invalid_cycle_day');
 END IF;
 IF p_action<>'makeup' AND p_cycle_day IS NOT NULL THEN
  RETURN jsonb_build_object('status','invalid_cycle_day');
 END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user_id) IS NULL THEN
  RETURN jsonb_build_object('status','unverified_identity');
 END IF;
 PERFORM 1 FROM public.farm_v2_player_state WHERE user_id=p_user_id FOR UPDATE;
 IF p_action<>'status' AND EXISTS(
   SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_user_id
   AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
   AND wallet_transaction->'assetPlan' IS NOT NULL
 ) THEN RETURN jsonb_build_object('status','recovery_required'); END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('farm_v2_signin:'||p_user_id,0));
 v_current:=public.farm_v2_signin_initialize(p_user_id);
 IF v_current->>'status'<>'ready' THEN RETURN v_current; END IF;
 v_cycle:=(v_current->>'cycleNumber')::integer;
 IF p_action='status' THEN
  v_pending:=public.farm_v2_signin_pending_perfect_cycle(p_user_id);
  RETURN public.farm_v2_signin_status(p_user_id)||jsonb_build_object(
   'pendingPerfectCycle',v_pending,'perfectAttendanceReady',v_pending IS NOT NULL,
   'progress',farm_v2_rewards.signin_v21_progress(p_user_id,v_cycle));
 ELSIF p_action='claim' THEN
  RETURN public.farm_v2_signin_claim_day(p_user_id,v_cycle,(v_current->>'cycleDay')::integer);
 ELSIF p_action='makeup' THEN
  RETURN public.farm_v2_signin_makeup_day(p_user_id,v_cycle,p_cycle_day);
 END IF;
 v_pending:=public.farm_v2_signin_pending_perfect_cycle(p_user_id);
 IF v_pending IS NULL THEN RETURN jsonb_build_object('status','incomplete'); END IF;
 RETURN public.farm_v2_signin_claim_perfect(p_user_id,v_pending);
END; $function$;
