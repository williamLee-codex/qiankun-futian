\set ON_ERROR_STOP on
BEGIN;
CREATE OR REPLACE FUNCTION farm_v2_terrace.event_tier_for_ticket(p_ticket integer,p_wheel boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT current_setting('terrace_fixture.event_tier',true)::text
$$;
CREATE OR REPLACE FUNCTION terrace_tap_qa.cross_damage_roll() RETURNS numeric
LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT 0::numeric $$;

DO $proof$
DECLARE t uuid:=gen_random_uuid(); invalid_t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
 w date:='2027-06-07'; first_at timestamptz:='2027-06-07 08:01+08'; r jsonb; z record; coords jsonb; bad_coords jsonb; k uuid;
 n int; hit_at timestamptz; test_count int:=0; cols int; tile jsonb;
BEGIN
 IF to_regprocedure('terrace_tap_qa.import_sourced_layout(uuid,date,jsonb)') IS NULL
 OR (SELECT count(*) FROM terrace_tap_qa.event_damage_mapping)<>4
 THEN RAISE EXCEPTION 'TERRACE_SOURCED_RULES_MISSING'; END IF;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes)
 SELECT v,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] FROM unnest(ARRAY[t,invalid_t]) v;
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,c.layer,i,CASE WHEN i<=c.soil THEN 'soil' WHEN i<=c.soil+c.root THEN 'root' ELSE 'rock' END
 FROM terrace_tap_qa.sourced_layer_counts c CROSS JOIN LATERAL generate_series(1,c.soil+c.root+c.rock) i;
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT invalid_t,w,layer,slot,CASE WHEN layer=1 AND slot=13 THEN 'soil' WHEN layer=1 AND slot=14 THEN 'rock' ELSE material END
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w;
 PERFORM farm_v2_terrace.seal_layout(invalid_t,w);
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,first_at) IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'SOURCED_JOIN'; END IF;
 -- Testing coordinates only. Four columns are not launch approval.
 coords:=terrace_tap_qa.grid_from_desktop_candidate(t,w);
 BEGIN
  PERFORM terrace_tap_qa.import_sourced_layout(invalid_t,w,coords);
  RAISE EXCEPTION 'SOURCED_MATERIAL_MIX_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_LAYER_MATERIAL_COUNTS' THEN RAISE; END IF; END;
 bad_coords:=jsonb_set(coords,'{7,water_edge}','true'::jsonb);
 BEGIN
  PERFORM terrace_tap_qa.import_sourced_layout(t,w,bad_coords);
  RAISE EXCEPTION 'SOURCED_WATER_EDGE_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_LAYOUT_WATER_EDGE' THEN RAISE; END IF; END;
 n:=terrace_tap_qa.import_sourced_layout(t,w,coords);
 IF n<>444 OR (SELECT sum(max_hp) FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w)<>92490
 OR EXISTS(SELECT FROM terrace_spirit_qa.tile WHERE team_id=invalid_t AND week_key=w) THEN RAISE EXCEPTION 'SOURCED_HP_TOTAL'; END IF;
 UPDATE farm_v2_terrace.week_runs SET sealed=false WHERE (team_id,week_key)=(invalid_t,w);
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status' IS DISTINCT FROM 'ready'
 OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status' IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'SOURCED_ARM'; END IF;

 r:=terrace_tap_qa.shared_board_at(t,a,first_at);
 IF r->>'status' IS DISTINCT FROM 'ok' OR jsonb_array_length(r->'tiles') IS DISTINCT FROM 16 THEN RAISE EXCEPTION 'GRID_READ:%',r; END IF;
 SELECT count(*) INTO cols FROM jsonb_array_elements(r->'tiles') v WHERE (v->>'waterEdge')::boolean AND (v->>'canHit')::boolean;
 IF cols<>7 OR EXISTS(SELECT FROM jsonb_array_elements(r->'tiles') v WHERE (v->>'row')::int>0 AND (v->>'canHit')::boolean)
 THEN RAISE EXCEPTION 'GRID_INITIAL_FRONTIER:%',r; END IF;
 IF terrace_tap_qa.shared_board_at(t,gen_random_uuid(),first_at)->>'status' IS DISTINCT FROM 'not_member' THEN RAISE EXCEPTION 'GRID_WRONG_VIEWER'; END IF;
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,1,'manual',120,0,first_at);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'hp' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'GRID_FIRST_TAP:%',r; END IF;
 r:=terrace_tap_qa.shared_board_at(t,a,first_at);
 IF r->'tiles'->0->>'canHit' IS DISTINCT FROM 'false' OR r->'tiles'->7->>'canHit' IS DISTINCT FROM 'true'
 OR r->'tiles'->8->>'canHit' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'GRID_SHARED_ADJACENCY:%',r; END IF;
 PERFORM set_config('terrace_fixture.shared_snapshot',r::text,true);
 r:=terrace_tap_qa.perform_ordinary_seat(t,w,a,gen_random_uuid(),1,9,'manual',30,0,first_at);
 IF r->>'status' IS DISTINCT FROM 'not_adjacent' THEN RAISE EXCEPTION 'GRID_DIAGONAL_NATIVE:%',r; END IF;
 RAISE NOTICE 'PASS native grid 444 / 92,490 and desktop geometry; shared slot 8 opens below, diagonal slot 9 remains closed; private member-only snapshot';
END $proof$;
 SELECT 'GRID_SNAPSHOT:'||current_setting('terrace_fixture.shared_snapshot');
ROLLBACK;
