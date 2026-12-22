-- Closed native Gonggong extension. Requires the installed native layer/seat/mark/score
-- authority and 20261222034705 chest/power bundle. Not a legacy-grid replacement.
BEGIN;
DO $check$
DECLARE f regprocedure:=to_regprocedure('farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)');
BEGIN
 IF f IS NULL OR to_regclass('farm_v2_terrace.live_gonggong_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.compute_native_base_power_v1(jsonb,jsonb,bigint,integer,double precision)') IS NULL
 OR to_regprocedure('terrace_chest.roll_and_seal_native_tap_v1(uuid,text)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND NOT p.prosecdef)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR has_function_privilege('farm_v2_runtime',f,'EXECUTE') THEN RAISE EXCEPTION 'GONGGONG_CLOSED_NATIVE_BASE_REQUIRED'; END IF;
END $check$;
CREATE TABLE farm_v2_terrace.gonggong_control_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL CHECK(NOT enabled));
INSERT INTO farm_v2_terrace.gonggong_control_v1 VALUES(true,false);
ALTER TABLE farm_v2_terrace.gonggong_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.gonggong_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact request and action proof. No reuse of a primary-grid, automatic, or
-- unrelated wallet permit. Locks both existing Core rows until settlement.
CREATE FUNCTION farm_v2_terrace.lock_gonggong_core_permit_v1(p_actor uuid,p_key text,p_attempt uuid)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $permit$
DECLARE q bigint;
BEGIN
 SELECT p.qualification INTO q FROM public.farm_v2_authorization_attempt a
 JOIN public.farm_v2_paid_operations p ON p.id=a.id
 WHERE a.id=p_attempt AND a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/gonggong' AND a.state='OPEN'
 AND p.user_id=p_actor AND p.request_id=p_key AND p.action='POST:/farm/v2/terrace/grid/gonggong' AND p.state='OPEN' FOR SHARE OF a,p;
 IF NOT FOUND OR q IS NULL OR q NOT BETWEEN 0 AND 2147483647 THEN RAISE EXCEPTION 'GONGGONG_PAID_PERMIT_UNVERIFIED'; END IF;
 RETURN q;
END $permit$;

