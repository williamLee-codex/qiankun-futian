\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-personal-score-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-clock-safe-tap-v1-up.sql
\ir ../../lib/db/migrations/0002_farm_v2_game_baseline.sql
\ir ../../lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql
\ir ../../lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql
\ir ../../lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql
CREATE TABLE public.core_wallets(owner_id uuid PRIMARY KEY);
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-awards-v1-up.sql
CREATE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user_id text) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fixture$
 SELECT user_id::uuid FROM public.farm_v2_player_state
 WHERE user_id=p_user_id AND current_database()='farm_terrace_sealed_local'
   AND inet_server_addr()='127.0.0.1'::inet
$fixture$;
REVOKE ALL ON FUNCTION public.farm_v2_resolve_verified_wallet_owner(text) FROM PUBLIC;
\ir ../../deploy/farm-v2-api/migrations/terrace-native-chest-tap-source-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-break-week-snapshot-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-seat-mark-law-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-gonggong-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-layer-fruit-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-primary-tap-v1-up.sql

DO $setup$
DECLARE a constant uuid:='d3000000-0000-4000-8000-000000000010';
 t constant uuid:='d3000000-0000-4000-8000-000000000001';
 w date; closed boolean;
BEGIN
 SELECT week,weekly_closed INTO w,closed FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF closed THEN RAISE EXCEPTION 'RUN_PRIMARY_FIXTURE_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES (a::text,'{}','{}','{}','{}','{}');
 INSERT INTO public.core_wallets VALUES(a);
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal)
 VALUES(w,t,1,a,1,clock_timestamp()-interval '1 minute','captain',1);
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,t);
 IF farm_v2_terrace.commit_private_primary_tap_v1(a,'no-resolver',t,w,1::smallint,0::smallint,false)
    IS DISTINCT FROM '{"status":"unconfirmed"}'::jsonb
 OR EXISTS(SELECT FROM farm_v2_terrace.live_seat_day_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1)
 THEN RAISE EXCEPTION 'PRIMARY_WITHOUT_RESOLVER_WROTE'; END IF;
END $setup$;
CREATE TEMP TABLE fixture_treasure_draw(request_key text PRIMARY KEY);
CREATE FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_kind text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fixture$
BEGIN
 IF current_database()<>'farm_terrace_sealed_local' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'SYNTHETIC_PRIMARY_FIXTURE_ONLY'; END IF;
 INSERT INTO pg_temp.fixture_treasure_draw VALUES(p_key);
 IF p_key<>'false-attestation' THEN
  PERFORM terrace_chest.seal_native_tap_v1(p_actor,p_key,NULL,NULL,NULL);
 END IF;
 RETURN jsonb_build_object('primaryOnly',true,'treasureSettled',p_key<>'bad-treasure','eventSettled',true,
  'event',NULL,'baseStrike',136,'primaryDamage',204,
  'marks',CASE WHEN p_kind='mark' THEN 2 ELSE 0 END);
END $fixture$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(
 uuid,text,uuid,date,smallint,smallint,text,timestamptz) FROM PUBLIC;
DO $proof$
DECLARE a constant uuid:='d3000000-0000-4000-8000-000000000010';
 t constant uuid:='d3000000-0000-4000-8000-000000000001';
 missing_player constant uuid:='d3000000-0000-4000-8000-000000000011';
 w date; r jsonb;
