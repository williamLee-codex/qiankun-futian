\set ON_ERROR_STOP on
BEGIN;
DO $proof$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); w date:='2027-06-07'; atx timestamptz:='2027-06-07 08:15+08';
 manual_key uuid:=gen_random_uuid(); auto_key uuid:=gen_random_uuid(); spell_key uuid:=gen_random_uuid();
 geom jsonb; z jsonb;
BEGIN
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,atx,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(gen_random_uuid(),a);
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
  SELECT a::text,i,'EMPTY',i=1 FROM generate_series(1,6) i;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 geom:=terrace_tap_qa.grid_from_desktop_candidate(t,w);
 IF terrace_spirit_qa.seal_import_664(t,w,geom)<>664
 OR farm_v2_terrace.law_join_at(t,a,atx)<>'ok'
 OR terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready'
 OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'ROUTE_ARM'; END IF;
 PERFORM terrace_chest.award_seeded(a,gen_random_uuid(),'rank',1::smallint,'F',0,7000,0,2);
 PERFORM terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'F',1);
 IF (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t04') IS DISTINCT FROM 1 THEN
  RAISE EXCEPTION 'ROUTE_FIXTURE_T04_MISSING';
 END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,atx);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 -- Skip eleven layers by fixture setup only; exercise real receipt, board, and last-cell transitions.
 UPDATE terrace_spirit_qa.tile SET hp=0 WHERE team_id=t AND week_key=w AND (layer<12 OR slot<119);
 UPDATE terrace_spirit_qa.tile SET hp=20 WHERE team_id=t AND week_key=w AND layer=12 AND slot=119;
 UPDATE farm_v2_terrace.week_runs SET layer=12,effective_progress=734 WHERE team_id=t AND week_key=w;

 z:=terrace_tap_qa.perform_authoritative_power(t,w,a,manual_key,12,119,'manual',atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'slot' IS DISTINCT FROM '119'
 OR NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt WHERE request_id=manual_key AND requested_slot=119)
 THEN RAISE EXCEPTION 'ROUTE_SLOT119_MANUAL:%',z; END IF;
 z:=terrace_tap_qa.perform_authoritative_power(t,w,a,auto_key,12,NULL,'auto',atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'slot' IS DISTINCT FROM '120'
 OR terrace_tap_qa.perform_authoritative_power(t,w,a,auto_key,12,NULL,'auto',atx) IS DISTINCT FROM z
 THEN RAISE EXCEPTION 'ROUTE_SLOT120_AUTO:%',z; END IF;
 z:=terrace_tap_qa.shared_board_at(t,a,atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR jsonb_array_length(z->'tiles')<>120 OR z->'tiles'->119->>'slot' IS DISTINCT FROM '120' THEN
  RAISE EXCEPTION 'ROUTE_SHARED120:%',z;
 END IF;

 z:=farm_v2_terrace.tian_gong_approved_use_at(a,spell_key,t,w,'T04',12,121,atx);
 IF z->>'status' IS DISTINCT FROM 'invalid_input' OR EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE request_id=spell_key)
 THEN RAISE EXCEPTION 'ROUTE_SLOT121_DEBIT:%',z; END IF;
 z:=farm_v2_terrace.tian_gong_approved_use_at(a,spell_key,t,w,'T04',12,120,atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR NOT EXISTS(SELECT FROM terrace_tap_qa.spell_damage_receipt WHERE request_id=spell_key AND requested_slot=120)
 OR (SELECT layer FROM farm_v2_terrace.week_runs WHERE team_id=t AND week_key=w)<>13
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w AND layer=12)<>1
 OR farm_v2_terrace.tian_gong_approved_use_at(a,spell_key,t,w,'T04',12,120,atx) IS DISTINCT FROM z
 THEN RAISE EXCEPTION 'ROUTE_SLOT120_SPELL:%',z; END IF;
 RAISE NOTICE 'PASS: ordinary manual 119, entitled auto 120, shared 120 entries, T04 slot 120 and single fruit grant, 121 rejected without debit';
END $proof$;
DO $cycle$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); w date:='2027-06-14'; atx timestamptz:='2027-06-14 08:15+08';
 g jsonb; z jsonb; step record; f record; progress int:=0; candidate int;
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes)
 VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 g:=terrace_tap_qa.grid_from_desktop_candidate(t,w);
 IF terrace_spirit_qa.seal_import_664(t,w,g)<>664 THEN RAISE EXCEPTION 'SLOT664_LIFECYCLE_SEAL'; END IF;
 IF farm_v2_terrace.law_join_at(t,a,atx)<>'ok' THEN RAISE EXCEPTION 'SLOT664_LIFECYCLE_JOIN'; END IF;
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready'
 OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'SLOT664_LIFECYCLE_ARM'; END IF;
 FOR step IN SELECT layer,slot FROM terrace_spirit_qa.tile WHERE team_id=t AND week_key=w ORDER BY layer,slot LOOP
  -- Private deterministic clear drives the same HIT -> mirrored HP -> layer/water -> fruit transaction.
  z:=terrace_spirit_qa.apply(t,w,a,gen_random_uuid(),step.layer,step.slot,'event',400,0,atx);
  IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'hp' IS DISTINCT FROM '0' THEN
   RAISE EXCEPTION 'SLOT664_LIFECYCLE_TILE-%-%: %',step.layer,step.slot,z;
  END IF;
  SELECT effective_progress INTO STRICT candidate FROM farm_v2_terrace.week_runs WHERE team_id=t AND week_key=w;
  IF candidate<progress OR (candidate=735) IS DISTINCT FROM (step.layer=12 AND step.slot=120) THEN
   RAISE EXCEPTION 'SLOT664_LIFECYCLE_COMPATIBILITY:% -> %',progress,candidate;
  END IF;
  progress:=candidate;
 END LOOP;
 SELECT count(*) n,sum(zhu) z,sum(bodhi) b,sum(creation) c INTO f
 FROM farm_v2_terrace.base_fruit_grants WHERE team_id=t AND week_key=w;
 IF (f.n,f.z,f.b,f.c) IS DISTINCT FROM (12,60,30,10)
 OR (SELECT layer FROM farm_v2_terrace.week_runs WHERE team_id=t AND week_key=w)<>13
 OR (SELECT sum((receipt->>'team_points')::int) FROM terrace_spirit_qa.hit WHERE team_id=t AND week_key=w)<>142860
 THEN RAISE EXCEPTION 'SLOT664_LIFECYCLE_TOTAL:%',f; END IF;
 RAISE NOTICE 'PASS: 664 real HP transactions complete all 12 layers, exact 142860 effective damage and 60/30/10 native fruit, then phase 13';
END $cycle$;
ROLLBACK;
