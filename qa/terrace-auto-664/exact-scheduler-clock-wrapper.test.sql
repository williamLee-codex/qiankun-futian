BEGIN;
CREATE TABLE public.clock_test_parameters(t uuid,a uuid,d date);
GRANT SELECT ON public.clock_test_parameters TO terrace_auto_picker_qa;
DO $$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); c record; w date; start_at timestamptz; h jsonb;
BEGIN
 SELECT * INTO STRICT c FROM farm_v2_terrace.clock_at(statement_timestamp());
 IF NOT c.opens THEN RAISE EXCEPTION 'CLOCK_WRAPPER_TEST_NEEDS_OPEN_WINDOW'; END IF;
 w:=c.week_key; start_at:=statement_timestamp()-interval '1 second';
 INSERT INTO public.clock_test_parameters VALUES(t,a,c.day_key);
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
 UPDATE terrace_spirit_qa.tile SET hp=CASE WHEN (layer,slot)=(12,120) THEN 20 ELSE 0 END WHERE team_id=t AND week_key=w;
 UPDATE farm_v2_terrace.week_runs SET layer=12,effective_progress=734 WHERE (team_id,week_key)=(t,w);
END $$;
SET LOCAL ROLE terrace_auto_picker_qa;
DO $$
DECLARE f record; z jsonb; replay jsonb; plan text[]:=ARRAY['ambient-01','ambient-02','ambient-03'];
BEGIN
 SELECT * INTO STRICT f FROM public.clock_test_parameters;
 IF has_function_privilege(current_user,'terrace_auto_664_qa.run_at(uuid,uuid,date,text[],timestamptz)','EXECUTE')
 OR has_function_privilege(current_user,'terrace_auto_664_qa.candidates_at(date,timestamptz,int,uuid,uuid)','EXECUTE')
 OR has_table_privilege(current_user,'terrace_auto_664_qa.runs','INSERT')
 OR has_function_privilege('authenticated','terrace_664_clock_qa.run(uuid,uuid,date,text[])','EXECUTE')
 OR has_function_privilege('anon','terrace_664_clock_qa.run(uuid,uuid,date,text[])','EXECUTE')
 THEN RAISE EXCEPTION 'CLOCK_WRAPPER_PRIVILEGE'; END IF;
 IF NOT EXISTS(SELECT FROM terrace_664_clock_qa.candidates(f.d,10,NULL,NULL) WHERE (team_id,actor_id)=(f.t,f.a))
 OR EXISTS(SELECT FROM terrace_664_clock_qa.candidates(f.d-1,10,NULL,NULL))
 THEN RAISE EXCEPTION 'CLOCK_WRAPPER_CANDIDATE'; END IF;
 z:=terrace_664_clock_qa.run(f.t,f.a,f.d-1,plan);
 IF z->>'status' IS DISTINCT FROM 'stale_day' THEN RAISE EXCEPTION 'CLOCK_WRAPPER_STALE:%',z; END IF;
 z:=terrace_664_clock_qa.run(f.t,f.a,f.d,plan);
 replay:=terrace_664_clock_qa.run(f.t,f.a,f.d,plan);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'hit_count' IS DISTINCT FROM '3'
 OR z->'hits'->0->>'slot' IS DISTINCT FROM '120' OR z->'hits'->1->>'layer' IS DISTINCT FROM '13'
 OR (z->'hits'->1->>'personal_points')::int IS DISTINCT FROM 31 OR z->'hits'->1->>'team_points' IS DISTINCT FROM '0'
 OR z->>'interaction_count' IS DISTINCT FROM '3' OR replay IS DISTINCT FROM z
 OR EXISTS(SELECT FROM terrace_664_clock_qa.candidates(f.d,10,NULL,NULL) WHERE (team_id,actor_id)=(f.t,f.a))
 THEN RAISE EXCEPTION 'CLOCK_WRAPPER_RUN:%',z; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE f record; BEGIN
 SELECT * INTO STRICT f FROM public.clock_test_parameters;
 IF (SELECT count(*) FROM terrace_auto_664_qa.runs WHERE (team_id,actor_id,day_key)=(f.t,f.a,f.d))<>1
 OR (SELECT count(*) FROM farm_v2_terrace.auto_hit_runs WHERE team_id=f.t)<>0
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE (team_id,layer)=(f.t,12))<>1
 THEN RAISE EXCEPTION 'CLOCK_WRAPPER_LEDGER_MISMATCH'; END IF;
 RAISE NOTICE 'PASS restricted exact worker under database clock: eligible registration, stale day denial, slot120 -> two stone hits, 31 personal/0 team, three stamp hits/three interactions, same receipt, one canonical ledger';
END $$;
ROLLBACK;
