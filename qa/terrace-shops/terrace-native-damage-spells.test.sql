\ir ../../lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-damage-spells-v1-up.sql
CREATE FUNCTION public.qa_fail_damage_spell_write() RETURNS trigger LANGUAGE plpgsql AS $fixture$
BEGIN
 IF NEW.source_type='farm_v2_terrace_damage_spell' AND NEW.source_key='forced-rollback' THEN RAISE EXCEPTION 'QA_FORCED_SPELL_FAILURE'; END IF;
 RETURN NEW;
END $fixture$;
CREATE TRIGGER qa_damage_spell_rollback BEFORE INSERT ON public.farm_v2_consumable_ledger
 FOR EACH ROW EXECUTE FUNCTION public.qa_fail_damage_spell_write();
DO $proof$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000001';
 t uuid:='d6000000-0000-4000-8000-000000000001'; w date; paused boolean;
 r jsonb; before_score bigint; two smallint[]; rock smallint; soil smallint;
BEGIN
 SELECT week,weekly_closed INTO w,paused FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF paused THEN RAISE EXCEPTION 'RUN_SPELL_PROOF_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,1,a,1,clock_timestamp()-interval '1 minute');
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,t);
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES
 (a::text,'farm_tian_gong_t04',2),(a::text,'farm_tian_gong_t06',5);
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE (week,team_id,layer_no)=(w,t,1);
 SELECT slot INTO rock FROM farm_v2_terrace.sealed_terrain_v1 WHERE layer=2 AND kind='rock' LIMIT 1;
 SELECT slot INTO soil FROM farm_v2_terrace.sealed_terrain_v1 WHERE layer=2 AND kind='soil' LIMIT 1;
 IF farm_v2_terrace.commit_private_damage_spell_v1(a,'invalid-rock',t,w,2::smallint,'T04',soil)->>'status' IS DISTINCT FROM 'rock_required'
 THEN RAISE EXCEPTION 'T04_MUST_TARGET_ROCK'; END IF;
 BEGIN
  PERFORM farm_v2_terrace.commit_private_damage_spell_v1(a,'forced-rollback',t,w,2::smallint,'T04',rock);
  RAISE EXCEPTION 'T04_FORCED_FAILURE_IGNORED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'QA_FORCED_SPELL_FAILURE' THEN RAISE; END IF;
 END;
 IF (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t04')<>2
 OR EXISTS(SELECT FROM farm_v2_terrace.native_damage_spell_uses_v1)
 THEN RAISE EXCEPTION 'T04_FORCED_FAILURE_LEFT_DEBIT'; END IF;
 r:=farm_v2_terrace.commit_private_damage_spell_v1(a,'rock',t,w,2::smallint,'T04',rock);
 IF r#>>'{targets,0,damage}' IS DISTINCT FROM '400' OR r#>>'{targets,0,cleared}' IS DISTINCT FROM 'true'
 OR r IS DISTINCT FROM farm_v2_terrace.commit_private_damage_spell_v1(a,'rock',t,w,2::smallint,'T04',rock)
 THEN RAISE EXCEPTION 'T04_TARGET_OR_REPLAY'; END IF;
 SELECT harmony INTO before_score FROM farm_v2_terrace.live_team_scores_v1 WHERE (week,team_id)=(w,t);
 SELECT ARRAY(SELECT slot FROM farm_v2_terrace.sealed_terrain_v1 WHERE layer=12 AND kind='rock' ORDER BY slot LIMIT 2) INTO two;
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE (week,team_id)=(w,t) AND (layer_no<12 OR NOT slot=ANY(two));
 r:=farm_v2_terrace.commit_private_damage_spell_v1(a,'few-targets',t,w,12::smallint,'T06',NULL);
 IF jsonb_array_length(r->'targets') IS DISTINCT FROM 2
 OR EXISTS(SELECT FROM jsonb_array_elements(r->'targets') j WHERE (j->>'damage')::int NOT BETWEEN 80 AND 120)
 OR r->>'marks' IS DISTINCT FROM '0'
 OR (SELECT harmony FROM farm_v2_terrace.live_team_scores_v1 WHERE (week,team_id)=(w,t))-before_score NOT BETWEEN 160 AND 240
 OR r IS DISTINCT FROM farm_v2_terrace.commit_private_damage_spell_v1(a,'few-targets',t,w,12::smallint,'T06',NULL)
 THEN RAISE EXCEPTION 'T06_FEWER_TARGETS_OR_SCORE'; END IF;
 r:=farm_v2_terrace.commit_private_damage_spell_v1(a,'second',t,w,12::smallint,'T06',NULL);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'T06_SECOND_USE_WRONG %',r; END IF;
 r:=farm_v2_terrace.commit_private_damage_spell_v1(a,'capped',t,w,12::smallint,'T06',NULL);
 IF r->>'status' IS DISTINCT FROM 'unconfirmed' OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t06')<>3
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE source_type='farm_v2_terrace_damage_spell')<>3
 OR EXISTS(SELECT FROM farm_v2_terrace.live_actor_team_scores_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.live_seat_day_v1)
 THEN RAISE EXCEPTION 'T06_CAP_OR_EXTRA_DEBIT'; END IF;
END $proof$;
\echo TERRACE_NATIVE_T04_T06_PG16_PASS
