\ir ../../lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql
\ir ../../lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-team-seats-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-live-counters-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-tap-lock-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-sealed-team-grid-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-mutation-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-personal-score-receipts-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-gonggong-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-layer-fruit-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-damage-spells-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-obstacle-events-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-clock-safe-tap-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-primary-tap-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-private-mark-effects-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-native-write-authority-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-seat-authority-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-native-read-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-boards-v1-up.sql
\ir ../../deploy/farm-v2-api/migrations/terrace-grid-native-boards-v1-up.sql
DO $proof$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000001'; b uuid:='b1000000-0000-4000-8000-000000000002';
 unknown uuid:='d6300000-0000-4000-8000-000000000008';
 t uuid:='d6300000-0000-4000-8000-000000000001'; second_team uuid:='d6300000-0000-4000-8000-000000000002';
 w date; k smallint; key_ text; atime timestamptz:=clock_timestamp(); paused boolean; layer_receipt jsonb;
 states text[]; got int[];
BEGIN
 SELECT week,weekly_closed INTO w,paused FROM farm_v2_terrace.live_clock_v1(atime);
 IF paused THEN RAISE EXCEPTION 'RUN_PROOF_OUTSIDE_WEEKLY_CLOSURE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(w);
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(w,t),(w,second_team);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,t,1,a,1,atime-interval '2 minutes'),(w,t,2,b,1,atime-interval '1 minute'),
 (w,t,3,unknown,1,atime-interval '1 minute'),(w,second_team,1,b,2,atime-interval '1 minute');
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,t);
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(w,second_team);
 INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES
 (a::text,'farm_tian_gong_t08',2),(a::text,'farm_tian_gong_t07',2),
 (a::text,'farm_tian_gong_t10',2),(a::text,'farm_tian_gong_t06',1);
 states[1]:=farm_v2_terrace.activate_native_fruit_talisman_v1(a,'layer-one-bad',t,w,1::smallint,'T10')->>'status';
 states[2]:=farm_v2_terrace.activate_native_fruit_talisman_v1(a,'layer-one-t08',t,w,1::smallint,'T08')->>'status';
 states[3]:=farm_v2_terrace.activate_native_fruit_talisman_v1(a,'layer-one-t08',t,w,1::smallint,'T08')->>'status';
 states[4]:=farm_v2_terrace.activate_native_fruit_talisman_v1(a,'layer-one-overlap',t,w,1::smallint,'T07')->>'status';
 IF states IS DISTINCT FROM ARRAY['no_eligible_fruit','ok','ok','layer_talisman_already_queued']
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t08')<>1
 THEN RAISE EXCEPTION 'FRUIT_TALISMAN_WRONG_OR_DUPLICATE_DEBIT: %',states; END IF;
 -- Use the original display tables and time-aware resolver, not a mocked percentage.
 INSERT INTO public.farm_v2_terrace_treasure_edits(user_id,slot,piece,effective_at,request_id,receipt)
 VALUES(a,1,'01',atime,gen_random_uuid(),'{}');
 BEGIN
  UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE (week,team_id,layer_no)=(w,t,1);
  PERFORM farm_v2_terrace.settle_native_layer_fruit_v1(a,'broken',t,w,1::smallint,clock_timestamp());
  RAISE EXCEPTION 'MISSING_PLAYER_UNEXPECTEDLY_RECEIVED_FRUIT';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_LAYER_PLAYER_UNVERIFIED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM farm_v2_terrace.native_layer_clear_v1)
 OR EXISTS(SELECT FROM public.farm_v2_terrace_fruit_grants WHERE source LIKE 'terrace_layer_v1:%')
 OR EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no)=(w,t,1) AND barrier=0)
 OR EXISTS(SELECT FROM farm_v2_terrace.native_fruit_carry_v1)
 THEN RAISE EXCEPTION 'LAYER_CLEAR_FAILURE_LEAKED'; END IF;
 DELETE FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(w,t,unknown);
 -- Exact 12-layer payout, complete payout receipts, no repeat, and unbreakable
 -- Gonggong only after the final layer. Fixture clears tiles; production uses taps.
 FOR k IN 1..12 LOOP
  key_:='layer-'||k::text;
  IF k=2 AND farm_v2_terrace.activate_native_fruit_talisman_v1(a,'layer-two-t08',t,w,k::smallint,'T08')->>'status'<>'ok'
  THEN RAISE EXCEPTION 'SECOND_T08_DID_NOT_QUEUE'; END IF;
  IF k<12 THEN
   UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE (week,team_id,layer_no)=(w,t,k);
   PERFORM farm_v2_terrace.settle_native_layer_fruit_v1(a,key_,t,w,k::smallint,clock_timestamp());
   PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,key_,t,w,k,'tap','{}','{"status":"ok","cleared":true}');
  ELSE
   UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=CASE WHEN slot=0 THEN 1 ELSE 0 END WHERE (week,team_id,layer_no)=(w,t,k);
   layer_receipt:=farm_v2_terrace.commit_private_damage_spell_v1(a,key_,t,w,12::smallint,'T06',NULL);
   IF layer_receipt->>'status'<>'ok' OR layer_receipt #>> '{targets,0,damage}'<>'1'
   OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t06')<>0
   OR layer_receipt IS DISTINCT FROM farm_v2_terrace.commit_private_damage_spell_v1(a,key_,t,w,12::smallint,'T06',NULL)
   THEN RAISE EXCEPTION 'LAST_T06_DID_NOT_SETTLE'; END IF;
  END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  PERFORM farm_v2_terrace.settle_native_layer_fruit_v1(a,key_,t,w,k::smallint,clock_timestamp());
  IF (k=12) IS DISTINCT FROM EXISTS(SELECT FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(w,t) AND is_open)
  THEN RAISE EXCEPTION 'GONGGONG_ENTERED_AT_WRONG_LAYER'; END IF;
 END LOOP;
 SELECT ARRAY[sum(zhu)::int,sum(bodhi)::int,sum(creation)::int] INTO got FROM public.farm_v2_terrace_fruit_grants
 WHERE user_id=b AND source LIKE 'terrace_layer_v1:%';
 IF got IS DISTINCT FROM ARRAY[60,30,10] THEN RAISE EXCEPTION 'APPROVED_BASE_FRUIT_MISMATCH: %',got; END IF;
 SELECT detail INTO layer_receipt FROM farm_v2_terrace.native_layer_fruit_v1 WHERE (team_id,layer_no,actor_id)=(t,2,a);
 IF layer_receipt->'credited' IS DISTINCT FROM '[10,0,0]'::jsonb
 OR layer_receipt #>> '{carry_twentieths,zhuguo}' IS DISTINCT FROM '18'
 THEN RAISE EXCEPTION 'MIXED_FRUIT_CARRY_MISMATCH: %',layer_receipt; END IF;
 BEGIN
  UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=0 WHERE (week,team_id,layer_no)=(w,second_team,1);
  PERFORM farm_v2_terrace.settle_native_layer_fruit_v1(b,'orphan',second_team,w,1::smallint,clock_timestamp());
  SET CONSTRAINTS farm_v2_terrace.native_layer_clear_receipt_v1 IMMEDIATE;
  RAISE EXCEPTION 'MISSING_CAUSE_UNEXPECTEDLY_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_LAYER_CLEAR_NO_COMMITTED_ACTION' THEN RAISE; END IF;
 END;
 UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=NULL,occupant_team_lane=NULL,seated_at=NULL WHERE (week,team_id,occupant_id)=(w,t,a);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 VALUES(w,second_team,2,a,1,clock_timestamp());
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=CASE WHEN slot=0 THEN 1 ELSE 0 END WHERE (week,team_id,layer_no)=(w,second_team,1);
 layer_receipt:=farm_v2_terrace.apply_obstacle_event_v1(b,'second-layer-1',second_team,w,1::smallint,'manifest-01',3,clock_timestamp());
 IF layer_receipt #>> '{event,sprite_code}' IS DISTINCT FROM 'manifest-01'
 OR layer_receipt #>> '{targets,0,damage}' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'LAST_EVENT_DID_NOT_SETTLE'; END IF;
 PERFORM farm_v2_terrace.complete_mutation_receipt_v1(b,'second-layer-1',second_team,w,1,'event','{}',
  jsonb_build_object('status','ok','event',layer_receipt->'event'));
 SET CONSTRAINTS ALL IMMEDIATE;
 IF EXISTS(SELECT FROM farm_v2_terrace.native_layer_fruit_v1 WHERE (team_id,actor_id)=(second_team,a))
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_layer_fruit_v1 WHERE (team_id,actor_id)=(second_team,b))
 OR (SELECT count(*) FROM public.farm_v2_terrace_fruit_grants WHERE source LIKE 'terrace_layer_v1:%')<>25
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('farm_v2_runtime'),('service_role')) x(r)
   WHERE has_function_privilege(x.r,'farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)','EXECUTE'))
 THEN RAISE EXCEPTION 'LAYER_REJOIN_OR_SCOPE_REGRESSION'; END IF;
