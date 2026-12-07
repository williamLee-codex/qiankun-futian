-- Farm V2 production incremental migration (generated).
-- Source: scripts/dev/build-farm-v2-incremental-sql.mjs
--
-- Applies only what a production database that already has the coin
-- compensation, transaction recovery and four sign-in tables is missing:
--   1. sign-in ledger, consumable and perfect-badge tables (created only when absent)
--   2. V2.1 cycle snapshots: completed_at/reward_snapshot plus the freeze and
--      record-completion triggers
--   3. V2.1 daily, makeup and perfect-attendance grants, status and dispatch
--   4. transaction safety fixes 0010-0013 (function/index/policy convergence)
-- Every statement is idempotent, so a second run is a no-op. The only write to
-- existing rows is the one-time completed_at backfill for cycles that already
-- have 30 signed days and no completion stamp. Before and after the run the
-- script fingerprints the sign-in, compensation, recovery and wallet tables and
-- aborts if a single row changed.
begin;

do $guard$
declare missing text;
begin
  select string_agg(name, ', ') into missing from (values
    ('public.farm_v2_player_state'),
    ('public.core_wallets'),
    ('public.farm_v2_coin_compensation'),
    ('public.farm_v2_recovery_task'),
    ('farm_v2_bank.ledger')
  ) as required(name)
  where to_regclass(name) is null;
  if missing is not null then
    raise exception 'FARM_V2_INCREMENTAL_BASE_MISSING: %', missing
      using hint = 'Apply the farm base schema and migrations 0006-0009 first.';
  end if;
end;
$guard$;

-- ===== 1. sign-in subsystem (no-op where the four tables already exist) =====
create schema if not exists farm_v2_rewards;
revoke all on schema farm_v2_rewards from public, anon, authenticated;

-- Farm-only sign-in capability boundary. No Agent database dependency.
CREATE SCHEMA IF NOT EXISTS farm_v2_rewards;
REVOKE ALL ON SCHEMA farm_v2_rewards FROM PUBLIC, anon, authenticated;
create or replace function public.farm_v2_resolve_verified_wallet_owner(p_user_id text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE v_owner uuid;
BEGIN
 BEGIN v_owner:=p_user_id::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN NULL; END;
 IF v_owner IS NULL OR p_user_id<>v_owner::text THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=p_user_id)
 OR NOT public.farm_v2_identity_active(v_owner)
 OR NOT EXISTS(SELECT 1 FROM public.core_wallets WHERE owner_id=v_owner AND status='active')
 THEN RETURN NULL; END IF;
 RETURN v_owner;
END; $$;
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;

-- Farm V2 sign-in consolidated isolated-install script.
-- Run only against a verified isolated database first. Requires existing farm player and wallet functions.
-- All DDL/functions execute as one transaction; failures roll back the entire install.
-- ===== artifacts/api-server/docs/sql/farm-v2-signin-foundation.sql =====
-- 30-day sign-in ledger foundation. Run only on a verified isolated database first.
-- Never overwrite legacy workshop.attendance; migration requires explicit mapping.
create table if not exists public.farm_v2_signin_cycles (
  user_id text not null,
  cycle_number integer not null check (cycle_number >= 1),
  cycle_start_day date not null,
  last_cycle_day integer not null default 0 check (last_cycle_day between 0 and 30),
  perfect_reward_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(user_id,cycle_number),
  unique(user_id,cycle_start_day)
);

create table if not exists public.farm_v2_signin_days (
  user_id text not null,
  cycle_number integer not null,
  cycle_day integer not null check (cycle_day between 1 and 30),
  signed_at timestamptz not null default now(),
  is_makeup boolean not null default false,
  reward_transaction_id uuid not null default gen_random_uuid(),
  primary key(user_id,cycle_number,cycle_day),
  unique(reward_transaction_id),
  foreign key(user_id,cycle_number) references public.farm_v2_signin_cycles(user_id,cycle_number)
);

create table if not exists public.farm_v2_signin_makeup_grants (
  user_id text not null,
  cycle_number integer not null,
  grant_day integer not null check (grant_day in (3,6,9,12,15,18,21,24,27,30)),
  created_at timestamptz not null default now(),
  primary key(user_id,cycle_number,grant_day),
  foreign key(user_id,cycle_number) references public.farm_v2_signin_cycles(user_id,cycle_number)
);

