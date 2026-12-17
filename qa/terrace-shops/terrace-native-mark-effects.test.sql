\ir ../../lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-personal-score-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-gonggong-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-mark-effects-v1-up.sql
DO $proof$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000001';
 t uuid:='d6100000-0000-4000-8000-000000000001'; w date; paused boolean;
 atime timestamptz; initial_join timestamptz:=clock_timestamp()-interval '1 minute'; r jsonb;
BEGIN
 SELECT week,weekly_closed INTO w,paused FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF paused THEN RAISE EXCEPTION 'RUN_MARK_PROOF_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,1,a,1,initial_join);
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,t);
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES
 (a::text,'farm_tian_gong_t01',2),(a::text,'farm_tian_gong_t02',2),(a::text,'farm_tian_gong_t03',2);
 IF farm_v2_terrace.activate_native_mark_effect_v1(a,'t01',t,w,1::smallint,'T01')->>'status' IS DISTINCT FROM 'ok'
 OR farm_v2_terrace.activate_native_mark_effect_v1(a,'t02',t,w,1::smallint,'T02')->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'MARK_EFFECT_ACTIVATION_FAILED'; END IF;
 IF farm_v2_terrace.activate_native_mark_effect_v1(a,'t01',t,w,1::smallint,'T01')->>'status' IS DISTINCT FROM 'ok'
 OR farm_v2_terrace.activate_native_mark_effect_v1(a,'overlap',t,w,1::smallint,'T03')->>'status' IS DISTINCT FROM 'closed'
 THEN RAISE EXCEPTION 'MARK_EFFECT_REPLAY_OR_OVERLAP'; END IF;
 atime:=clock_timestamp();
 r:=farm_v2_terrace.resolve_native_mark_effect_v1(a,'assist',t,w,'assist',0,136,atime);
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'assist',t,w,1,'tap','{}','{"status":"ok","kind":"assist","damage":136}');
 IF r->>'marks'<>'0' OR r->>'extraDamageOnly'<>'0'
 OR EXISTS(SELECT FROM farm_v2_terrace.native_mark_effects_v1 WHERE remaining<>3) THEN RAISE EXCEPTION 'ASSIST_CONSUMED_CHARGE'; END IF;
 r:=farm_v2_terrace.resolve_native_mark_effect_v1(a,'primary',t,w,'mark',1,136,atime);
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'primary',t,w,1,'tap','{}','{"status":"ok","kind":"mark","damage":136}');
 IF r->>'marks' IS DISTINCT FROM '3' OR r->>'extraDamageOnly' NOT IN ('0','136')
 OR r IS DISTINCT FROM farm_v2_terrace.resolve_native_mark_effect_v1(a,'primary',t,w,'mark',5,136,clock_timestamp())
 OR EXISTS(SELECT FROM farm_v2_terrace.native_mark_effects_v1 WHERE remaining<>2)
 THEN RAISE EXCEPTION 'T01_T02_PRIMARY_OR_REPEAT'; END IF;
 -- Simulate an authoritative pre-existing overlap, not a new public rule.
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'legacy-t03',t,w,1,'talisman','{"id":"T03"}','{"status":"ok"}');
 INSERT INTO farm_v2_terrace.native_mark_effects_v1 VALUES(a,'legacy-t03',w,t,'T03',1,atime,initial_join);
 r:=farm_v2_terrace.resolve_native_mark_effect_v1(a,'override',t,w,'mark',1,136,clock_timestamp());
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'override',t,w,1,'tap','{}','{"status":"ok","kind":"mark","damage":136}');
 IF r->>'marks' IS DISTINCT FROM '5'
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t01')<>2
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t02')<>1
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='legacy-t03')<>0
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE source_type='farm_v2_terrace_mark_talisman')<>2
 THEN RAISE EXCEPTION 'T03_PRIORITY_OR_SECONDARY_CHARGE'; END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
 SET CONSTRAINTS ALL DEFERRED;
 BEGIN
  PERFORM farm_v2_terrace.resolve_native_mark_effect_v1(a,'invalid-receipt',t,w,'mark',1,136,clock_timestamp());
  PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'invalid-receipt',t,w,1,'tap','{}','{"status":"ok","kind":"assist","damage":136}');
  SET CONSTRAINTS farm_v2_terrace.native_mark_effects_verified_after_receipt IMMEDIATE;
  RAISE EXCEPTION 'MARK_EFFECT_WRONG_RECEIPT_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_MARK_EFFECT_RECEIPT_REQUIRED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM farm_v2_terrace.native_mark_effect_uses_v1 WHERE request_key='invalid-receipt')
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t02')<>1
 THEN RAISE EXCEPTION 'MARK_EFFECT_ROLLBACK_LEAK'; END IF;
 UPDATE farm_v2_terrace.team_seats_v1 SET seated_at=clock_timestamp() WHERE (week,team_id,occupant_id)=(w,t,a);
 r:=farm_v2_terrace.resolve_native_mark_effect_v1(a,'rejoined',t,w,'mark',1,136,clock_timestamp());
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'rejoined',t,w,1,'tap','{}','{"status":"ok","kind":"mark","damage":136}');
 IF r->>'marks'<>'1' OR r->>'extraDamageOnly'<>'0' THEN RAISE EXCEPTION 'MARK_EFFECT_FOLLOWED_REENTRY'; END IF;
