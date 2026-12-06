-- Requires an isolated database with one synthetic verified farm player.
begin;
do $test$
declare
 player text;
 owner uuid;
 today date := (now() at time zone 'Asia/Taipei' - interval '5 hours')::date;
 result jsonb;
 expected jsonb;
 by_kind text;
 day integer;
 quantity integer;
 grade text;
 before_count integer;
 after_count integer;
 ordinal integer;
 stage integer := 0;
 perfect_coins integer[] := array[200,250,300,400,500,750,1000];
 perfect_crystals integer[] := array[3,4,5,6,8,10,12];
 perfect_materials integer[] := array[2,3,4,5,6,8,10];
 makeup_grade text[] := array['玄','玄','玄','地','地','天','天'];
 makeup_quantity integer[] := array[1,1,2,1,2,1,2];
begin
 select user_id,public.farm_v2_resolve_verified_wallet_owner(user_id) into player,owner
 from public.farm_v2_player_state
 where public.farm_v2_resolve_verified_wallet_owner(user_id) is not null
 and not exists (select 1 from public.farm_v2_signin_cycles where user_id=farm_v2_player_state.user_id)
 limit 1;
 if player is null then raise exception 'Synthetic verified player required'; end if;
 foreach ordinal in array array[1,2,4,7,13,25,37] loop
 stage := stage+1;
 begin
 update public.farm_v2_player_state set warehouse_state='{"workshop":{"pots":[],"materials":{}}}' where user_id=player;
 insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day,perfect_reward_claimed_at)
 select player,cycle,today-30*(ordinal-cycle),now() from generate_series(1,ordinal-1) cycle;
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day)
 select player,cycle,cell from generate_series(1,ordinal-1) cycle cross join generate_series(1,30) cell;

 for day in 1..30 loop
  begin
   insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
   values(player,ordinal,today-(day-1)) returning reward_snapshot->'daily'->(day-1) into expected;
   quantity:=(expected->>'quantity')::integer;
   by_kind:=expected->>'item';
   result:=farm_v2_rewards.signin(player,'claim',null);
   if result->>'status' is distinct from 'claimed' then raise exception 'Failed day %: %',day,result; end if;
   if by_kind in ('coins','crystals') then
    if (select amount from public.core_wallet_ledger where owner_id=owner and idempotency_key='farm-v2:signin:'||player||':'||ordinal||':'||day) is distinct from quantity
    then raise exception 'Wrong wallet award on day %',day; end if;
   elsif by_kind='random_pot' then
    grade:=case expected->>'grade' when 'yellow' then '黃' when 'mystic' then '玄' when 'earth' then '地' when 'heaven' then '天' when 'immortal' then '仙' end;
    select jsonb_array_length(warehouse_state#>'{workshop,pots}') into after_count from public.farm_v2_player_state where user_id=player;
    if after_count is distinct from quantity or exists(select 1 from jsonb_array_elements(result->'pots') p where p->>'grade' is distinct from grade)
    then raise exception 'Wrong pot award on day %',day; end if;
   elsif by_kind in ('spirit_sand','jade_marrow') then
    if (select (warehouse_state#>>array['workshop','materials',case by_kind when 'spirit_sand' then '蘊靈砂' else '九霄玉髓' end])::integer from public.farm_v2_player_state where user_id=player) is distinct from quantity
    then raise exception 'Wrong materials award on day %',day; end if;
   elsif (select ledger.quantity from public.farm_v2_consumable_ledger ledger
          where user_id=player and item_id=by_kind and source_type='signin'
            and source_key=ordinal||':'||day) is distinct from (expected->>'quantity')::integer then
    raise exception 'Wrong consumable award on day %',day;
   end if;
   if farm_v2_rewards.signin(player,'claim',null)->>'status' is distinct from 'already_signed' then
    raise exception 'Duplicate day % was not rejected',day;
   end if;
   raise exception using errcode='ZX001', message='rollback one daily case';
  exception when sqlstate 'ZX001' then null;
  end;
 end loop;

 insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day) values(player,ordinal,today-29);
 insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day)
 select player,ordinal,d from generate_series(1,30) d where d<>20;
 result:=farm_v2_rewards.signin(player,'makeup',20);
 if result->>'status' is distinct from 'claimed'
 or jsonb_array_length(result->'pots') is distinct from makeup_quantity[stage]
 or exists(select 1 from jsonb_array_elements(result->'pots') p where p->>'grade' is distinct from makeup_grade[stage])
 then raise exception 'Wrong makeup pot award: %',result; end if;
 result:=farm_v2_rewards.signin(player,'status',null);
 if result#>>'{progress,completedCycles}' is distinct from ordinal::text or result->>'perfectAttendanceReady' is distinct from 'true'
 then raise exception 'Makeup did not qualify for perfect attendance'; end if;
 result:=farm_v2_rewards.signin(player,'perfect',null);
 if result->>'coins' is distinct from perfect_coins[stage]::text or result->>'crystals' is distinct from perfect_crystals[stage]::text
 or result->>'蘊靈砂' is distinct from perfect_materials[stage]::text or result->>'九霄玉髓' is distinct from perfect_materials[stage]::text
 or result->>'badge' is distinct from '1' then raise exception 'Wrong stage % perfect award: %',stage,result; end if;
 if (select count(*) from public.core_wallet_ledger where owner_id=owner and reason='farm_v2_signin_perfect' and reference_id=ordinal::text)<>2
 or (select count(*) from public.farm_v2_signin_perfect_badges where user_id=player and cycle_number=ordinal)<>1
 then raise exception 'Perfect award ledger or badge not stored'; end if;
 if farm_v2_rewards.signin(player,'perfect',null)->>'status' is distinct from 'incomplete' then
  raise exception 'Duplicate perfect reward was not rejected';
 end if;
 raise notice 'Verified tier % (cycle %) daily grants, makeup, perfect award and replay',stage,ordinal;
 raise exception using errcode='ZX002', message='rollback one stage';
 exception when sqlstate 'ZX002' then null;
 end;
 end loop;
end;
$test$;
rollback;
