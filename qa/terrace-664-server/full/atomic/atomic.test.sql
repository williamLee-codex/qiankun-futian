
SET farm_v2.terrace_isolated='synthetic-proof-only';
SET terrace_chest.qa='disposable';
BEGIN;
DO $missing$
BEGIN
 IF to_regprocedure('terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,integer,integer,text,integer,integer,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TAP_MISSING'; END IF;
END $missing$;
-- Test double controls ONLY random draws. The actual SQL persists/seals awards.
CREATE TABLE terrace_tap_qa.test_roll(actor uuid PRIMARY KEY, n int NOT NULL, value int NOT NULL);
CREATE OR REPLACE FUNCTION terrace_chest.record_effective_tap(p_owner uuid,p_tap uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE face int;
BEGIN
 INSERT INTO terrace_tap_qa.test_roll VALUES(p_owner,1,0)
 ON CONFLICT(actor) DO UPDATE SET n=terrace_tap_qa.test_roll.n+1 RETURNING value INTO face;
 RETURN terrace_chest.award_seeded(p_owner,p_tap,'tap',1::smallint,NULL,face,0,0,0);
END $$;
CREATE FUNCTION terrace_tap_qa.force_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_tap.force_fail',true)='after_chest' THEN
  IF NOT EXISTS(SELECT FROM terrace_chest.awards WHERE owner_id=NEW.actor_id AND source_id=NEW.chest_source)
  OR NOT EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE team_id=NEW.team_id AND actor_id=NEW.actor_id AND request_id=NEW.request_id)
  THEN RAISE EXCEPTION 'FAILPOINT_TOO_EARLY'; END IF;
  RAISE EXCEPTION 'EXPECTED_AFTER_CHEST';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER force_rollback BEFORE INSERT ON terrace_tap_qa.receipt FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.force_rollback();
DO $test$
DECLARE t uuid:='4b800000-0000-4000-8000-000000000001'; a uuid:='5b800000-0000-4000-8000-000000000001';
 b uuid:='5b800000-0000-4000-8000-000000000002'; c uuid:='5b800000-0000-4000-8000-000000000003';
 w date:='2026-12-14'; at1 timestamptz:='2026-12-14 08:01+08'; closed timestamptz:='2026-12-21 05:01+08';
 token uuid:=gen_random_uuid(); miss uuid:=gen_random_uuid(); test_fail uuid:=gen_random_uuid(); old_tap uuid:=gen_random_uuid();
 first jsonb; second jsonb; boxes int;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,x,CASE WHEN x=2 THEN 'rock' WHEN x=3 THEN 'root' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-3) x;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES(t,w,a,at1),(t,w,b,at1),(t,w,c,at1);
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/2,'col_no',mod(slot-1,2),'water_edge',slot<=2))
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 first:=terrace_tap_qa.perform_tap(t,w,a,token,1,3,'mark',100,0,at1);
 IF first->>'status'<>'not_adjacent' OR EXISTS(SELECT FROM terrace_chest.awards) THEN RAISE EXCEPTION 'INVALID_HIT_ROLLED'; END IF;
 first:=terrace_tap_qa.perform_tap(t,w,a,token,1,1,'mark',100,0,at1);
 IF first->>'status'<>'ok' OR first->>'hp'<>'20' OR first->>'personal_points'<>'100'
 OR first->'treasure'->>'status'<>'awarded' OR first->'treasure'->>'tier'<>'F'
 OR first->'treasure' ? 'reward' OR first->'treasure' ? 'amount'
 OR terrace_chest.bag_summary(a) IS DISTINCT FROM '{"F":1}'::jsonb
 OR terrace_chest.bag_summary(b) IS DISTINCT FROM '{}'::jsonb
 THEN RAISE EXCEPTION 'ATOMIC_HIT:%',first; END IF;
 second:=terrace_tap_qa.perform_tap(t,w,a,token,1,1,'mark',140,0,closed);
 IF second IS DISTINCT FROM first OR (SELECT n FROM terrace_tap_qa.test_roll WHERE actor=a)<>1
 OR (SELECT count(*) FROM terrace_spirit_qa.hit WHERE actor_id=a)<>1
 THEN RAISE EXCEPTION 'REPLAY_REROLLED:%',second; END IF;
 second:=terrace_tap_qa.perform_tap(t,w,a,token,1,2,'mark',140,0,at1);
 IF second->>'status'<>'request_conflict' THEN RAISE EXCEPTION 'REPLAY_CHANGED_TARGET'; END IF;
 second:=terrace_tap_qa.perform_tap(t,w,b,token,1,NULL,'assist',120,0,at1);
 IF second->>'slot'<>'2' OR second->>'personal_points'<>'0' OR second->>'team_points'<>'120'
 OR second->'treasure'->>'status'<>'awarded'
 OR second->'treasure'->>'chest_id'=first->'treasure'->>'chest_id'
 OR terrace_chest.bag_summary(b) IS DISTINCT FROM '{"F":1}'::jsonb THEN RAISE EXCEPTION 'ASSIST:%',second; END IF;
 INSERT INTO terrace_tap_qa.test_roll VALUES(c,0,9999);
 second:=terrace_tap_qa.perform_tap(t,w,c,miss,1,NULL,'mark',130,0,at1);
 IF second->>'slot'<>'2' OR second->'treasure'->>'status'<>'no_drop' THEN RAISE EXCEPTION 'MISS:%',second; END IF;
 UPDATE terrace_tap_qa.test_roll SET value=0 WHERE actor=c;
 IF terrace_tap_qa.perform_tap(t,w,c,miss,1,NULL,'mark',113,0,at1) IS DISTINCT FROM second OR
 (SELECT n FROM terrace_tap_qa.test_roll WHERE actor=c)<>1 THEN RAISE EXCEPTION 'MISS_REROLLED'; END IF;
 second:=terrace_tap_qa.perform_tap(t,w,b,gen_random_uuid(),1,6,'event',120,0,at1);
 IF second->>'status'<>'invalid_tap' THEN RAISE EXCEPTION 'EVENT_COULD_ROLL'; END IF;
 second:=terrace_spirit_qa.apply(t,w,a,old_tap,1,2,'mark',30,0,at1);
 IF second->>'status'<>'ok' THEN RAISE EXCEPTION 'LEGACY_FIXTURE:%',second; END IF;
 second:=terrace_tap_qa.perform_tap(t,w,a,old_tap,1,2,'mark',30,0,at1);
 IF second->>'status'<>'unlinked_hit' OR (SELECT n FROM terrace_tap_qa.test_roll WHERE actor=a)<>1 THEN RAISE EXCEPTION 'RETROACTIVE_DROP'; END IF;
 SELECT count(*) INTO boxes FROM terrace_chest.awards;
 BEGIN
  PERFORM set_config('terrace_tap.force_fail','after_chest',true);
  PERFORM terrace_tap_qa.perform_tap(t,w,c,test_fail,1,1,'mark',140,0,at1);
  RAISE EXCEPTION 'FAILPOINT_NOT_REACHED';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'EXPECTED_AFTER_CHEST' THEN RAISE; END IF;
 END;
 IF (SELECT hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=1 AND slot=1)<>20
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE actor_id=c AND request_id=test_fail)
 OR EXISTS(SELECT FROM terrace_tap_qa.receipt WHERE actor_id=c AND request_id=test_fail)
 OR (SELECT count(*) FROM terrace_chest.awards)<>boxes OR (SELECT n FROM terrace_tap_qa.test_roll WHERE actor=c)<>1
 THEN RAISE EXCEPTION 'PARTIAL_COMMIT'; END IF;
 second:=terrace_tap_qa.perform_tap(t,w,c,test_fail,1,1,'mark',140,0,at1);
 IF second->>'status'<>'ok' OR second->'treasure'->>'status'<>'awarded' OR second->>'personal_points'<>'20'
 OR (SELECT count(*) FROM terrace_chest.awards)<>boxes+1 THEN RAISE EXCEPTION 'RETRY_AFTER_ROLLBACK:%',second; END IF;
 IF has_function_privilege('authenticated','terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)','EXECUTE')
 OR has_table_privilege('terrace_tap_worker_qa','terrace_chest.awards','SELECT')
 OR NOT has_function_privilege('terrace_tap_worker_qa','terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'PERMISSION_LEAK'; END IF;
 RAISE NOTICE 'PASS roll exactly once; manual, assist and auto; no event or backfill; score and chest roll back together and safely retry';
END $test$;
ROLLBACK;
