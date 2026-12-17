DO $proof$
DECLARE t uuid:='13720000-0000-4000-8000-000000000001'; a uuid:='13720000-0000-4000-8000-000000000002'; w date:='2027-08-02'; start_at timestamptz:='2027-08-02 08:00+08';
 tue timestamptz:='2027-08-03 05:00+08'; interactions text[]:=ARRAY['ambient-01','ambient-02','ambient-03'];
 z jsonb; retry jsonb; h jsonb; k uuid:=gen_random_uuid(); points int;
BEGIN
 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(gen_random_uuid(),a);
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,start_at,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,i,'EMPTY',i=1 FROM generate_series(1,6) i;

 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 PERFORM terrace_spirit_qa.seal_import_664(t,w,terrace_tap_qa.grid_from_desktop_candidate(t,w));
 IF farm_v2_terrace.law_join_at(t,a,start_at)<>'ok' OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,start_at)->>'status'<>'ok' THEN
  RAISE EXCEPTION 'AUTO_664_FIXTURE_JOIN'; END IF;
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'AUTO_664_FIXTURE_ARM'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,start_at);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 UPDATE terrace_spirit_qa.tile SET hp=3 WHERE team_id=t AND week_key=w AND layer=1 AND slot BETWEEN 1 AND 6;
END $proof$;
