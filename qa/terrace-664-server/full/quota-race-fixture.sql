\set ON_ERROR_STOP on
DO $fixture$
DECLARE t constant uuid:='4c500000-0000-4000-8000-000000000001';
 a constant uuid:='5c500000-0000-4000-8000-000000000001';
 w constant date:='2026-12-21'; at1 constant timestamptz:='2026-12-21 08:00+08';
 r jsonb; i int;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
  SELECT t,w,l.layer,s,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,at1)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'QUOTA_RACE_SEAT'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
  FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'QUOTA_RACE_ARM'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,at1);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 FOR i IN 1..2 LOOP
  r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,i,'manual',120,0,at1);
  IF r->>'status'<>'ok' OR r->>'kind'<>'mark' THEN RAISE EXCEPTION 'QUOTA_RACE_FIRST_TWO:%',r; END IF;
 END LOOP;
END $fixture$;
