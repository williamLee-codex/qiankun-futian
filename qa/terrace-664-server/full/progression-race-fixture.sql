\set ON_ERROR_STOP on
DO $fixture$
DECLARE t constant uuid:='4c540000-0000-4000-8000-000000000001';
 a constant uuid:='5c540000-0000-4000-8000-000000000001'; b constant uuid:='5c540000-0000-4000-8000-000000000002';
 w constant date:='2027-01-04'; at1 constant timestamptz:='2027-01-04 08:01+08'; row_data record; res jsonb;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,'soil' FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_join_at(t,b,at1)<>'ok' THEN RAISE EXCEPTION 'RACE_FIXTURE_JOIN'; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/4,'col_no',mod(slot-1,4),'water_edge',slot<=4))
 FROM farm_v2_terrace.obstacles WHERE (team_id,week_key)=(t,w)));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready'
 THEN RAISE EXCEPTION 'RACE_ARM'; END IF;
 FOR row_data IN SELECT layer,slot FROM terrace_spirit_qa.tile WHERE (team_id,week_key)=(t,w)
   AND (layer,slot)<>(12,110) ORDER BY layer,slot LOOP
  res:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),row_data.layer,row_data.slot,'event',120,0,at1);
  IF res->>'status'<>'ok' THEN RAISE EXCEPTION 'RACE_PREP:%',res; END IF;
 END LOOP;
END $fixture$;
