begin;
do $test$
declare
  snap jsonb;
  marker timestamptz;
  progress jsonb;
begin
  if (select count(*) from public.farm_v2_signin_cycles where user_id='legacy' and completed_at is not null) <> 1
     or exists(select 1 from public.farm_v2_signin_cycles where reward_snapshot is not null)
     or exists(select 1 from public.farm_v2_signin_cycles where perfect_reward_claimed_at is not null) then
    raise exception 'Legacy migration changed award schedule, receipt, or qualification';
  end if;

  insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
  values('legacy',4,DATE '2025-01-01') returning reward_snapshot into snap;
  if snap->>'ordinal' <> '2' or snap->>'stage' <> '2'
     or snap#>>'{daily,0,quantity}' <> '12' or snap#>>'{perfect,coins}' <> '250' then
    raise exception 'Snapshot did not advance from historical completion';
  end if;
  progress := farm_v2_rewards.signin_v21_progress('legacy',4);
  if progress->>'completedCycles' <> '1' or progress->>'perfectCycleNumber' <> '1'
     or progress#>>'{perfect,coins}' <> '200'
     or progress#>>'{rewardSnapshot,perfect,coins}' <> '250' then
    raise exception 'Deferred legacy perfect reward used new cycle values';
  end if;
  insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day)
  select 'legacy',4,day from generate_series(1,29) day;
  if (select completed_at from public.farm_v2_signin_cycles where user_id='legacy' and cycle_number=4) is not null then
    raise exception '29 cells cannot complete a cycle';
  end if;

  begin
    insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
    values('legacy',4,30,true);
    select completed_at into strict marker from public.farm_v2_signin_cycles where user_id='legacy' and cycle_number=4;
    if marker is null then raise exception 'Missing completion marker after makeup'; end if;
    raise exception using errcode='ZX001', message='simulate transaction failure after completion';
  exception when sqlstate 'ZX001' then
    null;
  end;
  if exists (select 1 from public.farm_v2_signin_days where user_id='legacy' and cycle_number=4 and cycle_day=30)
     or (select completed_at from public.farm_v2_signin_cycles where user_id='legacy' and cycle_number=4) is not null then
    raise exception 'Completion or signed cell survived failed transaction';
  end if;
  insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
  values('legacy',4,30,true) on conflict do nothing;
  insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
  values('legacy',4,30,true) on conflict do nothing;
  if (select count(*) from public.farm_v2_signin_cycles where user_id='legacy' and completed_at is not null) <> 2
     or (select reward_snapshot from public.farm_v2_signin_cycles where user_id='legacy' and cycle_number=4) <> snap then
    raise exception 'Duplicate retry changed qualification count or snapshot';
  end if;
  insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
  values('veteran',37,DATE '2025-07-01') returning reward_snapshot into snap;
  if snap->>'stage' <> '7' or snap#>>'{daily,29,grade}' <> 'immortal'
     or snap#>>'{daily,29,quantity}' <> '1' or snap#>>'{perfect,coins}' <> '1000' then
    raise exception 'Stage VII reward schedule mismatch';
  end if;
end;
$test$;
rollback;
