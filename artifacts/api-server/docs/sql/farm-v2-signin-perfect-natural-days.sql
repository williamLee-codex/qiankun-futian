BEGIN;
SET LOCAL lock_timeout = '3s';
DO $preflight$
BEGIN
  IF pg_catalog.pg_get_functiondef('public.farm_v2_signin_claim_perfect(text,integer)'::regprocedure)
    IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION public.farm_v2_signin_claim_perfect(p_user_id text, p_cycle_number integer)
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
end; $function$
$expected$ THEN
    RAISE EXCEPTION 'Unexpected definition: farm_v2_signin_claim_perfect';
  END IF;
  IF pg_catalog.pg_get_functiondef('public.farm_v2_signin_cycle_summary(text,integer)'::regprocedure)
    IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION public.farm_v2_signin_cycle_summary(p_user_id text, p_cycle_number integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
end; $function$
$expected$ THEN
    RAISE EXCEPTION 'Unexpected definition: farm_v2_signin_cycle_summary';
  END IF;
  IF pg_catalog.pg_get_functiondef('public.farm_v2_signin_pending_perfect_cycle(text)'::regprocedure)
    IS DISTINCT FROM $expected$CREATE OR REPLACE FUNCTION public.farm_v2_signin_pending_perfect_cycle(p_user_id text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select c.cycle_number from public.farm_v2_signin_cycles c
 where c.user_id=p_user_id and c.perfect_reward_claimed_at is null
 and (select count(*) from public.farm_v2_signin_days d
      where d.user_id=c.user_id and d.cycle_number=c.cycle_number)=30
 order by c.cycle_number asc limit 1;
$function$
$expected$ THEN
    RAISE EXCEPTION 'Unexpected definition: farm_v2_signin_pending_perfect_cycle';
  END IF;
END;
$preflight$;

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
begin
 select * into v_cycle from public.farm_v2_signin_cycles
 where user_id=p_user_id and cycle_number=p_cycle_number for update;
 if not found then return jsonb_build_object('status','cycle_not_found'); end if;
 if v_cycle.perfect_reward_claimed_at is not null then
  return jsonb_build_object('status','already_claimed'); end if;
 select count(*) into v_count from public.farm_v2_signin_days
 where user_id=p_user_id and cycle_number=p_cycle_number and not is_makeup;
 if v_count<>30 then return jsonb_build_object('status','incomplete','signedDays',v_count); end if;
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
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_cycle_summary(p_user_id text, p_cycle_number integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
 'perfectAttendanceReady',(coalesce(array_length(v_signed,1),0)=30 and cardinality(v_makeup)=0 and v_cycle.perfect_reward_claimed_at is null),
 'perfectAttendanceClaimed',(v_cycle.perfect_reward_claimed_at is not null));
end; $function$;

CREATE OR REPLACE FUNCTION public.farm_v2_signin_pending_perfect_cycle(p_user_id text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select c.cycle_number from public.farm_v2_signin_cycles c
 where c.user_id=p_user_id and c.perfect_reward_claimed_at is null
 and (select count(*) from public.farm_v2_signin_days d
      where d.user_id=c.user_id and d.cycle_number=c.cycle_number and not d.is_makeup)=30
 order by c.cycle_number asc limit 1;
$function$;

COMMIT;