END $proof$;
SELECT 'TERRACE_NATIVE_LAYER_FRUIT_FULFILLMENT_PG16_PASS';

-- The only runtime grant is the same existing adapter signature. In QA,
-- the GUCs below retain non-secret actor/team fixture IDs across role switch.
SELECT set_config('farm_qa.grid_week',(SELECT week::text FROM farm_v2_terrace.weeks_v1),false);
INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
 VALUES(:'other','farm_tian_gong_t01',1),(:'other','farm_tian_gong_t08',1),(:'other','farm_tian_gong_t11',1);
DO $permission$
DECLARE sig text:='farm_v2_terrace.apply_grid_action_v1(uuid,uuid,date,integer,text,text,jsonb,text)';
BEGIN
 IF EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(x)
   WHERE has_function_privilege(r.x,sig,'EXECUTE'))
 OR NOT has_function_privilege('farm_v2_runtime',sig,'EXECUTE')
 OR has_table_privilege('farm_v2_runtime','farm_v2_terrace.grid_write_control_v1','UPDATE')
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.activate_native_fruit_talisman_v1(uuid,text,uuid,date,smallint,text)','EXECUTE')
 THEN RAISE EXCEPTION 'GRID_NATIVE_ACL_REGRESSION'; END IF;
END $permission$;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $off$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000002'; t uuid:='d6300000-0000-4000-8000-000000000002';
 w date:=current_setting('farm_qa.grid_week')::date;
 sha text:='7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a';
