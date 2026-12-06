create schema farm_v2_rewards;
create table public.farm_v2_signin_cycles (
  user_id text not null,
  cycle_number integer not null check (cycle_number >= 1),
  cycle_start_day date not null,
  last_cycle_day integer not null default 0 check (last_cycle_day between 0 and 30),
  perfect_reward_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id,cycle_number),
  unique (user_id,cycle_start_day)
);
create table public.farm_v2_signin_days (
  user_id text not null,
  cycle_number integer not null,
  cycle_day integer not null check (cycle_day between 1 and 30),
  signed_at timestamptz not null default now(),
  is_makeup boolean not null default false,
  reward_transaction_id uuid not null default gen_random_uuid(),
  primary key (user_id,cycle_number,cycle_day),
  unique (reward_transaction_id),
  foreign key (user_id,cycle_number) references public.farm_v2_signin_cycles(user_id,cycle_number)
);

insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
select 'legacy', cycle, DATE '2024-01-01' + 30 * cycle from generate_series(1,3) cycle;
insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
select 'legacy',1,day,day=2 from generate_series(1,30) day;
insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day,is_makeup)
select 'legacy',2,day,false from generate_series(1,29) day;
insert into public.farm_v2_signin_cycles(user_id,cycle_number,cycle_start_day)
select 'veteran', cycle, DATE '2022-01-01' + 30 * cycle from generate_series(1,36) cycle;
insert into public.farm_v2_signin_days(user_id,cycle_number,cycle_day)
select 'veteran',cycle,day from generate_series(1,36) cycle cross join generate_series(1,30) day;
