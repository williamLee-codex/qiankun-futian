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
 n int; hit_at timestamptz; test_count int:=0;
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
 SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/4,'col_no',mod(slot-1,4),'water_edge',slot<=4)
                  ORDER BY layer,slot) INTO coords
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w;
 BEGIN
  PERFORM terrace_tap_qa.import_sourced_layout(invalid_t,w,coords);
  RAISE EXCEPTION 'SOURCED_MATERIAL_MIX_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_LAYER_MATERIAL_COUNTS' THEN RAISE; END IF; END;
 bad_coords:=jsonb_set(coords,'{4,water_edge}','true'::jsonb);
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

 FOR z IN SELECT * FROM (VALUES
 ('ambient-04','initial','chip_1',1,80,'initial-04'),
 ('ambient-01','resonance','chip_2',1,160,'resonance-01'),
 ('ambient-01','manifest','clear_1',1,NULL,'manifest-01'),
 ('ambient-01','descent','clear_3',3,NULL,'descent-01')
 ) as x(ambient,tier,style,qty,base,event_id) LOOP
  hit_at:=first_at+(test_count/3)*interval '1 day'; test_count:=test_count+1;
  k:=gen_random_uuid(); PERFORM set_config('terrace_fixture.event_tier',z.tier,true);
  r:=farm_v2_terrace.event_apply_at(t,a,k,z.ambient,'manual',hit_at);
  IF r->>'sprite_code' IS DISTINCT FROM z.event_id OR NOT coalesce(r->>'event_id' ~ '^[0-9a-f-]{36}$',false) OR r->'obstacle_effect'->>'effect' IS DISTINCT FROM z.style OR r->'obstacle_effect'->>'event_id' IS DISTINCT FROM z.event_id
  OR jsonb_array_length(r->'obstacle_effect'->'targets') IS DISTINCT FROM z.qty
  OR (z.base IS NOT NULL AND (r->'obstacle_effect'->'targets'->0->>'requested')::int IS DISTINCT FROM z.base)
  OR (z.base IS NULL AND EXISTS(SELECT FROM jsonb_array_elements(r->'obstacle_effect'->'targets') x WHERE x->>'hp' IS DISTINCT FROM '0'))
  OR r->'obstacle_effect'->>'personal_points' IS DISTINCT FROM '0'
  OR farm_v2_terrace.event_apply_at(t,a,k,z.ambient,'manual',hit_at) IS DISTINCT FROM r
  THEN RAISE EXCEPTION 'SOURCED_NATIVE_EVENT:% expected %',r,z; END IF;
 END LOOP;
 r:=farm_v2_terrace.event_apply_at(t,a,gen_random_uuid(),'ambient-06','manual',first_at+interval '1 day');
 IF r ?| ARRAY['event_id','sprite_code','reward','obstacle_effect'] OR r->>'status' IS DISTINCT FROM 'pending'
 OR EXISTS(SELECT FROM terrace_chest.awards WHERE owner_id=a)
 OR EXISTS(SELECT FROM farm_v2_terrace.law_seat_day WHERE team_id=t AND (marks<>0 OR stamp_hits<>0 OR assist_hits<>0))
 THEN RAISE EXCEPTION 'SOURCED_PENDING_OR_DUPLICATE_REWARD:%',r; END IF;
 PERFORM set_config('terrace_fixture.event_tier','none',true);
 k:=gen_random_uuid();
 r:=farm_v2_terrace.event_apply_at(t,a,k,'ambient-06','manual',first_at+interval '1 day');
 IF r->>'status' IS DISTINCT FROM 'none' OR r ?| ARRAY['event_id','sprite_code','reward','obstacle_effect']
 OR farm_v2_terrace.event_apply_at(t,a,k,'ambient-06','manual',first_at+interval '1 day') IS DISTINCT FROM r
 OR (SELECT count(DISTINCT receipt->>'event_id') FROM farm_v2_terrace.event_interactions WHERE team_id=t)<>4
 THEN RAISE EXCEPTION 'EVENT_ART_MISS_OR_UUID_REPLAY:%',r; END IF;
 BEGIN
  UPDATE farm_v2_terrace.event_interactions SET receipt=receipt||jsonb_build_object('event_id',gen_random_uuid())
   WHERE team_id=t AND request_id=k;
  RAISE EXCEPTION 'EVENT_ART_MUTABILITY';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_EVENT_ART_IMMUTABLE' THEN RAISE; END IF; END;
 r:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,first_at+interval '1 day');
 IF r->'rows'->0->>'score' IS DISTINCT FROM (SELECT sum(max_hp-hp)::text FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w)
 THEN RAISE EXCEPTION 'SOURCED_TEAM_RANK:%',r; END IF;
 RAISE NOTICE 'PASS native four approved sprites sealed with unique UUID; exact replay, miss/unknown silent, no extra marks or chest and unchanged team outcome';
END $proof$;
ROLLBACK;