BEGIN
 IF farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-disabled','talisman','{"id":"T08"}',sha)
 IS DISTINCT FROM '{"status":"unconfirmed"}'::jsonb THEN RAISE EXCEPTION 'GRID_WRITES_ENABLED_BY_DEFAULT'; END IF;
END $off$;
RESET SESSION AUTHORIZATION;
UPDATE farm_v2_terrace.grid_write_control_v1 SET enabled=true WHERE singleton;
SELECT farm_v2_terrace.complete_mutation_receipt_v1(
 'b1000000-0000-4000-8000-000000000002','old-event-receipt','d6300000-0000-4000-8000-000000000002',
 current_setting('farm_qa.grid_week')::date,2,'talisman','{"id":"T11"}','{"status":"ok"}');

SET SESSION AUTHORIZATION farm_v2_runtime;
DO $wire$
DECLARE a uuid:='b1000000-0000-4000-8000-000000000002'; t uuid:='d6300000-0000-4000-8000-000000000002';
 w date:=current_setting('farm_qa.grid_week')::date; r jsonb;
 sha text:='7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a';
BEGIN
 IF farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-geometry','talisman','{"id":"T08"}',repeat('0',64))->>'status'<>'unconfirmed'
 OR farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-override','talisman','{"id":"T08","actor":"override"}',sha)->>'status'<>'unconfirmed'
 OR farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-auto','tap','{"auto":"true","slot":null}',sha)->>'status'<>'unconfirmed'
 OR farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-mixed','damage','{"id":"T06","slot":1}',sha)->>'status'<>'unconfirmed'
 OR farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-no-resolver','tap','{"auto":false,"slot":0}',sha)->>'status'<>'unconfirmed'
 OR farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-no-event','talisman','{"id":"T11"}',sha)->>'status'<>'closed'
 OR farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'old-event-receipt','talisman','{"id":"T11"}',sha)
      IS DISTINCT FROM '{"status":"ok"}'::jsonb
 THEN RAISE EXCEPTION 'GRID_WIRE_ACCEPTED_UNATTESTED'; END IF;
 r:=farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-t08','talisman','{"id":"T08"}',sha);
 IF r IS DISTINCT FROM '{"status":"ok","activation":"queued","layer":2}'::jsonb
 OR r IS DISTINCT FROM farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-t08','talisman','{"id":"T08"}',sha)
 THEN RAISE EXCEPTION 'GRID_WIRE_T08_RECEIPT'; END IF;
 r:=farm_v2_terrace.apply_grid_action_v1(a,t,w,2,'wire-t01','talisman','{"id":"T01"}',sha);
 IF r IS DISTINCT FROM '{"status":"ok"}'::jsonb THEN RAISE EXCEPTION 'GRID_WIRE_T01_RECEIPT'; END IF;
