BEGIN;
CREATE FUNCTION terrace_tap_qa.late_staged_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace_tap.staged_fail',true)='yes' THEN
  IF NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt r WHERE (r.team_id,r.actor_id,r.request_id)=(NEW.team_id,NEW.actor_id,NEW.request_id))
  OR NOT EXISTS(SELECT FROM terrace_spirit_qa.hit h WHERE (h.team_id,h.actor_id,h.request_id)=(NEW.team_id,NEW.actor_id,NEW.request_id))
  THEN RAISE EXCEPTION 'STAGE_FAILPOINT_TOO_EARLY'; END IF;
  RAISE EXCEPTION 'STAGE_EXPECTED_LATE_FAILURE';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER late_staged_test_fail BEFORE INSERT ON terrace_tap_qa.power_receipt
 FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.late_staged_test_fail();
DO $$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); w date:='2027-06-07'; atx timestamptz:='2027-06-07 08:15+08';
 k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); k3 uuid:=gen_random_uuid();
 z jsonb; auto_res jsonb; ht int; geom jsonb; boxes int;
BEGIN
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,atx,'{}','{}','{}','{"owned":[]}','{}');
 INSERT INTO auth.users VALUES(a);
 INSERT INTO core.users VALUES(gen_random_uuid(),a);
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active) SELECT a::text,i,'EMPTY',i=1 FROM generate_series(1,6) i;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 geom:=terrace_tap_qa.grid_from_desktop_candidate(t,w);
 IF terrace_spirit_qa.seal_import_664(t,w,geom)<>664
 OR farm_v2_terrace.law_join_at(t,a,atx)<>'ok'
 OR terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready'
 OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'STAGE_ARM'; END IF;
 INSERT INTO farm_v2_terrace.auto_hit_entitlement VALUES(a,atx);
 INSERT INTO farm_v2_terrace.auto_hit_opt_in VALUES(t,a,true);
 UPDATE terrace_spirit_qa.tile SET hp=CASE WHEN (layer,slot)=(12,120) THEN 90 ELSE 0 END WHERE team_id=t AND week_key=w;
 UPDATE farm_v2_terrace.week_runs SET layer=12,effective_progress=734 WHERE team_id=t AND week_key=w;

 z:=terrace_tap_qa.write_664_staged(t,a,k1,12,121,'manual',atx);
 IF z->>'status' IS DISTINCT FROM 'invalid_input' THEN RAISE EXCEPTION 'STAGE_SLOT121:%',z; END IF;
 z:=terrace_tap_qa.write_664_staged(t,a,k1,12,120,'manual',atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'slot' IS DISTINCT FROM '120'
 OR (z->>'reference_power')::numeric IS DISTINCT FROM 31 OR (z->>'rolled_base')::int NOT BETWEEN 31 AND 31
 OR NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt WHERE request_id=k1 AND requested_slot=120)
 OR terrace_tap_qa.write_664_staged(t,a,k1,12,120,'manual',atx) IS DISTINCT FROM z
 THEN RAISE EXCEPTION 'STAGE_MANUAL:%',z; END IF;
 auto_res:=terrace_tap_qa.write_664_staged(t,a,k2,12,NULL,'auto',atx);
 IF auto_res->>'status' IS DISTINCT FROM 'ok' OR auto_res->>'slot' IS DISTINCT FROM '120'
 OR terrace_tap_qa.write_664_staged(t,a,k2,12,NULL,'auto',atx) IS DISTINCT FROM auto_res
 OR NOT EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt WHERE request_id=k2 AND requested_slot IS NULL)
 THEN RAISE EXCEPTION 'STAGE_AUTO:%',auto_res; END IF;
 SELECT hp INTO STRICT ht FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(t,w,12,120);
 SELECT count(*) INTO boxes FROM terrace_chest.awards WHERE owner_id=a;
 BEGIN
  PERFORM set_config('terrace_tap.staged_fail','yes',true);
  PERFORM terrace_tap_qa.write_664_staged(t,a,k3,12,NULL,'auto',atx);
  RAISE EXCEPTION 'STAGE_FAILPOINT_NOT_REACHED';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'STAGE_EXPECTED_LATE_FAILURE' THEN RAISE; END IF;
 END;
 IF (SELECT hp FROM terrace_spirit_qa.tile WHERE (team_id,week_key,layer,slot)=(t,w,12,120))<>ht
 OR (SELECT count(*) FROM terrace_tap_qa.ordinary_seat_receipt WHERE (team_id,actor_id)=(t,a))<>2 OR EXISTS(SELECT FROM terrace_tap_qa.ordinary_seat_receipt WHERE request_id=k3)
 OR EXISTS(SELECT FROM terrace_tap_qa.power_receipt WHERE request_id=k3)
 OR EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE request_id=k3)
 OR EXISTS(SELECT FROM farm_v2_terrace.base_fruit_grants WHERE (team_id,week_key,layer)=(t,w,12))
 OR (SELECT count(*) FROM terrace_chest.awards WHERE owner_id=a)<>boxes
 THEN RAISE EXCEPTION 'STAGE_PARTIAL_COMMIT'; END IF;
 z:=terrace_tap_qa.write_664_staged(t,a,k3,12,NULL,'auto',atx);
 IF z->>'status' IS DISTINCT FROM 'ok' OR z->>'slot' IS DISTINCT FROM '120'
 OR (SELECT layer FROM farm_v2_terrace.week_runs WHERE (team_id,week_key)=(t,w))<>13
 OR (SELECT count(*) FROM farm_v2_terrace.base_fruit_grants WHERE (team_id,week_key,layer)=(t,w,12))<>1
 OR terrace_tap_qa.write_664_staged(t,a,k3,12,NULL,'auto',atx) IS DISTINCT FROM z THEN RAISE EXCEPTION 'STAGE_RETRY:%',z; END IF;
 IF has_function_privilege('anon','terrace_tap_qa.write_664_staged(uuid,uuid,uuid,int,int,text,timestamptz)','EXECUTE')
 OR has_function_privilege('authenticated','terrace_tap_qa.write_664_staged(uuid,uuid,uuid,int,int,text,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'STAGE_EXTERNAL_GRANT'; END IF;
 RAISE NOTICE 'PASS genuine staged manual120 and lower-authority auto120, same-seat attempts/receipts, late failure rolls back HP/ordinary receipts/power/fruit/awards, successful replay and phase13';
END $$;
ROLLBACK;