END $proof$;
\echo TERRACE_NATIVE_T01_T02_T03_MARK_EFFECTS_PG16_PASS
\ir ../../lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-amplification-v1-up.sql
DO $amp$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000001';
 t uuid:='d6100000-0000-4000-8000-000000000001'; w date; r jsonb; frequencies int[];
BEGIN
 SELECT week INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES
  (a::text,'farm_tian_gong_t05',1),(a::text,'farm_tian_gong_t11',1),(a::text,'farm_tian_gong_t12',1);
 IF farm_v2_terrace.activate_native_mark_effect_v1(a,'t05-in-buzhou',t,w,13::smallint,'T05')->>'status' IS DISTINCT FROM 'closed'
 OR farm_v2_terrace.activate_native_mark_effect_v1(a,'t05-native',t,w,1::smallint,'T05')->>'status' IS DISTINCT FROM 'ok'
 OR farm_v2_terrace.activate_native_mark_effect_v1(a,'t11-native',t,w,1::smallint,'T11')->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'AMPLIFIER_OR_EVENT_ACTIVATION'; END IF;
 IF farm_v2_terrace.activate_native_mark_effect_v1(a,'t12-overlap',t,w,1::smallint,'T12')->>'status' IS DISTINCT FROM 'closed'
 THEN RAISE EXCEPTION 'EVENT_ACTIVATION_OVERLAP'; END IF;
 r:=farm_v2_terrace.resolve_native_amplification_v1(a,'amp-1',t,w,'assist',136,clock_timestamp());
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'amp-1',t,w,1,'tap','{}','{"status":"ok","kind":"assist","damage":136}');
 IF r->>'amplifier' IS DISTINCT FROM 'T05' OR r->>'primaryDamage' NOT IN ('136','272')
 OR r IS DISTINCT FROM farm_v2_terrace.resolve_native_amplification_v1(a,'amp-1',t,w,'assist',120,clock_timestamp())
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t05-native')<>2
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t11-native')<>1
 THEN RAISE EXCEPTION 'AMPLIFIER_CHARGE_OR_REPLAY'; END IF;
 INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece,acquired_at) VALUES(a,'05',clock_timestamp());
 INSERT INTO public.farm_v2_terrace_treasure_edits(user_id,request_id,slot,piece,receipt)
 VALUES(a,'d6100000-0000-4000-8000-000000000030',1,'05','{}');
 IF farm_v2_terrace.resolve_native_amplification_v1(a,'amp-unapproved',t,w,'mark',136,clock_timestamp())->>'status'
  IS DISTINCT FROM 'stacking_rule_pending'
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t05-native')<>2
 THEN RAISE EXCEPTION 'UNAPPROVED_DAMAGE_STACKING'; END IF;
 UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=0 WHERE request_key='t05-native';
 r:=farm_v2_terrace.resolve_native_amplification_v1(a,'ding-only',t,w,'mark',136,clock_timestamp());
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'ding-only',t,w,1,'tap','{}','{"status":"ok","kind":"mark","damage":136}');
 IF r->>'amplifier' IS DISTINCT FROM 'DING' OR r->>'primaryDamage' NOT IN ('136','272')
 THEN RAISE EXCEPTION 'DING_SINGLE_RULE'; END IF;
 SELECT array_agg(n ORDER BY array_position(ARRAY['none','initial','resonance','manifest','descent'],tier)) INTO frequencies
 FROM (SELECT farm_v2_terrace.native_talisman_event_ticket_v1(i,'T11',false) tier,count(*)::int n FROM generate_series(0,4199) i GROUP BY 1) q;
 IF frequencies IS DISTINCT FROM ARRAY[2100,1120,560,280,140] THEN RAISE EXCEPTION 'T11_APPROVED_DISTRIBUTION'; END IF;
 SELECT array_agg(n ORDER BY array_position(ARRAY['initial','resonance','manifest','descent'],tier)) INTO frequencies
 FROM (SELECT farm_v2_terrace.native_talisman_event_ticket_v1(i,'T12',true) tier,count(*)::int n FROM generate_series(0,4199) i GROUP BY 1) q;
 IF frequencies IS DISTINCT FROM ARRAY[2160,1080,600,360] THEN RAISE EXCEPTION 'T12_APPROVED_DISTRIBUTION'; END IF;