BEGIN
 SELECT week INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF farm_v2_terrace.commit_private_primary_tap_v1(a,'no-neighbor',t,w,1::smallint,8::smallint,false)->>'status'
   IS DISTINCT FROM 'slot_not_strikeable' THEN RAISE EXCEPTION 'PRIMARY_BYPASSED_NEIGHBOR'; END IF;
 r:=farm_v2_terrace.commit_private_primary_tap_v1(a,'first',t,w,1::smallint,0::smallint,false);
 IF r->>'damage' IS DISTINCT FROM '120' OR r->>'cleared' IS DISTINCT FROM 'true'
 OR r#>>'{quota,stamp_remaining}' IS DISTINCT FROM '2'
 OR r IS DISTINCT FROM farm_v2_terrace.commit_private_primary_tap_v1(a,'first',t,w,1::smallint,0::smallint,false)
 OR (SELECT count(*) FROM pg_temp.fixture_treasure_draw)<>1
 THEN RAISE EXCEPTION 'PRIMARY_REPLAY_OR_EFFECTIVE_DAMAGE'; END IF;
 r:=farm_v2_terrace.commit_private_primary_tap_v1(a,'auto',t,w,1::smallint,NULL,true);
 IF r->>'slot' IS DISTINCT FROM '1' OR r->>'damage' IS DISTINCT FROM '204'
 OR r->>'barrier_left' IS DISTINCT FROM '46'
 THEN RAISE EXCEPTION 'PRIMARY_AUTO_HIGHEST_LEGAL'; END IF;
 BEGIN
  PERFORM farm_v2_terrace.commit_private_primary_tap_v1(a,'bad-treasure',t,w,1::smallint,1::smallint,false);
  RAISE EXCEPTION 'UNSETTLED_PRIMARY_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_PRIMARY_AUTHORITY_UNCONFIRMED' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM farm_v2_terrace.commit_private_primary_tap_v1(a,'false-attestation',t,w,1::smallint,1::smallint,false);
  RAISE EXCEPTION 'UNBOUND_AWARD_ATTESTATION_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_PRIMARY_AUTHORITY_UNCONFIRMED' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM pg_temp.fixture_treasure_draw)<>2
 OR (SELECT count(*) FROM terrace_chest.native_tap_links_v1)<>2
 OR (SELECT count(*) FROM farm_v2_terrace.personal_score_receipts_v1)<>2
 OR (SELECT effective_base_breaks FROM farm_v2_terrace.live_actor_team_scores_v1)<>256
 OR (SELECT harmony FROM farm_v2_terrace.live_team_scores_v1)<>324
 OR (SELECT barrier FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no,slot)=(w,t,1,1))<>46
 THEN RAISE EXCEPTION 'PRIMARY_SCORE_OR_ROLLBACK_DRIFT'; END IF;

 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE week=w AND team_id=t AND layer_no=1 AND slot<>1;
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,2,missing_player,1,clock_timestamp());
 BEGIN
  PERFORM farm_v2_terrace.commit_private_primary_tap_v1(a,'last-without-reward',t,w,1::smallint,1::smallint,false);
  RAISE EXCEPTION 'UNSETTLED_LAYER_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_LAYER_PLAYER_UNVERIFIED' THEN RAISE; END IF;
 END;
 IF (SELECT count(*) FROM pg_temp.fixture_treasure_draw)<>2
 OR EXISTS(SELECT FROM public.farm_v2_terrace_fruit_grants)
 THEN RAISE EXCEPTION 'PRIMARY_LAYER_ROLLBACK_LEAK'; END IF;
 DELETE FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(w,t,missing_player);
 r:=farm_v2_terrace.commit_private_primary_tap_v1(a,'last-with-reward',t,w,1::smallint,1::smallint,false);
 IF r->>'damage' IS DISTINCT FROM '46' OR r#>>'{quota,stamp_remaining}' IS DISTINCT FROM '0'
 OR (SELECT zhu FROM public.farm_v2_terrace_fruit_grants WHERE user_id=a) IS DISTINCT FROM 6
 THEN RAISE EXCEPTION 'PRIMARY_LAST_TILE_WRONG'; END IF;
 r:=farm_v2_terrace.commit_private_primary_tap_v1(a,'assist',t,w,2::smallint,NULL,true);
 IF r->>'kind' IS DISTINCT FROM 'assist' OR r->>'marks' IS DISTINCT FROM '0' OR
 (SELECT effective_base_breaks FROM farm_v2_terrace.live_actor_team_scores_v1)<>302
 OR (SELECT count(*) FROM farm_v2_terrace.personal_score_receipts_v1)<>3
 OR (SELECT count(*) FROM farm_v2_terrace.mutation_receipts_v1)<>4
 OR (SELECT count(*) FROM terrace_chest.native_tap_links_v1)<>4
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'PRIMARY_ASSIST_OR_BOUNDARY'; END IF;
END $proof$;
\echo TERRACE_NATIVE_PRIMARY_TAP_WITH_TEST_RESOLVER_PASS

DO $law$
DECLARE a constant uuid:='d3000000-0000-4000-8000-000000000010';
 t constant uuid:='d3000000-0000-4000-8000-000000000001';
 w date; expected int; applied int; marks int;
BEGIN
 SELECT week INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 SELECT coalesce(sum((r.receipt->>'marks')::integer),0) INTO expected FROM farm_v2_terrace.mutation_receipts_v1 r
   WHERE (r.week,r.team_id,r.actor_id)=(w,t,a) AND r.operation='tap' AND r.receipt->>'status'='ok';
 SELECT coalesce(sum(e.marks),0) INTO applied FROM farm_v2_terrace.native_seat_mark_entries_v1 e
   WHERE (e.week,e.team_id,e.actor_id)=(w,t,a);
 SELECT s.marks INTO marks FROM farm_v2_terrace.live_actor_team_scores_v1 s
   WHERE (s.week,s.team_id,s.actor_id)=(w,t,a);
 IF expected<=0 OR expected<>applied OR marks IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'PRIMARY_MARKS_NOT_ROUTED_EXACTLY_ONCE_TO_SEAT'; END IF;
END $law$;
SELECT 'FARM_TERRACE_PRIMARY_TO_SEAT_MARK_LEDGER_PG16_PASS';