CREATE FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
DECLARE c record; ids uuid[]; q bigint; joined timestamptz; access_ jsonb; pets jsonb; friends int;
 base int; mark_ jsonb; chest jsonb; display_ jsonb; extra int;
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RAISE EXCEPTION 'GONGGONG_SCOPE'; END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_SCOPE'; END IF;
 SELECT array_agg(id ORDER BY id) INTO ids FROM (SELECT a.id FROM public.farm_v2_authorization_attempt a WHERE a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/gonggong' AND a.state='OPEN' ORDER BY a.id LIMIT 2 FOR SHARE) b;
 IF cardinality(ids) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'GONGGONG_PAID_PERMIT_UNVERIFIED'; END IF;
 q:=farm_v2_terrace.lock_gonggong_core_permit_v1(p_actor,p_key,ids[1]);
 SELECT access_state,pet_state INTO access_,pets FROM public.farm_v2_player_state WHERE user_id=p_actor::text AND first_farm_entered_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_POWER_FACTS_UNVERIFIED'; END IF;
 friends:=farm_v2_terrace.lock_native_strike_friend_count_v1(p_actor,p_team,p_week,p_at);
 base:=farm_v2_terrace.compute_native_base_power_v1(access_,pets,q,friends,random());
 -- T04--T10 are forbidden on layer 13; never consume them. No Ding/mark
 -- stacking policy is established for this layer, so fail closed beforehand.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 display_:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF display_->'double_damage_chance_bps' IS DISTINCT FROM '0'::jsonb OR display_->'mark_bonus_bps' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'GONGGONG_DISPLAY_RULE_PENDING'; END IF;
 mark_:=farm_v2_terrace.resolve_native_mark_effect_v1(p_actor,p_key,p_team,p_week,'mark',1+floor(random()*5)::int,base,p_at);
 IF mark_->>'primaryKind' IS DISTINCT FROM 'mark' OR jsonb_typeof(mark_->'marks') IS DISTINCT FROM 'number' OR jsonb_typeof(mark_->'extraDamageOnly') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'GONGGONG_MARK_UNVERIFIED'; END IF;
 extra:=(mark_->>'extraDamageOnly')::int;
 IF extra NOT IN (0,base) THEN RAISE EXCEPTION 'GONGGONG_EXTRA_UNVERIFIED'; END IF;
 chest:=terrace_chest.roll_and_seal_native_tap_v1(p_actor,p_key);
 IF coalesce(chest->>'status','') NOT IN ('no_drop','awarded') THEN RAISE EXCEPTION 'GONGGONG_CHEST_UNCONFIRMED'; END IF;
 RETURN jsonb_build_object('baseStrike',base,'marks',mark_->'marks','extraDamageOnly',extra,'primaryOnly',true,'treasureSettled',true);
END $proof$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_private_gonggong_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $hit$
DECLARE
 c record; s farm_v2_terrace.team_seats_v1%ROWTYPE;
 atime timestamptz; stone_open boolean; strikes_before bigint; used_marks integer; base integer; marks integer; points integer; extra integer;
 proof jsonb; receipt jsonb; o oid; resolver regprocedure;
BEGIN
 -- Same order as ordinary taps: request -> team -> actor/week -> seat/day
 -- -> all terrain -> mountain. A received retry never needs a fresh draw.
 receipt:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,13,'gonggong','{}');
 IF receipt IS NOT NULL THEN RETURN receipt; END IF;
 PERFORM 1 FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-score-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week<>p_week OR c.weekly_closed THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO s FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) FOR UPDATE;
 IF NOT FOUND OR s.seated_at>atime THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT mark_taps INTO used_marks FROM farm_v2_terrace.live_seat_day_v1
 WHERE (week,team_id,seat_no,day)=(p_week,p_team,s.seat_no,c.day) FOR UPDATE;
 used_marks:=coalesce(used_marks,0);

 PERFORM 1 FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no,slot FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tile_geometry_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no,slot FOR UPDATE;
 IF (SELECT count(*) FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team))<>12
 OR (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 OR EXISTS(SELECT FROM farm_v2_terrace.live_layers_v1 l WHERE (l.week,l.team_id)=(p_week,p_team)
 AND (l.layer_no NOT BETWEEN 1 AND 12 OR l.slot_count IS DISTINCT FROM (ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[l.layer_no])) OR EXISTS(
  SELECT 1 FROM farm_v2_terrace.live_layers_v1 l
  LEFT JOIN farm_v2_terrace.live_tiles_v1 t USING(week,team_id,layer_no)
  LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
  WHERE (l.week,l.team_id)=(p_week,p_team)
  GROUP BY l.layer_no,l.slot_count HAVING count(t.slot)<>l.slot_count OR count(g.slot)<>l.slot_count
 ) THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT is_open,committed_strikes INTO stone_open,strikes_before FROM farm_v2_terrace.live_gonggong_v1
 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF NOT stone_open THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF used_marks>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;

 -- Owner authority resolves
 -- actor-bound power and T02 damage-only effects, and atomically
 -- settles the real natural treasure draw and any award.

 resolver:=to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)');
 SELECT relowner INTO o FROM pg_class WHERE oid='farm_v2_terrace.live_gonggong_v1'::regclass;
 IF resolver IS NULL OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=resolver AND proowner=o
    AND prokind='f' AND NOT prosecdef AND prorettype='jsonb'::regtype)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 EXECUTE 'SELECT farm_v2_terrace.resolve_gonggong_commit_authority_v1($1,$2,$3,$4,$5)'
  INTO proof USING p_actor,p_key,p_team,p_week,atime;
 IF jsonb_typeof(proof) IS DISTINCT FROM 'object' OR proof->'treasureSettled' IS DISTINCT FROM 'true'::jsonb
 OR proof->'primaryOnly' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(proof->'baseStrike') IS DISTINCT FROM 'number'
 OR jsonb_typeof(proof->'marks') IS DISTINCT FROM 'number'
 OR proof->>'baseStrike' !~ '^[0-9]{2,3}$' OR proof->>'marks' !~ '^[1-5]$'
 THEN RAISE EXCEPTION 'GONGGONG_AUTHORITY_UNCONFIRMED'; END IF;
 base:=(proof->>'baseStrike')::int;
 marks:=(proof->>'marks')::int;
 IF jsonb_typeof(proof->'extraDamageOnly') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'GONGGONG_EXTRA_UNVERIFIED'; END IF;
 extra:=(proof->>'extraDamageOnly')::int;
 IF extra NOT IN (0,base) THEN RAISE EXCEPTION 'GONGGONG_EXTRA_UNVERIFIED'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.native_mark_effect_uses_v1 m
 WHERE (m.actor_id,m.request_key,m.team_id,m.week)=(p_actor,p_key,p_team,p_week)
 AND m.result->'marks'=proof->'marks' AND m.result->'extraDamageOnly'=proof->'extraDamageOnly' AND m.result->>'primaryKind'='mark')
 OR NOT EXISTS(SELECT FROM terrace_chest.native_tap_links_v1 l WHERE (l.actor_id,l.request_key)=(p_actor,p_key))
 THEN RAISE EXCEPTION 'GONGGONG_NATIVE_RECEIPT_SOURCE_REQUIRED'; END IF;
 IF base NOT BETWEEN 30 AND 157 THEN RAISE EXCEPTION 'GONGGONG_AUTHORITY_UNCONFIRMED'; END IF;

 -- The shared score helper takes a finite-grid cap. Gonggong is unbreakable,
 -- so pass base as the cap and count the full effective natural base strike.
 points:=farm_v2_terrace.reserve_personal_score_v1(p_actor,p_key,p_team,p_week,13::smallint,atime,'mark',base,base);
 UPDATE farm_v2_terrace.live_gonggong_v1 SET committed_strikes=strikes_before+1
 WHERE (week,team_id)=(p_week,p_team) AND is_open AND committed_strikes=strikes_before;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_LIFECYCLE_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_seat_day_v1 AS q (week,team_id,seat_no,day,mark_taps)
 VALUES(p_week,p_team,s.seat_no,c.day,1)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE SET mark_taps=q.mark_taps+1
 WHERE q.mark_taps=used_marks;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_QUOTA_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 AS a (week,team_id,actor_id,marks,effective_base_breaks)
 VALUES(p_week,p_team,p_actor,marks,points)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE
 SET marks=a.marks+excluded.marks,effective_base_breaks=a.effective_base_breaks+excluded.effective_base_breaks;
 receipt:=jsonb_build_object('status','ok','damage',base+extra,'marks',marks);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,13,'gonggong','{}',receipt);
END $hit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_gonggong_attempt_v1(p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $attempt$
DECLARE receipt jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_request LIKE 'auto-hunt:v1:%' OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM farm_v2_terrace.lock_gonggong_core_permit_v1(p_actor,p_request,p_attempt);
 receipt:=farm_v2_terrace.commit_private_gonggong_v1(p_actor,p_request,p_team,p_week);
 IF receipt->>'status'='ok' THEN
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,farm_v2_terrace.native_mark_effects_verified_after_receipt,terrace_chest.native_chest_tap_source_at_commit IMMEDIATE;
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,farm_v2_terrace.native_mark_effects_verified_after_receipt,terrace_chest.native_chest_tap_source_at_commit DEFERRED;
 END IF;
 RETURN receipt;
END $attempt$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_gonggong_core_permit_v1(uuid,text,uuid),farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz),farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Deliberately no runtime grant: after real isolated validation and rule approval,
-- a separately authorized increment may remove the CHECK(NOT enabled) and grant
-- only this wrapper, then enable it. Never grant resolver/permit/commit directly.
COMMIT;