alter table public.farm_v2_signin_cycles enable row level security;
alter table public.farm_v2_signin_days enable row level security;
alter table public.farm_v2_signin_makeup_grants enable row level security;
revoke all on public.farm_v2_signin_cycles, public.farm_v2_signin_days, public.farm_v2_signin_makeup_grants from public, anon, authenticated;
-- Only trusted backend role may mutate. No client INSERT/UPDATE/DELETE grants.

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-consumables.sql =====
-- Server-owned usable-item balances. Consumption will require an independently
-- verified farm action; never expose direct client decrement privileges.
create table if not exists public.farm_v2_consumable_balances(
 user_id text not null references public.farm_v2_player_state(user_id),
 item_id text not null check(item_id in
 ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade')),
 quantity integer not null default 0 check(quantity>=0),
 updated_at timestamptz not null default now(),
 primary key(user_id,item_id)
);
create table if not exists public.farm_v2_consumable_ledger(
 id uuid primary key default gen_random_uuid(),
 user_id text not null,
 item_id text not null,
 quantity integer not null check(quantity<>0),
 source_type text not null,
 source_key text not null,
 created_at timestamptz not null default now(),
 unique(user_id,source_type,source_key,item_id),
 foreign key(user_id,item_id) references public.farm_v2_consumable_balances(user_id,item_id)
);
alter table public.farm_v2_consumable_balances enable row level security;
alter table public.farm_v2_consumable_ledger enable row level security;
revoke all on public.farm_v2_consumable_balances,public.farm_v2_consumable_ledger from public,anon,authenticated;
create or replace function public.farm_v2_signin_claim_consumable_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
end; $$;
revoke all on function public.farm_v2_signin_claim_consumable_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-claim-coin-day.sql =====
-- Atomic sign-in coin rewards. Uses authoritative core wallet and sign-in ledger.
create or replace function public.farm_v2_signin_claim_coin_day(
 p_user_id text, p_cycle_number integer, p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
end; $$;
revoke all on function public.farm_v2_signin_claim_coin_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-claim-crystal-day.sql =====
-- Day 10 and 25 crystal sign-in: same authoritative wallet/ledger as coins.
create or replace function public.farm_v2_signin_claim_crystal_day(
 p_user_id text, p_cycle_number integer, p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
end; $$;
revoke all on function public.farm_v2_signin_claim_crystal_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-claim-material-day.sql =====
-- Atomic attendance + workshop material reward for material-only sign-in days.
-- Other rewards deliberately fail closed until their wallet/item issuance is implemented.
create or replace function public.farm_v2_signin_claim_material_day(
 p_user_id text, p_cycle_number integer, p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
 if coalesce(jsonb_typeof(v_workshop),'null')='null' then
   v_workshop:='{}'::jsonb;
   v_state:=jsonb_set(v_state,'{workshop}',v_workshop,true);
 elsif jsonb_typeof(v_workshop)<>'object' then
   return jsonb_build_object('status','invalid_inventory');
 end if;
 v_materials:=v_workshop->'materials';
 if coalesce(jsonb_typeof(v_materials),'null')='null' then
   v_materials:='{}'::jsonb;
   v_state:=jsonb_set(v_state,'{workshop,materials}',v_materials,true);
 elsif jsonb_typeof(v_materials)<>'object' then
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
end; $$;
revoke all on function public.farm_v2_signin_claim_material_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-claim-pot-day.sql =====
-- Sign-in pot rewards go to workshop.pots, never the crop warehouse.
create or replace function public.farm_v2_signin_claim_pot_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_grade text;
 v_state jsonb;
 v_pots jsonb;
 v_id uuid:=gen_random_uuid();
 v_species integer;
 v_pot jsonb;
begin
 v_grade:=case p_cycle_day when 15 then '黃' when 20 then '玄' when 30 then '地' else null end;
 if v_grade is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_today-v_cycle.cycle_start_day+1<>p_cycle_day then return jsonb_build_object('status','not_today'); end if;
 if exists(select 1 from public.farm_v2_signin_days where user_id=p_user_id and cycle_number=p_cycle_number and cycle_day=p_cycle_day)
 then return jsonb_build_object('status','already_signed'); end if;
 select warehouse_state into v_state from public.farm_v2_player_state where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_pots:=v_state #> '{workshop,pots}';
 if coalesce(jsonb_typeof(v_pots),'null')='null' then
   if coalesce(jsonb_typeof(v_state->'workshop'),'null')='null' then
     v_state:=jsonb_set(v_state,'{workshop}','{}'::jsonb,true);
   elsif jsonb_typeof(v_state->'workshop')<>'object' then
     return jsonb_build_object('status','invalid_workshop');
   end if;
   v_pots:='[]'::jsonb;
   v_state:=jsonb_set(v_state,'{workshop,pots}',v_pots,true);
 elsif jsonb_typeof(v_pots)<>'array' then
   return jsonb_build_object('status','invalid_workshop');
 end if;
 v_species:=1+floor(random()*6)::integer;
 v_pot:=jsonb_build_object('id',v_id,'grade',v_grade,'species',v_species,
   'displayed',false,'acquiredAt',floor(extract(epoch from clock_timestamp())*1000)::bigint);
 update public.farm_v2_player_state
 set warehouse_state=jsonb_set(v_state,'{workshop,pots}',v_pots||jsonb_build_array(v_pot),false),
 updated_at=now() where user_id=p_user_id;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,false,v_id);
 return jsonb_build_object('status','claimed','cycleDay',p_cycle_day,'pot',v_pot);
end; $$;
revoke all on function public.farm_v2_signin_claim_pot_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-makeup-coin.sql =====
-- Atomic makeup of coin sign-in days; chronological, once per earned credit.
create or replace function public.farm_v2_signin_makeup_coin_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
end; $$;
revoke all on function public.farm_v2_signin_makeup_coin_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-makeup-crystal.sql =====
-- Atomic makeup of coin sign-in days; chronological, once per earned credit.
create or replace function public.farm_v2_signin_makeup_crystal_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
end; $$;
revoke all on function public.farm_v2_signin_makeup_crystal_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-makeup-material.sql =====
-- Makeup for material-reward days only. Counts toward perfect attendance.
-- Credits are earned on days 3,6,...30; makeup must target a past day.
create or replace function public.farm_v2_signin_makeup_material_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
 if coalesce(jsonb_typeof(v_materials),'null')='null' then
   if coalesce(jsonb_typeof(v_state->'workshop'),'null')='null' then
     v_state:=jsonb_set(v_state,'{workshop}','{}'::jsonb,true);
   elsif jsonb_typeof(v_state->'workshop')<>'object' then
     return jsonb_build_object('status','invalid_inventory');
   end if;
   v_materials:='{}'::jsonb;
   v_state:=jsonb_set(v_state,'{workshop,materials}',v_materials,true);
 end if;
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
end; $$;
revoke all on function public.farm_v2_signin_makeup_material_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-makeup-pot.sql =====
-- Atomic makeup of pot sign-in days; chronological, once per earned credit.
create or replace function public.farm_v2_signin_makeup_pot_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
begin
 v_grade:=case p_cycle_day when 15 then '黃' when 20 then '玄' when 30 then '地' else null end;
 if v_grade is null then return jsonb_build_object('status','unsupported_reward'); end if;
 select * into v_cycle from public.farm_v2_signin_cycles
  where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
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
 if coalesce(jsonb_typeof(v_pots),'null')='null' then
   if coalesce(jsonb_typeof(v_state->'workshop'),'null')='null' then
     v_state:=jsonb_set(v_state,'{workshop}','{}'::jsonb,true);
   elsif jsonb_typeof(v_state->'workshop')<>'object' then
     return jsonb_build_object('status','invalid_workshop');
   end if;
   v_pots:='[]'::jsonb;
   v_state:=jsonb_set(v_state,'{workshop,pots}',v_pots,true);
 elsif jsonb_typeof(v_pots)<>'array' then
   return jsonb_build_object('status','invalid_workshop');
 end if;
 v_species:=1+floor(random()*6)::integer;
 v_pot:=jsonb_build_object('id',v_id,'grade',v_grade,'species',v_species,
   'displayed',false,'acquiredAt',floor(extract(epoch from clock_timestamp())*1000)::bigint);
 update public.farm_v2_player_state
 set warehouse_state=jsonb_set(v_state,'{workshop,pots}',v_pots||jsonb_build_array(v_pot),false),
 updated_at=now() where user_id=p_user_id;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup,reward_transaction_id)
 values(p_user_id,p_cycle_number,p_cycle_day,true,v_id);
 return jsonb_build_object('status','claimed','isMakeup',true,'cycleDay',p_cycle_day,'pot',v_pot,'makeupCreditsRemaining',v_granted-v_used-1);
end; $$;
revoke all on function public.farm_v2_signin_makeup_pot_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-makeup-consumables.sql =====
-- Atomic makeup issuance for all eleven functional-item sign-in days.
create or replace function public.farm_v2_signin_makeup_consumable_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
end; $$;
revoke all on function public.farm_v2_signin_makeup_consumable_day(text,integer,integer)
 from public,anon,authenticated;

-- Replace dispatcher in the same migration so all eleven item days are reachable.
create or replace function public.farm_v2_signin_makeup_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 if p_cycle_day in (1,4,7,12,17,22,27) then
  return public.farm_v2_signin_makeup_coin_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (2,6,11,16,21,24,29) then
  return public.farm_v2_signin_makeup_material_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (10,25) then
  return public.farm_v2_signin_makeup_crystal_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (15,20,30) then
  return public.farm_v2_signin_makeup_pot_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (3,5,8,9,13,14,18,19,23,26,28) then
  return public.farm_v2_signin_makeup_consumable_day(p_user_id,p_cycle_number,p_cycle_day);
 else return jsonb_build_object('status','unsupported_reward','cycleDay',p_cycle_day);
 end if;
end; $$;
revoke all on function public.farm_v2_signin_makeup_day(text,integer,integer)
 from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-claim-dispatch.sql =====
-- Single server-side sign-in claim entrypoint for all 30 reward days.
-- Consumables are issued to server-owned balances, not yet usable in game.
create or replace function public.farm_v2_signin_claim_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 v_result jsonb;
begin
 if p_cycle_day in (1,4,7,12,17,22,27) then
   v_result:=public.farm_v2_signin_claim_coin_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (2,6,11,16,21,24,29) then
   v_result:=public.farm_v2_signin_claim_material_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (10,25) then
   v_result:=public.farm_v2_signin_claim_crystal_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (15,20,30) then
   v_result:=public.farm_v2_signin_claim_pot_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (3,5,8,9,13,14,18,19,23,26,28) then
   v_result:=public.farm_v2_signin_claim_consumable_day(p_user_id,p_cycle_number,p_cycle_day);
 else
   return jsonb_build_object('status','unsupported_reward','cycleDay',p_cycle_day);
 end if;
 return v_result;
end; $$;
revoke all on function public.farm_v2_signin_claim_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-makeup-dispatch.sql =====
-- One trusted makeup entrypoint for all 30 days; day 30 cannot be made up within the same cycle.
create or replace function public.farm_v2_signin_makeup_day(
 p_user_id text,p_cycle_number integer,p_cycle_day integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 if p_cycle_day in (1,4,7,12,17,22,27) then
  return public.farm_v2_signin_makeup_coin_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (2,6,11,16,21,24,29) then
  return public.farm_v2_signin_makeup_material_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (10,25) then
  return public.farm_v2_signin_makeup_crystal_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (15,20,30) then
  return public.farm_v2_signin_makeup_pot_day(p_user_id,p_cycle_number,p_cycle_day);
 elsif p_cycle_day in (3,5,8,9,13,14,18,19,23,26,28) then
  return public.farm_v2_signin_makeup_consumable_day(p_user_id,p_cycle_number,p_cycle_day);
 else
  return jsonb_build_object('status','unsupported_reward','cycleDay',p_cycle_day);
 end if;
end; $$;
revoke all on function public.farm_v2_signin_makeup_day(text,integer,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-initialize.sql =====
-- Initialize a player's first 30-day attendance cycle once, and grant earned
-- makeup credits based on the current Taipei day. No prizes are issued here.
create or replace function public.farm_v2_signin_initialize(
  p_user_id text
) returns jsonb
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
  v_cycle public.farm_v2_signin_cycles%rowtype;
  v_day integer;
  v_grants integer;
begin
  if p_user_id is null or length(p_user_id) < 1 or length(p_user_id) > 256 then
    return jsonb_build_object('status','invalid_user');
  end if;
  -- A verified farm player is required. Caller must additionally authenticate
  -- p_user_id using the platform's server-side session before invoking this RPC.
  perform 1 from public.farm_v2_player_state where user_id=p_user_id;
  if not found then return jsonb_build_object('status','player_not_found'); end if;

  -- Serializes concurrent initialization for the same farm player.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('farm_v2_signin:'||p_user_id,0));
  select * into v_cycle from public.farm_v2_signin_cycles
    where user_id=p_user_id order by cycle_number desc limit 1 for update;
  if not found then
    insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
    values(p_user_id,1,v_today) returning * into v_cycle;
  elsif v_today >= v_cycle.cycle_start_day + 30 then
    -- Never backfill, silently claim or overwrite a prior cycle.
    insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
    values(p_user_id,v_cycle.cycle_number+1,v_today) returning * into v_cycle;
  end if;
  v_day := greatest(0,least(30,v_today-v_cycle.cycle_start_day+1));
  insert into public.farm_v2_signin_makeup_grants(user_id,cycle_number,grant_day)
    select p_user_id,v_cycle.cycle_number,d
      from pg_catalog.generate_series(3,30,3) as d
     where d <= v_day
    on conflict do nothing;
  select count(*)::integer into v_grants from public.farm_v2_signin_makeup_grants
    where user_id=p_user_id and cycle_number=v_cycle.cycle_number;
  return jsonb_build_object('status','ready','cycleNumber',v_cycle.cycle_number,
    'cycleDay',v_day,'makeupCreditsGranted',v_grants);
end;
$$;
revoke all on function public.farm_v2_signin_initialize(text) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-summary.sql =====
-- Transactional sign-in cycle state reader. Does not create cycles or issue rewards.
-- Uses the persisted cycle start date, never the calendar month or client day.
create or replace function public.farm_v2_signin_cycle_summary(
  p_user_id text,
  p_cycle_number integer
) returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  v_cycle public.farm_v2_signin_cycles%rowtype;
  v_today date := (now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
  v_day integer;
  v_signed integer[];
  v_makeup integer[];
  v_earned integer;
  v_used integer;
begin
  select * into v_cycle from public.farm_v2_signin_cycles
  where user_id=p_user_id and cycle_number=p_cycle_number;
  if not found then return jsonb_build_object('status','cycle_not_found'); end if;
  v_day := greatest(0, least(30, v_today-v_cycle.cycle_start_day+1));
  select coalesce(array_agg(cycle_day order by cycle_day),'{}'::integer[]),
         coalesce(array_agg(cycle_day order by cycle_day) filter(where is_makeup),'{}'::integer[]),
         count(*) filter(where is_makeup)::integer
    into v_signed,v_makeup,v_used
    from public.farm_v2_signin_days
   where user_id=p_user_id and cycle_number=p_cycle_number;
  select count(*)::integer into v_earned
    from public.farm_v2_signin_makeup_grants
   where user_id=p_user_id and cycle_number=p_cycle_number;
  return jsonb_build_object(
    'status','ready','cycleNumber',p_cycle_number,'cycleDay',v_day,
    'signedDays',to_jsonb(v_signed),'makeupDays',to_jsonb(v_makeup),
    'makeupCreditsAvailable',greatest(0,v_earned-v_used),
    'perfectAttendanceReady',(coalesce(array_length(v_signed,1),0)=30 and v_cycle.perfect_reward_claimed_at is null),
    'perfectAttendanceClaimed',(v_cycle.perfect_reward_claimed_at is not null)
  );
end;
$$;
revoke all on function public.farm_v2_signin_cycle_summary(text,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-cycle-boundary.sql =====
-- Explicit cycle boundary: day 30 is claimable normally on day 30;
-- makeup applies only to earlier missed days and closes when day 30 ends.
create or replace function public.farm_v2_signin_cycle_summary(
 p_user_id text,p_cycle_number integer
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_today date:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_raw_day integer;
 v_day integer;
 v_signed integer[];
 v_makeup integer[];
 v_earned integer;
 v_used integer;
 v_missing integer[];
begin
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 v_raw_day:=v_today-v_cycle.cycle_start_day+1;
 v_day:=greatest(0,least(30,v_raw_day));
 select coalesce(array_agg(cycle_day order by cycle_day),'{}'::integer[]),
        coalesce(array_agg(cycle_day order by cycle_day) filter(where is_makeup),'{}'::integer[]),
        count(*) filter(where is_makeup)::integer
 into v_signed,v_makeup,v_used
 from public.farm_v2_signin_days where user_id=p_user_id and cycle_number=p_cycle_number;
 select count(*)::integer into v_earned from public.farm_v2_signin_makeup_grants
 where user_id=p_user_id and cycle_number=p_cycle_number;
 select coalesce(array_agg(d order by d),'{}'::integer[]) into v_missing
 from pg_catalog.generate_series(1,30) d where not(d=any(v_signed));
 return jsonb_build_object(
 'status',case when v_raw_day<1 then 'not_started' when v_raw_day>30 then 'closed' else 'ready' end,
 'cycleNumber',p_cycle_number,'cycleDay',v_day,'cycleClosed',v_raw_day>30,
 'signedDays',to_jsonb(v_signed),'makeupDays',to_jsonb(v_makeup),
 'missingDays',to_jsonb(v_missing),
 'makeupCreditsAvailable',case when v_raw_day between 1 and 30 then greatest(0,v_earned-v_used) else 0 end,
 'makeupEligibleDays',case when v_raw_day between 2 and 30 then
 (select coalesce(to_jsonb(array_agg(d order by d)),'[]'::jsonb)
 from pg_catalog.generate_series(1,v_raw_day-1) d where d=any(v_missing))
 else '[]'::jsonb end,
 'perfectAttendanceReady',(coalesce(array_length(v_signed,1),0)=30 and v_cycle.perfect_reward_claimed_at is null),
 'perfectAttendanceClaimed',(v_cycle.perfect_reward_claimed_at is not null));
end; $$;
revoke all on function public.farm_v2_signin_cycle_summary(text,integer) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-status.sql =====
-- A single, authoritative sign-in status endpoint for the authenticated server.
-- Does not mutate attendance, grant prizes, or trust client-supplied balances.
create or replace function public.farm_v2_signin_status(p_user_id text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 v_cycle public.farm_v2_signin_cycles%rowtype;
 v_summary jsonb;
 v_today date:=(now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 v_current integer;
 v_claimable integer[];
 v_makeup integer[];
 v_next_makeup integer;
 v_credits integer;
begin
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id order by cycle_number desc limit 1;
 if not found then return jsonb_build_object('status','not_initialized'); end if;
 v_summary:=public.farm_v2_signin_cycle_summary(p_user_id,v_cycle.cycle_number);
 v_current:=v_today-v_cycle.cycle_start_day+1;
 select coalesce(array_agg(d order by d),'{}'::integer[]) into v_claimable
 from pg_catalog.generate_series(1,30) d
 where d=v_current and not(d in
 (select cycle_day from public.farm_v2_signin_days where user_id=p_user_id and cycle_number=v_cycle.cycle_number));
 select coalesce(array_agg(d order by d),'{}'::integer[]) into v_makeup
 from pg_catalog.generate_series(1,30) d
 where d<v_current and v_current between 2 and 30
 and not exists(select 1 from public.farm_v2_signin_days s
 where s.user_id=p_user_id and s.cycle_number=v_cycle.cycle_number and s.cycle_day=d);
 v_credits:=coalesce((v_summary->>'makeupCreditsAvailable')::integer,0);
 select min(d) into v_next_makeup from pg_catalog.generate_series(1,30) d
 where d<v_current and v_current between 2 and 30
 and not exists(select 1 from public.farm_v2_signin_days s
 where s.user_id=p_user_id and s.cycle_number=v_cycle.cycle_number and s.cycle_day=d);
 return v_summary || jsonb_build_object(
 'todayClaimable',coalesce(array_length(v_claimable,1),0)>0,
 'todayClaimDay',case when v_current between 1 and 30 and coalesce(array_length(v_claimable,1),0)>0 then v_current else null end,
 'makeupCandidates',to_jsonb(v_makeup),
 'nextMakeupDay',case when v_credits>0 then v_next_makeup else null end,
 'makeupClaimable',v_credits>0 and v_next_makeup is not null,
 'nextMakeupRewardSupported',v_next_makeup between 1 and 29,
 'supportedRewardDays',to_jsonb(array(select d from pg_catalog.generate_series(1,30) d)),
 'pendingItemRewardDays','[]'::jsonb);
end; $$;
revoke all on function public.farm_v2_signin_status(text) from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-pending-perfect.sql =====
-- Select an already-completed, unclaimed attendance cycle for perfect award.
-- Prevents losing the award when day 31 initializes the next cycle.
-- The trusted server uses this only for the perfect-award action.
create or replace function public.farm_v2_signin_pending_perfect_cycle(p_user_id text)
returns integer language sql stable security invoker set search_path='' as $$
 select c.cycle_number from public.farm_v2_signin_cycles c
 where c.user_id=p_user_id and c.perfect_reward_claimed_at is null
 and (select count(*) from public.farm_v2_signin_days d
      where d.user_id=c.user_id and d.cycle_number=c.cycle_number)=30
 order by c.cycle_number asc limit 1;
$$;
revoke all on function public.farm_v2_signin_pending_perfect_cycle(text)
 from public,anon,authenticated;

-- ===== artifacts/api-server/docs/sql/farm-v2-signin-perfect-attendance.sql =====
-- Perfect-attendance award: one badge, 3 crystals, 200 coins,
-- 2 spirit sand, 2 jade marrow. One atomic transaction per cycle.
create table if not exists public.farm_v2_signin_perfect_badges(
 user_id text not null,cycle_number integer not null,
 awarded_at timestamptz not null default now(),
 primary key(user_id,cycle_number),
 foreign key(user_id,cycle_number) references public.farm_v2_signin_cycles(user_id,cycle_number)
);
alter table public.farm_v2_signin_perfect_badges enable row level security;
revoke all on public.farm_v2_signin_perfect_badges from public,anon,authenticated;
create or replace function public.farm_v2_signin_claim_perfect(
 p_user_id text,p_cycle_number integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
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
begin
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.perfect_reward_claimed_at is not null then
  return jsonb_build_object('status','already_claimed'); end if;
 select count(*) into v_count from public.farm_v2_signin_days
 where user_id=p_user_id and cycle_number=p_cycle_number;
 if v_count<>30 then return jsonb_build_object('status','incomplete','signedDays',v_count); end if;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user_id);
 if v_owner is null then return jsonb_build_object('status','unverified_identity'); end if;
 select warehouse_state into v_state from public.farm_v2_player_state where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','player_not_found'); end if;
 v_materials:=v_state#>'{workshop,materials}';
 if coalesce(jsonb_typeof(v_materials),'null')='null' then
   if coalesce(jsonb_typeof(v_state->'workshop'),'null')='null' then
     v_state:=jsonb_set(v_state,'{workshop}','{}'::jsonb,true);
   elsif jsonb_typeof(v_state->'workshop')<>'object' then
     return jsonb_build_object('status','invalid_inventory');
   end if;
   v_materials:='{}'::jsonb;
   v_state:=jsonb_set(v_state,'{workshop,materials}',v_materials,true);
 end if;
 if jsonb_typeof(v_materials)<>'object'
 or (v_materials ? '蘊靈砂' and jsonb_typeof(v_materials->'蘊靈砂')<>'number')
 or (v_materials ? '九霄玉髓' and jsonb_typeof(v_materials->'九霄玉髓')<>'number')
 then return jsonb_build_object('status','invalid_inventory'); end if;
 v_sand:=coalesce((v_materials->>'蘊靈砂')::integer,0);
 v_jade:=coalesce((v_materials->>'九霄玉髓')::integer,0);
 if v_sand<0 or v_jade<0 or v_sand>2147483645 or v_jade>2147483645
 then return jsonb_build_object('status','invalid_inventory'); end if;
 v_coin:=public.core_wallet_apply_transaction(v_owner,200,'coin','credit',
 'farm-v2:signin:perfect:'||p_user_id||':'||p_cycle_number||':coin',
 'farm_v2_signin_perfect',p_cycle_number::text,'farm_v2_signin',null);
 if v_coin->>'result_status' not in ('created','duplicate')
 or nullif(v_coin#>>'{transaction,id}','') is null then
  raise exception 'PERFECT_COIN_LEDGER_FAILED'; end if;
 v_crystal:=public.core_wallet_apply_transaction(v_owner,3,'crystal','credit',
 'farm-v2:signin:perfect:'||p_user_id||':'||p_cycle_number||':crystal',
 'farm_v2_signin_perfect',p_cycle_number::text,'farm_v2_signin',null);
 if v_crystal->>'result_status' not in ('created','duplicate')
 or nullif(v_crystal#>>'{transaction,id}','') is null then
  raise exception 'PERFECT_CRYSTAL_LEDGER_FAILED'; end if;
 update public.farm_v2_player_state set warehouse_state=
 jsonb_set(jsonb_set(v_state,'{workshop,materials,蘊靈砂}',to_jsonb(v_sand+2),true),
 '{workshop,materials,九霄玉髓}',to_jsonb(v_jade+2),true),updated_at=now()
 where user_id=p_user_id;
 insert into public.farm_v2_signin_perfect_badges(user_id,cycle_number)
 values(p_user_id,p_cycle_number);
 update public.farm_v2_signin_cycles set perfect_reward_claimed_at=now()
 where user_id=p_user_id and cycle_number=p_cycle_number;
 return jsonb_build_object('status','claimed','badge',1,'coins',200,'crystals',3,
 '蘊靈砂',2,'九霄玉髓',2);
end; $$;
revoke all on function public.farm_v2_signin_claim_perfect(text,integer) from public,anon,authenticated;



-- The runtime receives this one capability, never raw wallet execution or identity-table access.
create or replace function farm_v2_rewards.signin(p_user_id text,p_action text,p_cycle_day integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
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
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('farm_v2_signin:'||p_user_id,0));
 v_current:=public.farm_v2_signin_initialize(p_user_id);
 IF v_current->>'status'<>'ready' THEN RETURN v_current; END IF;
 v_cycle:=(v_current->>'cycleNumber')::integer;
 IF p_action='status' THEN
  v_pending:=public.farm_v2_signin_pending_perfect_cycle(p_user_id);
  RETURN public.farm_v2_signin_status(p_user_id)||jsonb_build_object(
   'pendingPerfectCycle',v_pending,'perfectAttendanceReady',v_pending IS NOT NULL);
 ELSIF p_action='claim' THEN
  RETURN public.farm_v2_signin_claim_day(p_user_id,v_cycle,(v_current->>'cycleDay')::integer);
 ELSIF p_action='makeup' THEN
  RETURN public.farm_v2_signin_makeup_day(p_user_id,v_cycle,p_cycle_day);
 END IF;
 v_pending:=public.farm_v2_signin_pending_perfect_cycle(p_user_id);
 IF v_pending IS NULL THEN RETURN jsonb_build_object('status','incomplete'); END IF;
 RETURN public.farm_v2_signin_claim_perfect(p_user_id,v_pending);
END; $$;
REVOKE ALL ON FUNCTION farm_v2_rewards.signin(text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA farm_v2_rewards TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.signin(text,text,integer) TO farm_v2_runtime;

-- Replacing functions preserves old ACLs: explicitly remove any earlier runtime bypass.
DO $acl$
DECLARE f record; t text;
BEGIN
 FOR f IN SELECT p.oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname LIKE 'farm_v2_signin_%'
 LOOP EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM farm_v2_runtime',f.oid::regprocedure); END LOOP;
 FOREACH t IN ARRAY ARRAY['farm_v2_signin_cycles','farm_v2_signin_days','farm_v2_signin_makeup_grants','farm_v2_signin_perfect_badges','farm_v2_consumable_balances','farm_v2_consumable_ledger']
 LOOP EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public.%I FROM farm_v2_runtime',t); END LOOP;
END $acl$;

-- ===== 1b. fingerprint existing rows before any snapshot work =====
create temp table _tsc_before on commit drop as
  select 'public.farm_v2_signin_cycles' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg((user_id, cycle_number, cycle_start_day, last_cycle_day, perfect_reward_claimed_at, created_at)::text, '' order by user_id, cycle_number)), '-') as digest
    from public.farm_v2_signin_cycles t
  union all
  select 'public.farm_v2_signin_days' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_signin_days t
  union all
  select 'public.farm_v2_signin_makeup_grants' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_signin_makeup_grants t
  union all
  select 'public.farm_v2_signin_perfect_badges' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_signin_perfect_badges t
  union all
  select 'public.farm_v2_coin_compensation' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_coin_compensation t
  union all
  select 'public.farm_v2_recovery_task' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_recovery_task t
  union all
  select 'public.farm_v2_player_state' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_player_state t
  union all
  select 'public.core_wallets' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.core_wallets t
  union all
  select 'public.core_wallet_ledger' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.core_wallet_ledger t;

-- ===== 2-3. V2.1 snapshots, daily/makeup/perfect grants, status, dispatch =====
alter table public.farm_v2_signin_cycles
  add column if not exists completed_at timestamptz,
  add column if not exists reward_snapshot jsonb;

-- Existing cycles retain their original award schedule (NULL snapshot).
-- Historical qualification comes from completed cells, not reward claims.
update public.farm_v2_signin_cycles cycle
set completed_at = history.completed_at
from (
  select user_id, cycle_number, max(signed_at) as completed_at
  from public.farm_v2_signin_days
  group by user_id, cycle_number
  having count(*) = 30
) history
where cycle.user_id = history.user_id and cycle.cycle_number = history.cycle_number
  and cycle.completed_at is null;

create or replace function farm_v2_rewards.signin_v21_catalog() returns jsonb
language sql immutable set search_path = ''
as $catalog$
  select $reward_json${"version":"2.1","stageStarts":[1,2,4,7,13,25,37],"daily":[{"day":1,"item":"coins","stages":[{"quantity":10},{"quantity":12},{"quantity":14},{"quantity":16},{"quantity":18},{"quantity":20},{"quantity":25}]},{"day":2,"item":"spirit_sand","stages":[{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4},{"quantity":5}]},{"day":3,"item":"instant_harvest","stages":[{"quantity":1},{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4}]},{"day":4,"item":"coins","stages":[{"quantity":20},{"quantity":24},{"quantity":28},{"quantity":32},{"quantity":36},{"quantity":40},{"quantity":50}]},{"day":5,"item":"double_harvest","stages":[{"quantity":1},{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4}]},{"day":6,"item":"jade_marrow","stages":[{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4},{"quantity":5}]},{"day":7,"item":"coins","stages":[{"quantity":30},{"quantity":36},{"quantity":42},{"quantity":48},{"quantity":54},{"quantity":60},{"quantity":75}]},{"day":8,"item":"farm_protection_1h","stages":[{"quantity":2},{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8}]},{"day":9,"item":"yellow_upgrade","stages":[{"quantity":1},{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4}]},{"day":10,"item":"crystals","stages":[{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4},{"quantity":4}]},{"day":11,"item":"spirit_sand","stages":[{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7}]},{"day":12,"item":"coins","stages":[{"quantity":30},{"quantity":36},{"quantity":42},{"quantity":48},{"quantity":54},{"quantity":60},{"quantity":75}]},{"day":13,"item":"instant_harvest","stages":[{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4},{"quantity":4},{"quantity":5},{"quantity":6}]},{"day":14,"item":"double_harvest","stages":[{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4},{"quantity":4},{"quantity":5},{"quantity":6}]},{"day":15,"item":"random_pot","stages":[{"grade":"yellow","quantity":1},{"grade":"yellow","quantity":1},{"grade":"yellow","quantity":2},{"grade":"mystic","quantity":1},{"grade":"mystic","quantity":2},{"grade":"earth","quantity":1},{"grade":"earth","quantity":2}]},{"day":16,"item":"jade_marrow","stages":[{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7}]},{"day":17,"item":"coins","stages":[{"quantity":40},{"quantity":48},{"quantity":56},{"quantity":64},{"quantity":72},{"quantity":80},{"quantity":100}]},{"day":18,"item":"farm_protection_1h","stages":[{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8},{"quantity":10}]},{"day":19,"item":"mystic_upgrade","stages":[{"quantity":1},{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4}]},{"day":20,"item":"random_pot","stages":[{"grade":"mystic","quantity":1},{"grade":"mystic","quantity":1},{"grade":"mystic","quantity":2},{"grade":"earth","quantity":1},{"grade":"earth","quantity":2},{"grade":"heaven","quantity":1},{"grade":"heaven","quantity":2}]},{"day":21,"item":"spirit_sand","stages":[{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8},{"quantity":10}]},{"day":22,"item":"coins","stages":[{"quantity":50},{"quantity":60},{"quantity":70},{"quantity":80},{"quantity":90},{"quantity":100},{"quantity":125}]},{"day":23,"item":"double_harvest","stages":[{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8},{"quantity":10}]},{"day":24,"item":"jade_marrow","stages":[{"quantity":3},{"quantity":4},{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8},{"quantity":10}]},{"day":25,"item":"crystals","stages":[{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4},{"quantity":4},{"quantity":5}]},{"day":26,"item":"mystic_upgrade","stages":[{"quantity":1},{"quantity":1},{"quantity":2},{"quantity":2},{"quantity":3},{"quantity":3},{"quantity":4}]},{"day":27,"item":"coins","stages":[{"quantity":60},{"quantity":72},{"quantity":84},{"quantity":96},{"quantity":108},{"quantity":120},{"quantity":150}]},{"day":28,"item":"farm_protection_1h","stages":[{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8},{"quantity":9},{"quantity":10},{"quantity":12}]},{"day":29,"item":"spirit_sand","stages":[{"quantity":5},{"quantity":6},{"quantity":7},{"quantity":8},{"quantity":9},{"quantity":10},{"quantity":12}]},{"day":30,"item":"random_pot","stages":[{"grade":"earth","quantity":1},{"grade":"earth","quantity":1},{"grade":"earth","quantity":1},{"grade":"earth","quantity":2},{"grade":"heaven","quantity":1},{"grade":"heaven","quantity":2},{"grade":"immortal","quantity":1}]}],"perfect":[{"coins":200,"crystals":3,"spirit_sand":2,"jade_marrow":2,"perfect_attendance_badge":1},{"coins":250,"crystals":4,"spirit_sand":3,"jade_marrow":3,"perfect_attendance_badge":1},{"coins":300,"crystals":5,"spirit_sand":4,"jade_marrow":4,"perfect_attendance_badge":1},{"coins":400,"crystals":6,"spirit_sand":5,"jade_marrow":5,"perfect_attendance_badge":1},{"coins":500,"crystals":8,"spirit_sand":6,"jade_marrow":6,"perfect_attendance_badge":1},{"coins":750,"crystals":10,"spirit_sand":8,"jade_marrow":8,"perfect_attendance_badge":1},{"coins":1000,"crystals":12,"spirit_sand":10,"jade_marrow":10,"perfect_attendance_badge":1}]}$reward_json$::jsonb;
$catalog$;

create or replace function farm_v2_rewards.signin_v21_freeze_cycle() returns trigger
language plpgsql set search_path = ''
as $function$
declare
  catalog jsonb := farm_v2_rewards.signin_v21_catalog();
  ordinal integer;
  stage integer;
begin
  if catalog is null then
    raise exception 'SIGNIN_V21_CATALOG_NOT_INSTALLED';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('farm_v2_signin:' || new.user_id, 0));
  select count(*)::integer + 1 into ordinal
  from public.farm_v2_signin_cycles
  where user_id = new.user_id and cycle_number < new.cycle_number and completed_at is not null;
  select count(*)::integer into stage
  from pg_catalog.jsonb_array_elements_text(catalog->'stageStarts') as starts(value)
  where starts.value::integer <= ordinal;
  new.reward_snapshot := pg_catalog.jsonb_build_object(
    'version', catalog->>'version',
    'ordinal', ordinal,
    'stage', stage,
    'daily', (
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('day', entry->'day', 'item', entry->'item')
          || (entry->'stages'->(stage - 1)) order by (entry->>'day')::integer
      )
      from pg_catalog.jsonb_array_elements(catalog->'daily') as rows(entry)
    ),
    'perfect', catalog->'perfect'->(stage - 1)
  );
  return new;
end;
$function$;

drop trigger if exists farm_v2_signin_v21_freeze_cycle on public.farm_v2_signin_cycles;
create trigger farm_v2_signin_v21_freeze_cycle
before insert 
on public.farm_v2_signin_cycles
for each row execute function farm_v2_rewards.signin_v21_freeze_cycle();

create or replace function farm_v2_rewards.signin_v21_record_completion() returns trigger
language plpgsql set search_path = ''
as $function$
declare
  completed timestamptz;
begin
  -- Signup RPCs already hold this cycle row while awarding the signed cell.
  perform 1 from public.farm_v2_signin_cycles
  where user_id = new.user_id and cycle_number = new.cycle_number for update;
  select max(signed_at) into completed
  from public.farm_v2_signin_days
  where user_id = new.user_id and cycle_number = new.cycle_number
  having count(*) = 30;
  if completed is not null then
    update public.farm_v2_signin_cycles set completed_at = completed
    where user_id = new.user_id and cycle_number = new.cycle_number and completed_at is null;
  end if;
  return new;
end;
$function$;

drop trigger if exists farm_v2_signin_v21_record_completion on public.farm_v2_signin_days;
create trigger farm_v2_signin_v21_record_completion
after insert 
on public.farm_v2_signin_days
for each row execute function farm_v2_rewards.signin_v21_record_completion();

-- Internal projection for the authenticated sign-in RPC. The caller must
-- resolve the player before selecting this data.
create or replace function farm_v2_rewards.signin_v21_progress(player_id text, period integer) returns jsonb
language sql stable set search_path = ''
as $projection$
  with current_cycle as (
    select reward_snapshot from public.farm_v2_signin_cycles
    where user_id = player_id and cycle_number = period
  ), pending as (
    select cycle_number, reward_snapshot
    from public.farm_v2_signin_cycles
    where user_id = player_id and completed_at is not null and perfect_reward_claimed_at is null
    order by cycle_number
    limit 1
  )
  select pg_catalog.jsonb_build_object(
    'cycleNumber', period,
    'completedCycles', (select count(*) from public.farm_v2_signin_cycles where user_id = player_id and completed_at is not null),
    'rewardSnapshot', current_cycle.reward_snapshot,
    'perfectCycleNumber', pending.cycle_number,
    'perfect', case when pending.cycle_number is null then current_cycle.reward_snapshot->'perfect'
      when pending.reward_snapshot is null then farm_v2_rewards.signin_v21_catalog() #> '{perfect,0}'
      else pending.reward_snapshot->'perfect' end
  )
  from current_cycle left join pending on true;
$projection$;

revoke execute on function farm_v2_rewards.signin_v21_catalog() from public;
revoke execute on function farm_v2_rewards.signin_v21_freeze_cycle() from public;
revoke execute on function farm_v2_rewards.signin_v21_record_completion() from public;
revoke execute on function farm_v2_rewards.signin_v21_progress(text, integer) from public;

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

-- ===== 4. transaction safety convergence (0010-0013) =====
-- A claim that outlives its process must be recoverable. claimed_at is the
-- lease anchor: only a claim older than the timeout may be taken over, and the
-- ledger keys keep the credit single-shot even if two takers overlap.
ALTER TABLE public.farm_v2_coin_compensation
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS farm_v2_coin_compensation_stale_idx
  ON public.farm_v2_coin_compensation (claimed_at)
  WHERE status = 'claimed';

-- A closed request must not accept a late Farm bank charge either. The core
-- wallet already has this guard; the Farm coin bank needs its own, otherwise a
-- delayed farm charge can land after the compensation closed the request.
CREATE OR REPLACE FUNCTION public.farm_v2_bank_request_closure_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_request text;
BEGIN
 IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
 IF NEW.request_key LIKE 'op:%' THEN v_request := substr(NEW.request_key,4);
 ELSIF NEW.request_key LIKE 'transfer:%' THEN v_request := substr(NEW.request_key,10);
 ELSE RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_wallet_closures c
            WHERE c.user_id=NEW.user_id AND c.request_id=v_request) THEN
  RAISE EXCEPTION 'FARM_BANK_MUTATION_COMPENSATED'; END IF;
 RETURN NEW;
END; $fn$;
DROP TRIGGER IF EXISTS farm_v2_bank_request_closure_guard ON farm_v2_bank.ledger;
drop trigger if exists farm_v2_bank_request_closure_guard on farm_v2_bank.ledger;
create trigger farm_v2_bank_request_closure_guard
 BEFORE INSERT 
on farm_v2_bank.ledger
 FOR EACH ROW EXECUTE FUNCTION public.farm_v2_bank_request_closure_guard();

-- The Farm wallet has its own ledger, so its compensation amount must also be
-- bounded by the original server-side debit, and a repeated call must report
-- the ledger entry that already holds the credit.
CREATE OR REPLACE FUNCTION public.farm_v2_post_coin_compensation(
 p_user_id uuid, p_request_id text, p_wallet_scope text, p_amount integer, p_evidence text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_original public.core_wallet_ledger; v_bank farm_v2_bank.ledger;
        v_journal public.farm_v2_mutation; v_expected_scope text;
        v_result jsonb; v_grace boolean := true; v_ledger uuid;
BEGIN
 IF p_user_id IS NULL OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
   OR p_wallet_scope IS NULL OR p_wallet_scope NOT IN ('central','farm')
   OR p_amount IS NULL OR p_amount <= 0 OR nullif(btrim(p_evidence),'') IS NULL THEN
  RAISE EXCEPTION 'INVALID_COIN_COMPENSATION'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_user_id::text,0));
 -- The stored, server-accepted journal is the authority for the amount,
 -- wallet and eligible state. Runtime callers may not invent a claim.
 SELECT * INTO v_journal FROM public.farm_v2_mutation
   WHERE user_id=p_user_id::text AND request_id=p_request_id;
 v_expected_scope := CASE WHEN v_journal.wallet_transaction->>'settlement'='ATOMIC_FARM_COINS'
                          THEN 'farm' ELSE 'central' END;
 IF v_journal.request_id IS NULL OR v_journal.wallet_currency IS DISTINCT FROM 'coin'
    OR v_journal.wallet_direction IS DISTINCT FROM 'debit'
    OR v_journal.wallet_amount IS DISTINCT FROM p_amount
    OR v_expected_scope IS DISTINCT FROM p_wallet_scope
    OR v_journal.transaction_state NOT IN ('WALLET_PENDING','WALLET_APPLIED','PENDING')
    OR (v_journal.transaction_state='PENDING' AND
        nullif(v_journal.wallet_transaction->>'command','') IS NULL) THEN
   RETURN jsonb_build_object('result_status','evidence_conflict');
 END IF;
 SELECT * INTO v_original FROM public.core_wallet_ledger
  WHERE owner_id=p_user_id AND idempotency_key='farm-v2:'||p_request_id||':primary'
    AND reversal_of IS NULL;
 IF FOUND THEN
  IF v_original.amount<>p_amount OR v_original.currency<>'coin' OR v_original.direction<>'debit' THEN
   RETURN jsonb_build_object('result_status','evidence_conflict'); END IF;
  v_grace := false;
 ELSIF p_wallet_scope='farm' THEN
  SELECT * INTO v_bank FROM farm_v2_bank.ledger
   WHERE user_id=p_user_id AND direction='debit'
     AND (request_key='op:'||p_request_id OR request_key='transfer:'||p_request_id
          OR reference=p_request_id)
   ORDER BY created_at LIMIT 1;
  IF FOUND THEN
   IF v_bank.amount<>p_amount THEN
    RETURN jsonb_build_object('result_status','evidence_conflict'); END IF;
   v_grace := false;
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_wallet_closures
   WHERE user_id=p_user_id AND request_id=p_request_id) THEN
  IF p_wallet_scope='farm' THEN
   SELECT id INTO v_ledger FROM farm_v2_bank.ledger
    WHERE user_id=p_user_id AND request_key='compensation:'||p_request_id
      AND amount=p_amount AND direction='credit';
  ELSE
   SELECT id INTO v_ledger FROM public.core_wallet_ledger
    WHERE owner_id=p_user_id AND idempotency_key='farm-v2:'||p_request_id||':compensation'
      AND amount=p_amount AND direction='credit' AND currency='coin';
  END IF;
  IF v_ledger IS NULL THEN
   RETURN jsonb_build_object('result_status','closure_without_credit'); END IF;
  RETURN jsonb_build_object('result_status','duplicate','ledger_id',v_ledger,'grace',v_grace);
 END IF;
 IF p_wallet_scope='farm' THEN
  v_result := farm_v2_bank.post_compensation(p_user_id,p_request_id,p_amount,'farm_coin_grace_compensation');
  IF v_result->>'id' IS NULL THEN RETURN v_result; END IF;
 ELSE
  v_result := public.core_wallet_apply_transaction(p_user_id,p_amount,'coin','credit',
    'farm-v2:'||p_request_id||':compensation','farm_wallet_compensation',p_request_id,
    CASE WHEN v_grace THEN 'farm_coin_grace_compensation' ELSE 'farm_wallet_compensation' END,
    v_original.id);
  IF v_result->>'result_status' NOT IN ('created','duplicate') THEN RETURN v_result; END IF;
 END IF;
 INSERT INTO public.farm_v2_wallet_closures
  VALUES(p_user_id,p_request_id,'coin-compensation','tsc-compensation',left(p_evidence,500),'COMPENSATED',now())
  ON CONFLICT(user_id,request_id) DO NOTHING;
 RETURN jsonb_build_object(
  'result_status',CASE WHEN v_result->>'duplicate'='true' THEN 'duplicate' ELSE 'created' END,
  'ledger_id',coalesce(v_result->>'id',v_result->'transaction'->>'id'),
  'transaction',v_result->'transaction',
  'original_transaction_id',v_original.id,
  'grace',v_grace);
END; $fn$;
REVOKE ALL ON FUNCTION public.farm_v2_post_coin_compensation(uuid,text,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_post_coin_compensation(uuid,text,text,integer,text) TO service_role;

-- 0007 fix: a worker may only finish a task while its own lease is still live.
-- Without the expiry check an old worker could write its result after the lease
-- had lapsed, overwriting whatever the new owner was already doing.
CREATE OR REPLACE FUNCTION public.farm_v2_finish_recovery_task(
 p_id uuid, p_owner text, p_state text, p_outcome text, p_error text,
 p_next_run_at timestamptz DEFAULT NULL
) RETURNS public.farm_v2_recovery_task
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE t public.farm_v2_recovery_task;
BEGIN
 IF p_id IS NULL OR p_owner IS NULL OR p_state IS NULL
   OR p_state NOT IN ('pending','done','abandoned') THEN
  RAISE EXCEPTION 'INVALID_RECOVERY_STATE'; END IF;
 UPDATE public.farm_v2_recovery_task
    SET state=p_state, outcome=p_outcome, last_error=left(p_error,500),
        next_run_at=coalesce(p_next_run_at,next_run_at),
        lease_owner=NULL, lease_expires_at=NULL,
        completed_at=CASE WHEN p_state IN ('done','abandoned') THEN now() END,
        updated_at=now()
  WHERE id=p_id AND lease_owner=p_owner AND state='leased'
    AND lease_expires_at > now()
  RETURNING * INTO t;
 IF t.id IS NULL THEN RAISE EXCEPTION 'RECOVERY_LEASE_LOST'; END IF;
 RETURN t;
END; $fn$;
REVOKE ALL ON FUNCTION public.farm_v2_finish_recovery_task(uuid,text,text,text,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_finish_recovery_task(uuid,text,text,text,text,timestamptz) TO service_role;

-- 0008 fix: only a compensation that actually reached a ledger counts as
-- compensated money. A claim in flight or a failed attempt must never be
-- reported as a refund, and the wallet scope comes from the evidence.
CREATE OR REPLACE FUNCTION public.farm_v2_transaction_health(
 p_since timestamptz, p_limit integer DEFAULT 200
) RETURNS TABLE(
 request_id text,
 anomaly_type text,
 severity text,
 wallet_scope text,
 original_amount integer,
 compensated_amount integer,
 transaction_state text,
 recovery_state text,
 retry_count integer,
 anomaly_at timestamptz,
 recovered_at timestamptz,
 reason text,
 user_repeat_count bigint
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 WITH base AS (
  SELECT m.user_id, m.request_id, m.transaction_state, m.failure_code,
         m.wallet_currency, m.wallet_amount, m.response, m.updated_at,
         c.wallet_scope, c.status AS compensation_status, c.posted_at,
         CASE WHEN c.status='posted' THEN c.amount END AS compensated_amount,
         t.state AS task_state, t.attempts, t.last_error, t.completed_at,
         (SELECT count(*) FROM public.farm_v2_coin_compensation k
           WHERE k.user_id = m.user_id::uuid AND k.status='posted') AS repeat_count
    FROM public.farm_v2_mutation m
    LEFT JOIN public.farm_v2_coin_compensation c
      ON c.user_id = m.user_id::uuid AND c.request_id = m.request_id
    LEFT JOIN public.farm_v2_recovery_task t
      ON t.user_id = m.user_id::uuid AND t.request_id = m.request_id
   WHERE m.updated_at >= p_since
     AND (m.transaction_state <> 'COMPLETED' OR m.failure_code IS NOT NULL
          OR c.status IS NOT NULL OR t.id IS NOT NULL)
 )
 SELECT b.request_id,
   CASE
     WHEN b.failure_code IN ('INSUFFICIENT_FUNDS','CORE_COIN_INSUFFICIENT','FARM_COIN_INSUFFICIENT',
        'FARM_MATERIALS_INSUFFICIENT','INSUFFICIENT_MATERIALS','INSUFFICIENT_CROPS',
        'INSUFFICIENT_PET_FOOD','INSUFFICIENT_SAME_GRADE_POTS','SEED_NOT_PURCHASABLE',
        'FARM_SEED_LAND_LOCKED','FARMER_NOT_ELIGIBLE','INVALID_EXCHANGE_QUANTITY')
       THEN 'RESOURCE_SHORTAGE'
     WHEN b.task_state = 'abandoned' THEN 'UNRECOVERED'
     WHEN b.compensation_status = 'posted' OR b.transaction_state = 'COMPENSATED'
       THEN 'COMPENSATED'
     WHEN b.compensation_status = 'failed' THEN 'COMPENSATION_FAILED'
     WHEN b.compensation_status = 'claimed' OR b.transaction_state = 'COMPENSATING'
       THEN 'COMPENSATING'
     WHEN b.transaction_state IN ('WALLET_PENDING','WALLET_APPLIED') AND b.response IS NULL
       THEN 'AWAITING_CONFIRMATION'
     ELSE 'IN_FLIGHT'
   END AS anomaly_type,
   CASE
     WHEN b.failure_code IN ('INSUFFICIENT_FUNDS','CORE_COIN_INSUFFICIENT','FARM_COIN_INSUFFICIENT',
        'FARM_MATERIALS_INSUFFICIENT','INSUFFICIENT_MATERIALS','INSUFFICIENT_CROPS',
        'INSUFFICIENT_PET_FOOD','INSUFFICIENT_SAME_GRADE_POTS','SEED_NOT_PURCHASABLE',
        'FARM_SEED_LAND_LOCKED','FARMER_NOT_ELIGIBLE','INVALID_EXCHANGE_QUANTITY')
       THEN 'NORMAL'
     WHEN b.task_state = 'abandoned' OR b.compensation_status = 'failed' THEN 'MAJOR'
     WHEN b.transaction_state IN ('WALLET_PENDING','WALLET_APPLIED') AND b.response IS NULL
       THEN 'PENDING'
     WHEN b.compensation_status = 'claimed' OR b.transaction_state = 'COMPENSATING'
       THEN 'PENDING'
     ELSE 'MINOR'
   END AS severity,
   CASE
     WHEN b.wallet_scope IS NOT NULL THEN b.wallet_scope
     WHEN EXISTS (SELECT 1 FROM farm_v2_bank.ledger k
                   WHERE k.user_id = b.user_id::uuid
                     AND (k.request_key = 'op:'||b.request_id
                          OR k.request_key = 'transfer:'||b.request_id
                          OR k.reference = b.request_id)) THEN 'farm'
     WHEN EXISTS (SELECT 1 FROM public.core_wallet_ledger l
                   WHERE l.owner_id = b.user_id::uuid
                     AND l.idempotency_key = 'farm-v2:'||b.request_id||':primary')
       THEN 'central'
     WHEN b.wallet_currency = 'coin' THEN 'central'
     ELSE b.wallet_currency
   END AS wallet_scope,
   b.wallet_amount,
   b.compensated_amount,
   b.transaction_state,
   b.task_state,
   b.attempts,
   b.updated_at AS anomaly_at,
   coalesce(b.completed_at,
     CASE WHEN b.compensation_status = 'posted' THEN coalesce(b.posted_at, b.updated_at) END)
     AS recovered_at,
   coalesce(b.last_error, b.failure_code) AS reason,
   b.repeat_count AS user_repeat_count
 FROM base b
 ORDER BY
   CASE
     WHEN b.task_state = 'abandoned' OR b.compensation_status = 'failed' THEN 0
     WHEN b.transaction_state IN ('WALLET_PENDING','WALLET_APPLIED') AND b.response IS NULL THEN 1
     WHEN b.compensation_status = 'claimed' OR b.transaction_state = 'COMPENSATING' THEN 1
     ELSE 2
   END,
   b.updated_at DESC
 LIMIT greatest(least(coalesce(p_limit,200),1000),1);
$fn$;
REVOKE ALL ON FUNCTION public.farm_v2_transaction_health(timestamptz,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_transaction_health(timestamptz,integer) TO service_role;

-- Farm V2's production API uses a restricted LOGIN role, not service_role.
-- Do not grant Core wallet/ledger table access or the raw bank credit function.
DO $gate$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='farm_v2_runtime'
                AND rolcanlogin AND NOT rolbypassrls AND NOT rolsuper) THEN
   RAISE EXCEPTION 'FARM_TSC_RUNTIME_ROLE_UNSAFE_OR_MISSING';
 END IF;
END $gate$;

GRANT SELECT, INSERT, UPDATE ON public.farm_v2_coin_compensation TO farm_v2_runtime;
GRANT SELECT, INSERT, UPDATE ON public.farm_v2_recovery_task TO farm_v2_runtime;
GRANT SELECT ON public.farm_v2_coin_compensation_watch TO farm_v2_runtime;
GRANT SELECT ON public.farm_v2_recovery_task_watch TO farm_v2_runtime;

-- RLS remains enabled. This dedicated server role handles all Farm users;
-- no browser role gains a policy, and no DELETE privilege is conferred.
drop policy if exists farm_v2_tsc_compensation_runtime on public.farm_v2_coin_compensation;
create policy farm_v2_tsc_compensation_runtime on public.farm_v2_coin_compensation
 FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);
drop policy if exists farm_v2_tsc_recovery_runtime on public.farm_v2_recovery_task;
create policy farm_v2_tsc_recovery_runtime on public.farm_v2_recovery_task
 FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);

GRANT EXECUTE ON FUNCTION public.farm_v2_post_coin_compensation(uuid,text,text,integer,text) TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_claim_recovery_tasks(text,integer,integer) TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_finish_recovery_task(uuid,text,text,text,text,timestamptz) TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_transaction_health(timestamptz,integer) TO farm_v2_runtime;

-- Only an exact, already-posted compensation receipt is exposed to the API;
-- the API is never granted SELECT on the shared Core/Farm coin ledgers.
CREATE OR REPLACE FUNCTION public.farm_v2_find_compensation_ledger_id(
 p_user_id uuid, p_request_id text, p_wallet_scope text, p_amount integer
) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_id uuid;
BEGIN
 IF p_user_id IS NULL OR p_request_id IS NULL
    OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
    OR p_wallet_scope NOT IN ('central','farm')
    OR p_wallet_scope IS NULL OR p_amount IS NULL OR p_amount <= 0 THEN
   RETURN NULL;
 END IF;
 IF p_wallet_scope='farm' THEN
   SELECT id INTO v_id FROM farm_v2_bank.ledger
    WHERE user_id=p_user_id AND request_key='compensation:'||p_request_id
      AND amount=p_amount AND direction='credit'
      AND reason='farm_wallet_compensation' LIMIT 1;
 ELSE
   SELECT id INTO v_id FROM public.core_wallet_ledger
    WHERE owner_id=p_user_id
      AND idempotency_key='farm-v2:'||p_request_id||':compensation'
      AND amount=p_amount AND direction='credit' AND currency='coin'
      AND reason='farm_wallet_compensation' LIMIT 1;
 END IF;
 RETURN v_id;
END; $fn$;
REVOKE ALL ON FUNCTION public.farm_v2_find_compensation_ledger_id(uuid,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_find_compensation_ledger_id(uuid,text,text,integer)
 TO farm_v2_runtime, service_role;

-- Additive Farm migration: a same-wallet crop reward may be recorded as
-- farm_crop_reward, which the crystal policy guard does not read as a transfer.
-- Rebased on the current definitions in 0130, not the older 0128 body, so no
-- later workshop, wallet-creation or revocation fix is overwritten. Only the
-- label is added: owner, quantity, amount, currency, direction, reference,
-- lifecycle and idempotency rules are unchanged, and reference_type must equal
-- the reason. The crystal guard trigger and history stay untouched.
CREATE OR REPLACE FUNCTION public.farm_v2_apply_wallet_transaction(
  p_owner_id uuid, p_request_id text, p_amount integer, p_currency text,
  p_direction text, p_reason text, p_reference_id text, p_reference_type text,
  p_original_transaction_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_key text;
  v_original public.core_wallet_ledger;
  v_land integer;
  v_quantity bigint;
  v_unit integer;
  v_reward integer;
  v_result jsonb;
  v_contract jsonb;
  v_cost integer := 0;
BEGIN
  IF p_owner_id IS NULL OR p_request_id IS NULL
     OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
     OR p_amount IS NULL OR p_amount <= 0 OR p_currency IS NULL
     OR p_direction IS NULL OR p_reason IS NULL
     OR p_reference_id IS NULL OR p_reference_type IS NULL THEN
    RETURN jsonb_build_object('result_status','invalid');
  END IF;
  -- Shared owner lock serializes first requests, duplicate probes, reversals,
  -- and primary retries. Core's own row lock still protects all other writers.
  PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:' || p_owner_id::text, 0));
  v_key := 'farm-v2:' || p_request_id || ':primary';
  IF p_reason<>'farm_wallet_compensation' AND EXISTS(SELECT 1 FROM public.farm_v2_wallet_closures WHERE user_id=p_owner_id AND request_id=p_request_id) THEN RETURN jsonb_build_object('result_status','compensated'); END IF;

  IF p_reason = 'farm_wallet_compensation' THEN
    SELECT * INTO v_original FROM public.core_wallet_ledger
      WHERE id=p_original_transaction_id AND owner_id=p_owner_id
        AND idempotency_key=v_key AND reversal_of IS NULL;
    IF NOT FOUND OR v_original.reason NOT IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase')
      OR p_reference_type <> 'farm_wallet_compensation' OR p_reference_id <> p_request_id
      OR p_amount <> v_original.amount OR p_currency <> v_original.currency
      OR p_direction <> (CASE v_original.direction WHEN 'debit' THEN 'credit' ELSE 'debit' END) THEN
      RETURN jsonb_build_object('result_status','invalid');
    END IF;
    v_key := 'farm-v2:' || p_request_id || ':compensation';
  ELSE
    IF p_reason IN ('farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase') THEN
      v_contract := public.farm_v2_workshop_wallet_contract(p_reason,p_reference_id);
      IF v_contract IS NULL OR p_original_transaction_id IS NOT NULL OR p_currency<>(v_contract->>'currency')
        OR p_reference_type<>p_reason OR p_amount<>abs((v_contract->>'cost')::integer-(v_contract->>'reward')::integer)
        OR p_direction<>(CASE WHEN (v_contract->>'cost')::integer>(v_contract->>'reward')::integer THEN 'debit' ELSE 'credit' END)
      THEN RETURN jsonb_build_object('result_status','invalid'); END IF;
      v_cost := (v_contract->>'cost')::integer;
    ELSE
    IF p_original_transaction_id IS NOT NULL OR p_reference_id !~ '^[1-6]:[1-9][0-9]{0,9}$' THEN
      RETURN jsonb_build_object('result_status','invalid');
    END IF;
    v_land := split_part(p_reference_id, ':', 1)::integer;
    v_quantity := split_part(p_reference_id, ':', 2)::bigint;
    IF v_quantity > 2147483647 THEN RETURN jsonb_build_object('result_status','invalid'); END IF;
    IF p_reason = 'farm_seed_purchase' THEN
      IF p_reference_type <> 'farm_seed_pack' OR p_currency <> 'coin' OR p_direction <> 'debit'
         OR v_land=6 OR p_amount <> v_quantity THEN
        RETURN jsonb_build_object('result_status','invalid');
      END IF;
    ELSIF p_reason IN ('farm_crop_exchange','farm_crop_reward') THEN
      v_unit := CASE v_land WHEN 1 THEN 5 WHEN 2 THEN 2 ELSE 1 END;
      v_reward := CASE v_land WHEN 4 THEN 2 WHEN 5 THEN 4 ELSE 1 END;
      IF p_reference_type <> p_reason OR p_direction <> 'credit'
        OR p_currency <> (CASE v_land WHEN 6 THEN 'crystal' ELSE 'coin' END)
        OR v_quantity % v_unit <> 0 OR p_amount::bigint <> (v_quantity / v_unit) * v_reward THEN
        RETURN jsonb_build_object('result_status','invalid');
      END IF;
    ELSE RETURN jsonb_build_object('result_status','invalid');
    END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_owner_id
      AND idempotency_key='farm-v2:' || p_request_id || ':compensation') THEN
      RETURN jsonb_build_object('result_status','compensated');
    END IF;
  END IF;
  -- Check lifecycle under the same row lock used by Core's balance mutation.
  -- A suspension committed while Core waits must not admit a new Farm effect.
  -- An absent row cannot be locked. Core creation must finish before checking
  -- lifecycle, including a concurrent creator committing a suspended wallet.
  PERFORM public.core_wallet_get_or_create(p_owner_id);
  PERFORM 1 FROM public.core_wallets WHERE owner_id=p_owner_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.core_wallets WHERE owner_id=p_owner_id AND status <> 'active') THEN
    RETURN jsonb_build_object('result_status','wallet_not_active');
  END IF;
  -- Net posting is atomic; gross cost must still be affordable before the reward.
  -- Duplicate retries bypass affordability and retain Core payload validation.
  IF v_cost>0 AND NOT EXISTS(SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_owner_id AND idempotency_key=v_key)
     AND (SELECT CASE p_currency WHEN 'coin' THEN coin_balance ELSE crystal_balance END FROM public.core_wallets WHERE owner_id=p_owner_id)<v_cost THEN
    RETURN jsonb_build_object('result_status','insufficient_funds');
  END IF;
  v_result := public.core_wallet_apply_transaction(p_owner_id, p_amount, p_currency,
    p_direction, v_key, p_reason, p_reference_id, p_reference_type, p_original_transaction_id);
  -- Core duplicate matching does not promise reversal identity. Farm does.
  IF v_result->>'result_status' IN ('created','duplicate')
     AND v_result->'transaction'->>'reversal_of' IS DISTINCT FROM p_original_transaction_id::text THEN
    RAISE EXCEPTION 'FARM_WALLET_RESULT_CONFLICT';
  END IF;
  RETURN v_result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.farm_v2_apply_wallet_transaction(uuid,text,integer,text,text,text,text,text,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_apply_wallet_transaction(uuid,text,integer,text,text,text,text,text,uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.farm_v2_operator_wallet_reconcile(p_user_id uuid,p_request_id text,p_mode text,p_case_id text,p_actor text,p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_entries jsonb; v_original public.core_wallet_ledger; v_count integer; v_result jsonb; v_land integer; v_qty bigint; v_unit integer; v_reward integer;
BEGIN
 IF p_user_id IS NULL OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_mode IS NULL OR p_mode NOT IN ('inspect','compensate','cancel') OR nullif(btrim(p_case_id),'') IS NULL OR nullif(btrim(p_actor),'') IS NULL OR nullif(btrim(p_evidence),'') IS NULL THEN RAISE EXCEPTION 'INVALID_RECONCILIATION'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_user_id::text,0));
 SELECT count(*),coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) INTO v_count,v_entries FROM public.core_wallet_ledger l WHERE owner_id=p_user_id AND reversal_of IS NULL AND reason IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase')
 AND idempotency_key IN ('farm-v2:'||p_request_id||':primary','farm-v2:'||p_request_id||':primary:debit:coin','farm-v2:'||p_request_id||':primary:credit:coin','farm-v2:'||p_request_id||':primary:credit:crystal');
 IF p_mode='inspect' THEN RETURN jsonb_build_object('primary',v_entries,'compensation',(SELECT to_jsonb(l) FROM public.core_wallet_ledger l WHERE owner_id=p_user_id AND idempotency_key='farm-v2:'||p_request_id||':compensation'),'closure',(SELECT to_jsonb(c) FROM public.farm_v2_wallet_closures c WHERE user_id=p_user_id AND request_id=p_request_id)); END IF;
 IF v_count>1 OR (p_mode='cancel' AND v_count<>0) OR (p_mode='compensate' AND v_count<>1) THEN RAISE EXCEPTION 'RECONCILIATION_EVIDENCE_CONFLICT'; END IF;
 IF p_mode='cancel' THEN
  INSERT INTO public.farm_v2_wallet_closures VALUES(p_user_id,p_request_id,p_case_id,p_actor,p_evidence,'CANCELED',now()) ON CONFLICT(user_id,request_id) DO NOTHING;
  v_result:=jsonb_build_object('result_status','canceled');
 ELSE
  SELECT * INTO v_original FROM public.core_wallet_ledger WHERE id=(v_entries->0->>'id')::uuid;
  IF v_original.reason IN ('farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase') THEN
   v_result:=public.farm_v2_workshop_wallet_contract(v_original.reason,v_original.reference_id);
   IF v_result IS NULL OR v_original.currency<>(v_result->>'currency') OR v_original.reference_type<>v_original.reason
     OR v_original.amount<>abs((v_result->>'cost')::integer-(v_result->>'reward')::integer)
     OR v_original.direction<>(CASE WHEN (v_result->>'cost')::integer>(v_result->>'reward')::integer THEN 'debit' ELSE 'credit' END)
   THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  ELSE
  IF v_original.reference_id !~ '^[1-6]:[1-9][0-9]{0,9}$' THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  v_land:=split_part(v_original.reference_id,':',1)::integer; v_qty:=split_part(v_original.reference_id,':',2)::bigint;
  IF v_original.reason='farm_seed_purchase' THEN
   IF v_land=6 OR v_original.currency<>'coin' OR v_original.direction<>'debit' OR v_original.reference_type<>'farm_seed_pack' OR v_original.amount<>v_qty THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  ELSE
   v_unit:=CASE v_land WHEN 1 THEN 5 WHEN 2 THEN 2 ELSE 1 END; v_reward:=CASE v_land WHEN 4 THEN 2 WHEN 5 THEN 4 ELSE 1 END;
   IF v_original.direction<>'credit' OR v_original.reference_type<>v_original.reason OR v_original.currency<>(CASE v_land WHEN 6 THEN 'crystal' ELSE 'coin' END) OR v_qty%v_unit<>0 OR v_original.amount::bigint<>(v_qty/v_unit)*v_reward THEN RAISE EXCEPTION 'RECONCILIATION_SOURCE_INVALID'; END IF;
  END IF;
  END IF;
  PERFORM 1 FROM public.core_wallets WHERE owner_id=p_user_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.core_wallets WHERE owner_id=p_user_id AND status<>'active') AND NOT EXISTS(SELECT 1 FROM public.core_wallet_ledger WHERE owner_id=p_user_id AND idempotency_key='farm-v2:'||p_request_id||':compensation') THEN
   v_result:=jsonb_build_object('result_status','wallet_not_active');
  ELSE
  v_result:=public.core_wallet_apply_transaction(p_user_id,v_original.amount,v_original.currency,CASE v_original.direction WHEN 'debit' THEN 'credit' ELSE 'debit' END,
    'farm-v2:'||p_request_id||':compensation','farm_wallet_compensation',p_request_id,'farm_wallet_compensation',v_original.id);
  END IF;
  IF v_result->>'result_status' IN ('created','duplicate') THEN
   IF v_result->'transaction'->>'reversal_of' IS DISTINCT FROM v_original.id::text THEN RAISE EXCEPTION 'RECONCILIATION_EVIDENCE_CONFLICT'; END IF;
   INSERT INTO public.farm_v2_wallet_closures VALUES(p_user_id,p_request_id,p_case_id,p_actor,p_evidence,'COMPENSATED',now()) ON CONFLICT(user_id,request_id) DO NOTHING;
  END IF;
 END IF;
 INSERT INTO public.farm_v2_wallet_reconciliation_audit(user_id,request_id,case_id,actor,evidence,result_status) VALUES(p_user_id,p_request_id,p_case_id,p_actor,p_evidence,v_result->>'result_status');
 RETURN v_result;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.farm_v2_closed_wallet_request_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF TG_OP<>'INSERT' THEN
  -- Do not change non-Farm Core/V1 writers; protect both sides of a rename.
  IF OLD.idempotency_key LIKE 'farm-v2:%' OR NEW.idempotency_key LIKE 'farm-v2:%'
   OR OLD.reason IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase','farm_wallet_compensation')
   OR NEW.reason IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase','farm_wallet_compensation')
  THEN RAISE EXCEPTION 'FARM_LEDGER_IMMUTABLE'; END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF NEW.reason IN ('farm_seed_purchase','farm_crop_exchange','farm_crop_reward','farm_pot_synthesis','farm_decor_purchase','farm_mission_reward','farm_pet_food_purchase','farm_pet_purchase','farm_formation_purchase') AND EXISTS(
  SELECT 1 FROM public.farm_v2_wallet_closures c WHERE c.user_id=NEW.owner_id
  AND NEW.idempotency_key IN ('farm-v2:'||c.request_id||':primary','farm-v2:'||c.request_id||':primary:debit:coin','farm-v2:'||c.request_id||':primary:credit:coin','farm-v2:'||c.request_id||':primary:credit:crystal')
 ) THEN RAISE EXCEPTION 'FARM_MUTATION_COMPENSATED'; END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.farm_v2_apply_wallet_transaction(uuid,text,integer,text,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_apply_wallet_transaction(uuid,text,integer,text,text,text,text,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.farm_v2_operator_wallet_reconcile(uuid,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.farm_v2_operator_wallet_reconcile(uuid,text,text,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.farm_v2_closed_wallet_request_guard() FROM PUBLIC,anon,authenticated;

-- ===== 5. verification =====
create temp table _tsc_after on commit drop as
  select 'public.farm_v2_signin_cycles' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg((user_id, cycle_number, cycle_start_day, last_cycle_day, perfect_reward_claimed_at, created_at)::text, '' order by user_id, cycle_number)), '-') as digest
    from public.farm_v2_signin_cycles t
  union all
  select 'public.farm_v2_signin_days' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_signin_days t
  union all
  select 'public.farm_v2_signin_makeup_grants' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_signin_makeup_grants t
  union all
  select 'public.farm_v2_signin_perfect_badges' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_signin_perfect_badges t
  union all
  select 'public.farm_v2_coin_compensation' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_coin_compensation t
  union all
  select 'public.farm_v2_recovery_task' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_recovery_task t
  union all
  select 'public.farm_v2_player_state' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.farm_v2_player_state t
  union all
  select 'public.core_wallets' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.core_wallets t
  union all
  select 'public.core_wallet_ledger' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from public.core_wallet_ledger t;

do $verify$
declare missing text;
declare changed text;
begin
  select string_agg(name, ', ') into missing from (values
    ('public.farm_v2_signin_cycles'),
    ('public.farm_v2_signin_days'),
    ('public.farm_v2_signin_makeup_grants'),
    ('public.farm_v2_signin_perfect_badges')
  ) as required(name)
  where to_regclass(name) is null;
  if missing is not null then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: relations %', missing;
  end if;

  select string_agg(name, ', ') into missing from (values
    ('farm_v2_rewards.signin_v21_catalog()'),
    ('farm_v2_rewards.signin_v21_progress(text,integer)'),
    ('public.farm_v2_signin_status(text)'),
    ('public.farm_v2_signin_makeup_day(text,integer,integer)'),
    ('public.farm_v2_signin_pending_perfect_cycle(text)'),
    ('public.farm_v2_signin_claim_perfect(text,integer)'),
    ('public.farm_v2_signin_claim_coin_day(text,integer,integer)'),
    ('public.farm_v2_signin_makeup_coin_day(text,integer,integer)'),
    ('public.farm_v2_finish_recovery_task(uuid,text,text,text,text,timestamptz)'),
    ('public.farm_v2_transaction_health(timestamptz,integer)')
  ) as required(name)
  where to_regprocedure(name) is null;
  if missing is not null then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: functions %', missing;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'farm_v2_signin_cycles'
      and column_name in ('completed_at', 'reward_snapshot')
    group by table_name having count(*) = 2
  ) then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: signin cycle snapshot columns';
  end if;

  if (select count(*) from pg_trigger where tgname like 'farm_v2_signin_v21_%' and not tgisinternal) <> 2 then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: signin v21 triggers';
  end if;

  if farm_v2_rewards.signin_v21_catalog() is null then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: signin v21 catalog';
  end if;

  select string_agg(before.object || ' rows ' || before.rows || '->' || after.rows
                    || ' digest ' || before.digest || '->' || after.digest, ', ')
    into changed
    from _tsc_before before join _tsc_after after using (object)
   where before.rows <> after.rows or before.digest <> after.digest;
  if changed is not null then
    raise exception 'FARM_V2_INCREMENTAL_MUTATED_EXISTING_DATA: %', changed;
  end if;
end;
$verify$;

commit;
