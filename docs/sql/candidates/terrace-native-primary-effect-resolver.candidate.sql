-- Owner-side effects for BOTH 664 primary modes, through canonical writer only.
-- Runtime root must mount a protected dispatcher; this is not a new RPC or cron.
BEGIN;
CREATE FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_kind text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $effects$
DECLARE clock_ record; run_clock record; permit_ids uuid[]; permit_ uuid; auto_ boolean;
 base_ int; amp jsonb; mark_ jsonb; treasure jsonb; chest jsonb; raw_marks int;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_kind IS NULL OR p_kind NOT IN ('mark','assist')
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
 IF to_regprocedure('terrace_chest.roll_and_seal_native_tap_v1(uuid,text)') IS NULL
 OR to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_locked_native_base_power_v1(uuid,text,uuid,date,date,smallint,smallint,timestamp with time zone,boolean,uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_native_mark_effect_v1(uuid,text,uuid,date,text,integer,integer,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED'; END IF;
 SELECT * INTO clock_ FROM farm_v2_terrace.live_clock_v1(p_at);
 IF clock_.weekly_closed OR clock_.week IS DISTINCT FROM p_week
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
 auto_:=p_key LIKE 'auto-hunt:v1:%';
 IF auto_ THEN
  IF p_kind<>'mark' OR p_key NOT IN (
    format('auto-hunt:v1:%s:%s:1',p_team,to_char(clock_.day,'YYYY-MM-DD')),
    format('auto-hunt:v1:%s:%s:2',p_team,to_char(clock_.day,'YYYY-MM-DD')),
    format('auto-hunt:v1:%s:%s:3',p_team,to_char(clock_.day,'YYYY-MM-DD')))
  THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
  SELECT * INTO run_clock FROM farm_v2_terrace.auto_hunt_daily_clock_v1(p_at);
  IF run_clock.reached IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
 ELSE
  SELECT array_agg(id ORDER BY id) INTO permit_ids FROM (
   SELECT a.id FROM public.farm_v2_authorization_attempt a
   WHERE a.user_id=p_actor::text AND a.request_id=p_key
   AND a.action='POST:/farm/v2/terrace/grid/tap'
   AND a.state='OPEN'
   ORDER BY a.id LIMIT 2 FOR SHARE OF a
  ) bounded;
  IF cardinality(permit_ids) IS DISTINCT FROM 1
  THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_PERMIT_UNVERIFIED'; END IF;
  permit_:=permit_ids[1];
 END IF;
 base_:=farm_v2_terrace.resolve_locked_native_base_power_v1(
  p_actor,p_key,p_team,p_week,clock_.day,p_layer,p_slot,p_at,auto_,permit_);
 -- Existing amplification locks the display; unknown stacking aborts this transaction.
 amp:=farm_v2_terrace.resolve_native_amplification_v1(p_actor,p_key,p_team,p_week,p_kind,base_,p_at);
 IF amp->>'status'='stacking_rule_pending' THEN RAISE EXCEPTION 'TERRACE_PRIMARY_STACKING_PENDING'; END IF;
 IF amp->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED'; END IF;
 treasure:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF p_kind='mark' AND treasure->'mark_bonus_bps' IS DISTINCT FROM '0'::jsonb
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_MARK_BONUS_UNVERIFIED'; END IF;
 raw_marks:=CASE WHEN p_kind='mark' THEN 1+floor(random()*5)::int ELSE 0 END;
 mark_:=farm_v2_terrace.resolve_native_mark_effect_v1(p_actor,p_key,p_team,p_week,p_kind,raw_marks,base_,p_at);
 IF mark_->>'primaryKind' IS DISTINCT FROM p_kind OR jsonb_typeof(mark_->'marks') IS DISTINCT FROM 'number'
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED'; END IF;
 chest:=terrace_chest.roll_and_seal_native_tap_v1(p_actor,p_key);
 IF coalesce(chest->>'status','') NOT IN ('no_drop','awarded')
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_CHEST_UNCONFIRMED'; END IF;
 -- The primary commit verifies same native mark/chest rows and attaches a
 -- deferred receipt. Daily interactions have no role, quota or event here.
 RETURN jsonb_build_object('primaryOnly',true,'eventSettled',true,'event',NULL,'treasureSettled',true,
  'baseStrike',base_,'primaryDamage',amp->'primaryDamage','marks',mark_->'marks');
END $effects$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
