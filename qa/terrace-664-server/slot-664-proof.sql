\set ON_ERROR_STOP on
BEGIN;
DO $check$
DECLARE w date:='2027-06-07'; atx timestamptz:='2027-06-07 08:15+08'; t uuid:=gen_random_uuid(); old_team uuid:=gen_random_uuid(); wrong uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); z jsonb; prev jsonb; geom jsonb;
 mix text:='[[1,12,4,0],[2,14,4,1],[3,15,6,1],[4,16,8,1],[5,22,12,2],[6,24,16,4],[7,28,21,5],[8,32,24,8],[9,34,28,14],[10,37,32,19],[11,38,36,26],[12,41,43,36]]';
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes)
 SELECT x,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] FROM unnest(ARRAY[t,old_team,wrong]) x;
 -- Red must come from the existing authoritative physical slot constraint, not a missing procedure.
 IF to_regprocedure('terrace_spirit_qa.register_664(uuid,date)') IS NOT NULL THEN
  PERFORM terrace_spirit_qa.register_664(t,w);
  PERFORM terrace_spirit_qa.register_664(wrong,w);
 END IF;
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,(v->>0)::int,i,CASE WHEN i<=(v->>1)::int THEN 'soil' WHEN i<=(v->>1)::int+(v->>2)::int THEN 'root' ELSE 'rock' END
 FROM jsonb_array_elements(mix::jsonb) v
 CROSS JOIN LATERAL generate_series(1,(v->>1)::int+(v->>2)::int+(v->>3)::int) i;
 BEGIN
  INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material) VALUES(old_team,w,12,111,'rock');
  RAISE EXCEPTION 'LEGACY_SLOT_GATE_FAILED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material) VALUES(t,w,12,121,'rock');
  RAISE EXCEPTION 'SLOT_121_GATE_FAILED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material) VALUES(t,w,11,101,'rock');
  RAISE EXCEPTION 'WRONG_LAYER_SLOT_GATE_FAILED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT wrong,w,layer,slot,CASE WHEN layer=12 AND slot=120 THEN 'soil' ELSE material END
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w;
 SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/cols,'col_no',mod(slot-1,cols),'water_edge',slot<=cols) ORDER BY layer,slot) INTO geom
 FROM (SELECT layer,slot,least(count(*) OVER(PARTITION BY layer),ceil(sqrt(3*(count(*) OVER(PARTITION BY layer))::numeric))::int)::int cols
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w) x;
 BEGIN
  PERFORM terrace_spirit_qa.seal_import_664(wrong,w,geom);
  RAISE EXCEPTION 'INVALID_MATERIAL_MIX_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT sealed FROM farm_v2_terrace.week_runs WHERE team_id=wrong AND week_key=w) THEN RAISE EXCEPTION 'ATOMIC_BAD_LAYOUT'; END IF;
 BEGIN
  PERFORM terrace_spirit_qa.seal_import_664(t,w,jsonb_set(geom,'{663,water_edge}','true'::jsonb));
  RAISE EXCEPTION 'OUT_OF_EDGE_WATER_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF terrace_spirit_qa.seal_import_664(t,w,geom)<>664 THEN RAISE EXCEPTION 'WRONG_COUNT'; END IF;
 BEGIN
  UPDATE farm_v2_terrace.obstacles SET material='soil' WHERE (team_id,week_key,layer,slot)=(t,w,12,120);
  RAISE EXCEPTION 'SEALED_TERRAIN_WAS_MUTABLE';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT sum(max_hp) FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w)<>142860 THEN RAISE EXCEPTION 'WRONG_HP_TOTAL'; END IF;
 INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES(t,w,a,atx);
 z:=terrace_spirit_qa.apply(t,w,a,k,12,120,'mark',100,0,atx);
 IF z->>'status' IS DISTINCT FROM 'wrong_layer' THEN RAISE EXCEPTION 'SKIPPED_LAYER:%',z; END IF;
 -- Fixture advances prior layers only after testing layer skip; keeps actual layer-12 cap and neighbors in the original engine.
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=t AND week_key=w AND layer<12;
 UPDATE farm_v2_terrace.week_runs SET layer=12 WHERE team_id=t AND week_key=w;
 z:=terrace_spirit_qa.apply(t,w,a,k,12,120,'mark',100,0,atx);
 IF z->>'status' IS DISTINCT FROM 'not_adjacent' THEN RAISE EXCEPTION 'SKIPPED_ADJACENCY:%',z; END IF;
 z:=terrace_spirit_qa.apply(t,w,a,k,12,121,'mark',100,0,atx);
 IF z->>'status' IS DISTINCT FROM 'bad_input' THEN RAISE EXCEPTION '121_APPLY:%',z; END IF;
 z:=farm_v2_terrace.hit_at(t,a,k,12,113,atx);
 IF z->>'status' IS DISTINCT FROM 'requires_spirit_664' THEN RAISE EXCEPTION 'LEGACY_ENGINE_BYPASS:%',z; END IF;
 -- Fixture leaves exactly slots 119 and 120 open; slot 120's rock is stronger.
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=t AND week_key=w AND layer=12 AND slot<119;
 UPDATE terrace_spirit_qa.tile SET hp=70 WHERE team_id=t AND week_key=w AND layer=12 AND slot=119;
 z:=terrace_spirit_qa.apply(t,w,a,k,12,119,'mark',100,0,atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'slot' IS DISTINCT FROM '119' OR z->>'dealt' IS DISTINCT FROM '70'
 THEN RAISE EXCEPTION 'MANUAL_119:%',z; END IF;
 k:=gen_random_uuid();
 z:=terrace_spirit_qa.apply(t,w,a,k,12,NULL,'mark',100,0,atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'slot' IS DISTINCT FROM '120' OR z->>'hp' IS DISTINCT FROM '300'
 THEN RAISE EXCEPTION 'AUTO_120:%',z; END IF;
 prev:=terrace_spirit_qa.apply(t,w,a,k,12,NULL,'mark',100,0,atx);
 IF prev IS DISTINCT FROM z OR (SELECT hp FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w AND layer=12 AND slot=120)<>300
 THEN RAISE EXCEPTION 'REPLAY_MUTATED:%',prev; END IF;
 IF (SELECT sum(hits) FROM farm_v2_terrace.layer_rules)<>735 THEN RAISE EXCEPTION 'LEGACY_BUDGET_CHANGED'; END IF;
 RAISE NOTICE 'PASS: 664 tiles, 142860 HP, legacy gate, per-layer bound, malformed material/water, wrong layer/non-adjacent, manual 119 and core auto 120/replay';
END $check$;
ROLLBACK;
