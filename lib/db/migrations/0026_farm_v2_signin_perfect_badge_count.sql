-- Extend the existing owner-only projection called by the verified signin RPC.
-- No new callable function, ledger grant, reward mutation, or historical backfill.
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
    'perfectBadges', (select count(*) from public.farm_v2_signin_perfect_badges where user_id = player_id),
    'rewardSnapshot', current_cycle.reward_snapshot,
    'perfectCycleNumber', pending.cycle_number,
    'perfect', case when pending.cycle_number is null then current_cycle.reward_snapshot->'perfect'
      when pending.reward_snapshot is null then farm_v2_rewards.signin_v21_catalog() #> '{perfect,0}'
      else pending.reward_snapshot->'perfect' end
  )
  from current_cycle left join pending on true;
$projection$;
