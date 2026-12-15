
\set ON_ERROR_STOP on
SET farm_v2.terrace_isolated='synthetic-proof-only';
BEGIN;
DO $test$
DECLARE t uuid:='4be00000-0000-4000-8000-000000000001'; a uuid:='5be00000-0000-4000-8000-000000000001';
 b uuid:='5be00000-0000-4000-8000-000000000002'; w date:='2026-12-14'; at1 timestamptz:='2026-12-14 08:00+08'; token uuid:=gen_random_uuid(); answer jsonb; i int;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='terrace_spirit_qa') THEN RAISE EXCEPTION 'SPIRIT_SCHEMA_MISSING'; END IF;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,x,CASE WHEN x=2 THEN 'rock' WHEN x=3 THEN 'root' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-3) x;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES(t,w,a,at1),(t,w,b,at1);
 IF terrace_spirit_qa.import_layout(t,w,(
  SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/2,'col_no',mod(slot-1,2),'water_edge',slot<=2))
  FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w))<>699 THEN RAISE EXCEPTION 'LAYOUT_WRONG'; END IF;
 IF (SELECT sum(max_hp) FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w)<>88800 THEN RAISE EXCEPTION 'HP_SUM'; END IF;
 answer:=terrace_spirit_qa.apply(t,w,a,token,1,3,'mark',100,0,at1);
 IF answer->>'status'<>'not_adjacent' THEN RAISE EXCEPTION 'ADJACENCY_BYPASS:%',answer; END IF;
 answer:=terrace_spirit_qa.apply(t,w,a,token,1,1,'mark',119,0,at1);
 IF answer->>'hp'<>'1' OR answer->>'personal_points'<>'119' THEN RAISE EXCEPTION 'BASE:%',answer; END IF;
 IF terrace_spirit_qa.apply(t,w,a,token,1,1,'mark',119,0,at1) IS DISTINCT FROM answer
 OR terrace_spirit_qa.apply(t,w,a,token,1,2,'mark',119,0,at1)->>'status'<>'request_conflict' THEN RAISE EXCEPTION 'REPLAY'; END IF;
 answer:=terrace_spirit_qa.apply(t,w,b,gen_random_uuid(),1,NULL,'assist',150,0,at1);
 IF answer->>'slot'<>'2' OR answer->>'hp'<>'250' OR answer->>'personal_points'<>'0' THEN RAISE EXCEPTION 'AUTO:%',answer; END IF;
 answer:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,1,'mark',150,140,at1);
 IF answer->>'dealt'<>'1' OR answer->>'personal_points'<>'1' THEN RAISE EXCEPTION 'OVERFLOW'; END IF;
 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.frontier(t,w,1) WHERE slot=3) THEN RAISE EXCEPTION 'FRONTIER'; END IF;
 answer:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,3,'mark',120,120,at1);
 IF answer->>'hp'<>'10' OR answer->>'personal_points'<>'120' OR answer->>'team_points'<>'240' THEN RAISE EXCEPTION 'AMPLIFY:%',answer; END IF;
 answer:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),1,2,'mark',100,0,at1);
 IF answer->>'personal_points'<>'0' THEN RAISE EXCEPTION 'DAILY4'; END IF;
 answer:=terrace_spirit_qa.apply(t,w,b,gen_random_uuid(),1,6,'event',120,0,at1);
 IF answer->>'personal_points'<>'0' OR answer->>'hp'<>'0' OR NOT EXISTS(SELECT FROM terrace_spirit_qa.frontier(t,w,1) WHERE slot=8)
 THEN RAISE EXCEPTION 'EVENT:%',answer; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.obstacles WHERE team_id=t AND damage<>0)
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t)
 OR has_function_privilege('authenticated','terrace_spirit_qa.apply(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'QA_ISOLATION'; END IF;
 RAISE NOTICE 'PASS native slots, sealed layout, four-way, auto, replay, overflow, 3-count, assist/event isolation; no original board writes';
END $test$;
ROLLBACK;