END $wire$;
RESET SESSION AUTHORIZATION;
DO $assets$
BEGIN
 IF (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id='b1000000-0000-4000-8000-000000000002'
      AND item_id='farm_tian_gong_t11') IS DISTINCT FROM 1
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE source_key LIKE 'wire-%')<>2
 OR (SELECT count(*) FROM farm_v2_terrace.mutation_receipts_v1 WHERE request_key LIKE 'wire-%')<>2
 THEN RAISE EXCEPTION 'GRID_WIRE_SIDE_EFFECTS'; END IF;
END $assets$;
SELECT 'TERRACE_NATIVE_GRID_WRITE_AUTHORITY_PG16_PASS';

SET SESSION AUTHORIZATION farm_v2_runtime;
DO $select_team$
BEGIN
 IF farm_v2_terrace.read_grid_v1('b1000000-0000-4000-8000-000000000002')->>'status' IS DISTINCT FROM 'team_selection_required'
 OR farm_v2_terrace.read_grid_v1('d6300000-0000-4000-8000-000000000008')->>'status' IS DISTINCT FROM 'not_member'
 THEN RAISE EXCEPTION 'GRID_NATIVE_READ_MEMBERSHIP_REJECTED_WRONG_SCOPE'; END IF;
END $select_team$;
RESET SESSION AUTHORIZATION;
UPDATE farm_v2_terrace.team_seats_v1 SET is_selected=true
 WHERE (team_id,occupant_id)=('d6300000-0000-4000-8000-000000000002'::uuid,:'other'::uuid);
UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=80
 WHERE (team_id,layer_no,slot)=('d6300000-0000-4000-8000-000000000002'::uuid,2,0);
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $read$
DECLARE d jsonb:=farm_v2_terrace.read_grid_v1('b1000000-0000-4000-8000-000000000002');
BEGIN
 IF d->>'status' IS DISTINCT FROM 'ok' OR d->>'layer' IS DISTINCT FROM '2'
 OR d #>> '{slots,0,barrier}' IS DISTINCT FROM '80'
 OR jsonb_array_length(d->'slots')<>19 OR jsonb_array_length(d->'layers')<>12
 OR d #>> '{layers,0,remaining}' IS DISTINCT FROM '0'
 OR d #>> '{events,0,sprite_code}' IS DISTINCT FROM 'manifest-01'
 OR d #>> '{effects,0,name}' IS DISTINCT FROM '天工保底符'
 OR d #>> '{effects,1,remaining}' IS DISTINCT FROM '1'
 OR d->'bag' IS DISTINCT FROM '{"T11":1}'::jsonb
 OR d::text LIKE '%b1000000-0000-4000-8000-000000000001%'
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_grid_at_v1(uuid,timestamptz)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.read_grid_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'GRID_NATIVE_READ_WRONG_SCOPE_OR_DATA: %',d; END IF;
END $read$;
RESET SESSION AUTHORIZATION;
SELECT 'TERRACE_NATIVE_GRID_ACTUAL_STATE_READ_PG16_PASS';

