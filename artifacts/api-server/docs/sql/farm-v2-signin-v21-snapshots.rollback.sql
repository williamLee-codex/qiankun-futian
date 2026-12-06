begin;
lock table public.farm_v2_signin_days, public.farm_v2_signin_cycles in access exclusive mode;

do $rollback$
begin
  if exists (select 1 from public.farm_v2_signin_cycles where reward_snapshot is not null) then
    raise exception 'SIGNIN_V21_ROLLBACK_REQUIRES_PRESERVING_ISSUED_SNAPSHOTS';
  end if;
end;
$rollback$;

drop trigger farm_v2_signin_v21_record_completion on public.farm_v2_signin_days;
drop trigger farm_v2_signin_v21_freeze_cycle on public.farm_v2_signin_cycles;
drop function farm_v2_rewards.signin_v21_record_completion();
drop function farm_v2_rewards.signin_v21_freeze_cycle();
drop function farm_v2_rewards.signin_v21_progress(text, integer);
drop function farm_v2_rewards.signin_v21_catalog();
alter table public.farm_v2_signin_cycles drop column completed_at, drop column reward_snapshot;
commit;