END $amp$;
\echo TERRACE_NATIVE_AMPLIFICATION_AND_EVENT_TICKET_PG16_PASS
\ir ../../deploy/farm-v2-api/migrations/terrace-break-week-snapshot-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-obstacle-events-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-native-interaction-v1-up.sql
DO $event$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000001';
 t uuid:='d6100000-0000-4000-8000-000000000001'; w date;
 r jsonb; stored_count int; total int[]; sample int; seed double precision;
BEGIN
 SELECT week INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF farm_v2_terrace.commit_native_event_interaction_v1(a,'paused',t,w,1::smallint,'ambient-06')->>'status' IS DISTINCT FROM 'closed'
 THEN RAISE EXCEPTION 'NATIVE_EVENT_CLOSED_GATE'; END IF;
 UPDATE farm_v2_terrace.native_event_control_v1 SET enabled=true WHERE singleton;
 r:=farm_v2_terrace.commit_native_event_interaction_v1(a,'daily-first',t,w,1::smallint,'ambient-06');
 IF r->>'remaining' IS DISTINCT FROM '2' OR r->>'status' NOT IN ('none','pending')
 OR r IS DISTINCT FROM farm_v2_terrace.commit_native_event_interaction_v1(a,'daily-first',t,w,1::smallint,'ambient-06')
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t11-native')<>0
 THEN RAISE EXCEPTION 'NATIVE_EVENT_T11_OR_FIRST_REPLAY'; END IF;
 IF farm_v2_terrace.activate_native_mark_effect_v1(a,'t12-native',t,w,1::smallint,'T12')->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'NATIVE_EVENT_T12_AFTER_T11'; END IF;
 -- Force a high-tier ticket without selecting a concrete result. Ambient 01
 -- historically implied a free obstacle result; it must not change the draw.
 FOR sample IN 0..100 LOOP
  PERFORM setseed(sample::double precision/100);
  IF random()>=0.9 THEN seed:=sample::double precision/100; EXIT; END IF;
 END LOOP;
 IF seed IS NULL THEN RAISE EXCEPTION 'NATIVE_EVENT_HIGH_TIER_FIXTURE'; END IF;
 PERFORM setseed(seed);
 r:=farm_v2_terrace.commit_native_event_interaction_v1(a,'daily-guaranteed',t,w,1::smallint,'ambient-01');
 IF r->>'remaining' IS DISTINCT FROM '1' OR r->>'status' IS DISTINCT FROM 'pending' OR r?'event'
 OR r->>'tier' NOT IN ('manifest','descent')
 OR EXISTS(SELECT FROM farm_v2_terrace.native_obstacle_event_v1 WHERE request_key='daily-guaranteed')
 OR (SELECT remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE request_key='t12-native')<>0
 THEN RAISE EXCEPTION 'NATIVE_EVENT_T12_GUARANTEE_OR_INVENTED_REWARD'; END IF;
 r:=farm_v2_terrace.commit_native_event_interaction_v1(a,'daily-third',t,w,1::smallint,'ambient-06');
 IF r->>'remaining' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'NATIVE_EVENT_THIRD_QUOTA'; END IF;
 r:=farm_v2_terrace.commit_native_event_interaction_v1(a,'daily-fourth',t,w,1::smallint,'ambient-06');
 SELECT count(*) INTO stored_count FROM farm_v2_terrace.native_event_interactions_v1;
 IF r->>'status' IS DISTINCT FROM 'daily_limit' OR stored_count<>3 THEN RAISE EXCEPTION 'NATIVE_EVENT_OVER_QUOTA'; END IF;
 SELECT array_agg(n ORDER BY array_position(ARRAY['none','initial','resonance','manifest','descent'],tier)) INTO total
 FROM (SELECT farm_v2_terrace.native_daily_event_ticket_v1(i,false) tier,count(*)::int n FROM generate_series(0,99) i GROUP BY 1) s;
 IF total IS DISTINCT FROM ARRAY[70,16,8,4,2] THEN RAISE EXCEPTION 'NATIVE_NORMAL_EVENT_DISTRIBUTION'; END IF;
 SELECT array_agg(n ORDER BY array_position(ARRAY['none','initial','resonance','manifest','descent'],tier)) INTO total
 FROM (SELECT farm_v2_terrace.native_daily_event_ticket_v1(i,true) tier,count(*)::int n FROM generate_series(0,99) i GROUP BY 1) s;
 IF total IS DISTINCT FROM ARRAY[65,18,9,5,3] THEN RAISE EXCEPTION 'NATIVE_WHEEL_EVENT_DISTRIBUTION'; END IF;
END $event$;
\echo TERRACE_NATIVE_DAILY_INTERACTION_CHARGE_AND_REPLAY_PG16_PASS