INSERT INTO farm_v2_terrace.board_source_epochs_v1 VALUES(current_setting('farm_qa.grid_week')::date,'existing-read');
INSERT INTO farm_v2_terrace.board_team_scores_v1
 SELECT current_setting('farm_qa.grid_week')::date,id::uuid,name,100 FROM (
 VALUES('d6300000-0000-4000-8000-000000000001','alpha'),('d6300000-0000-4000-8000-000000000002','beta')) x(id,name);
INSERT INTO farm_v2_terrace.board_player_team_scores_v1
 SELECT week,team_id,:'other'::uuid,'player-b',50,50 FROM farm_v2_terrace.board_team_scores_v1;
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $old$
BEGIN
 IF farm_v2_terrace.read_grid_boards_v1('b1000000-0000-4000-8000-000000000002') #>> '{craft,0,value}' IS DISTINCT FROM '50'
 THEN RAISE EXCEPTION 'GRID_NATIVE_BOARD_LEGACY_CHANGED'; END IF;
END $old$;
RESET SESSION AUTHORIZATION;
UPDATE farm_v2_terrace.board_source_epochs_v1 SET canonical_source_version='native-terrace-counters-v1';
INSERT INTO farm_v2_terrace.live_actor_team_scores_v1
 SELECT week,team_id,:'other'::uuid,CASE WHEN team_name='alpha' THEN 100 ELSE 80 END,
  CASE WHEN team_name='alpha' THEN 1700 ELSE 2900 END FROM farm_v2_terrace.board_team_scores_v1;
INSERT INTO farm_v2_terrace.live_actor_team_scores_v1
 SELECT week,team_id,:'buyer'::uuid,90,2800 FROM farm_v2_terrace.board_team_scores_v1 WHERE team_name='alpha';
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $deny$
BEGIN
 IF farm_v2_terrace.read_grid_boards_v1('b1000000-0000-4000-8000-000000000002') IS NOT NULL
 THEN RAISE EXCEPTION 'GRID_NATIVE_BOARD_PUBLISHED_MISSING_ALIAS'; END IF;
END $deny$;
RESET SESSION AUTHORIZATION;
INSERT INTO farm_v2_terrace.board_player_team_scores_v1
 SELECT week,team_id,:'buyer'::uuid,'player-a',7777,7777 FROM farm_v2_terrace.board_team_scores_v1 WHERE team_name='alpha';
SET SESSION AUTHORIZATION farm_v2_runtime;
DO $boards$
DECLARE d jsonb:=farm_v2_terrace.read_grid_boards_v1('b1000000-0000-4000-8000-000000000002');
BEGIN
 IF d #>> '{harmony,0,value}' IS DISTINCT FROM '1'
 OR d #>> '{craft,0,team}' IS DISTINCT FROM 'alpha'
 OR d #>> '{craft,0,value}' IS DISTINCT FROM '100'
 OR d #>> '{breach,0,team}' IS DISTINCT FROM 'beta'
 OR d #>> '{breach,0,value}' IS DISTINCT FROM '2900'
 OR jsonb_array_length(d->'harmony')<>2 OR jsonb_array_length(d->'craft')<>2 OR jsonb_array_length(d->'breach')<>2
 OR has_function_privilege('service_role','farm_v2_terrace.read_grid_boards_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'GRID_NATIVE_BOARD_SCORE_OR_ISOLATION: %',d; END IF;
END $boards$;
RESET SESSION AUTHORIZATION;
SELECT 'TERRACE_NATIVE_THREE_GRID_BOARDS_ACTUAL_LEDGER_PG16_PASS';
