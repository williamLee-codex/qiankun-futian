begin;

alter table public.farm_v2_signin_cycles
  add column completed_at timestamptz,
  add column reward_snapshot jsonb;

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
where cycle.user_id = history.user_id and cycle.cycle_number = history.cycle_number;

create function farm_v2_rewards.signin_v21_catalog() returns jsonb
language sql immutable set search_path = ''
as $catalog$
  select /*__SIGNIN_V21_CATALOG__*/ null::jsonb;
$catalog$;

create function farm_v2_rewards.signin_v21_freeze_cycle() returns trigger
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

create trigger farm_v2_signin_v21_freeze_cycle
before insert on public.farm_v2_signin_cycles
for each row execute function farm_v2_rewards.signin_v21_freeze_cycle();

create function farm_v2_rewards.signin_v21_record_completion() returns trigger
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

create trigger farm_v2_signin_v21_record_completion
after insert on public.farm_v2_signin_days
for each row execute function farm_v2_rewards.signin_v21_record_completion();

-- Internal projection for the authenticated sign-in RPC. The caller must
-- resolve the player before selecting this data.
create function farm_v2_rewards.signin_v21_progress(player_id text, period integer) returns jsonb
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

commit;
