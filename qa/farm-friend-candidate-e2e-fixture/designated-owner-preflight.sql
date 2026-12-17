-- Owner preflight only. This script creates no identity, wallet, permission,
-- scope, or asset. Use in explicit read-only transaction before real entry.
DO $fixture$
DECLARE
 m uuid:=current_setting('farm_v2.friend_e2e_marker',true)::uuid;
 a uuid:=current_setting('farm_v2.friend_e2e_actor',true)::uuid;
 b uuid:=current_setting('farm_v2.friend_e2e_target_a',true)::uuid;
 c uuid:=current_setting('farm_v2.friend_e2e_target_b',true)::uuid;
 step text:=current_setting('farm_v2.friend_e2e_phase',true);
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
 t bigint:=floor(extract(epoch FROM clock_timestamp())*1000);
BEGIN
 IF current_database()<>'neondb' OR current_user<>'neondb_owner' OR session_user<>'neondb_owner'
 OR NOT public.farm_v2_friend_batch_candidate_native_target_v1()
 OR current_setting('farm_v2.friend_e2e_console',true) IS DISTINCT FROM 'cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb'
 THEN RAISE EXCEPTION 'FARM_FRIEND_E2E_NATIVE_TARGET_UNVERIFIED'; END IF;
 IF m IS NULL OR a IS NULL OR b IS NULL OR c IS NULL OR a=b OR a=c OR b=c
 OR step IS NULL OR step NOT IN ('fresh','entered')
 OR EXISTS(SELECT FROM unnest(ARRAY[a,b,c]) actor
  WHERE actor IN ('27c600af-0d47-402f-bcb8-ad34679a2acc','8d4355a2-dd91-4392-b1f8-12b9ec52d4fc'))
 THEN RAISE EXCEPTION 'FARM_FRIEND_E2E_SCOPE_INVALID'; END IF;
 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=m;
 IF NOT FOUND OR NOT s.enabled OR s.valid_until_ms<=t
 OR s.valid_until_ms>public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())+86400000
 OR (s.farm_deployment,s.core_deployment,s.farm_source,s.core_source) IS DISTINCT FROM (
  current_setting('farm_v2.friend_e2e_farm_deployment',true),current_setting('farm_v2.friend_e2e_core_deployment',true),
  current_setting('farm_v2.friend_e2e_farm_source',true),current_setting('farm_v2.friend_e2e_core_source',true))
 OR (SELECT count(*) FROM public.farm_v2_friend_batch_candidate_member_v1
     WHERE marker=m AND actor_id=a AND target_id IN (b,c) AND enabled)<>2
 OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_verifier_v1
     WHERE marker=m AND key_id=current_setting('farm_v2.friend_e2e_core_kid',true))
 THEN RAISE EXCEPTION 'FARM_FRIEND_E2E_BINDING_UNVERIFIED'; END IF;
 -- No synthetic hold or old candidate/recovery work is reused.
 IF EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_hold_v1 WHERE marker=m)
  OR EXISTS(SELECT FROM public.farm_v2_authorization_attempt WHERE user_id IN (a::text,b::text,c::text)
  AND (step='fresh' OR action<>'GET:/farm/v2/state' OR state<>'SETTLED' OR core_settled_at IS NULL))
  OR EXISTS(SELECT FROM public.farm_v2_mutation WHERE user_id IN (a::text,b::text,c::text)
  AND (step='fresh' OR transaction_state<>'COMPLETED' OR response IS NULL
    OR NOT ((action='paid-access:core-authoritative' AND request_id='farm-v2:core-paid-refresh:v1')
      OR (action='FARMER_SETTLE' AND request_id ~ '^login-settle:[0-9a-f-]{36}$'))))
 THEN RAISE EXCEPTION 'FARM_FRIEND_E2E_NOT_FRESH'; END IF;
 IF step='fresh' AND (EXISTS(SELECT FROM public.farm_v2_player_state WHERE user_id IN (a::text,b::text,c::text))
  OR EXISTS(SELECT FROM public.farm_v2_land WHERE user_id IN (a::text,b::text,c::text)))
 THEN RAISE EXCEPTION 'FARM_FRIEND_E2E_NOT_FRESH'; END IF;
 IF step='entered' AND (
  (SELECT count(*) FROM public.farm_v2_player_state
   WHERE user_id IN (a::text,b::text,c::text) AND first_farm_entered_at IS NOT NULL)<>3
  OR EXISTS(SELECT FROM unnest(ARRAY[a,b,c]) actor WHERE
   (SELECT array_agg(land_id ORDER BY land_id) FROM public.farm_v2_land WHERE user_id=actor::text)
   IS DISTINCT FROM ARRAY[1,2,3,4,5,6])
  OR EXISTS(SELECT FROM public.farm_v2_land WHERE user_id IN (a::text,b::text,c::text) AND planted_quantity<>0)
 ) THEN RAISE EXCEPTION 'FARM_FRIEND_E2E_REAL_ENTRY_REQUIRED'; END IF;
END $fixture$;
