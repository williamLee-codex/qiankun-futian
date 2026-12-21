SET search_path=farm_v2_terrace,public;
BEGIN;
DO $$
DECLARE w date:='2026-12-14'; d timestamptz:='2026-12-14 08:00+08'; at_leave timestamptz:='2026-12-14 08:15+08';
 t uuid:='41000000-0000-4000-8000-000000001091'; u uuid:='41000000-0000-4000-8000-000000001092'; v uuid:='41000000-0000-4000-8000-000000001093';
 a uuid:='51000000-0000-4000-8000-000000001091'; j text; k uuid; r jsonb; used int; paid int;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes)
 SELECT id,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] FROM unnest(ARRAY[t,u,v]) id;
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT id,w,p.layer,n,'soil' FROM unnest(ARRAY[t,u,v]) id CROSS JOIN layer_rules p CROSS JOIN LATERAL generate_series(1,p.hits) n;
 PERFORM seal_layout(t,w); PERFORM seal_layout(u,w); PERFORM seal_layout(v,w);
 PERFORM law_join_at(t,a,d); PERFORM law_join_at(u,a,d); PERFORM law_join_at(v,a,d);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(v,w,12,d); INSERT INTO base_fruit_grants VALUES(v,w,12,a,300,200,0);
 FOREACH j IN ARRAY ARRAY['T01','T11','T08','T04','T05','T06','T07','T09','T10'] LOOP
  r:=tian_gong_redeem_at(a,gen_random_uuid(),j,CASE WHEN j IN('T01','T08','T11') THEN 2 ELSE 1 END,w,d);
  IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'native test inventory % %',j,r; END IF;
 END LOOP;
 IF tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T01',NULL,NULL,d)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T11',NULL,NULL,d)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T08',1,NULL,d)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),u,w,'T01',NULL,NULL,d)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),u,w,'T11',NULL,NULL,d)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'setup effects failed'; END IF;
 IF law_leave_at(t,a,at_leave)->>'status'<>'ok' THEN RAISE EXCEPTION 'leave failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM tian_mark_effects WHERE team_id=t AND actor_id=a AND remaining=0 AND expired_at=at_leave)
 OR NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE team_id=t AND actor_id=a AND remaining=0 AND expired_at=at_leave AND consumed_request IS NULL)
 OR NOT EXISTS(SELECT 1 FROM tian_gong_fruit_queue WHERE team_id=t AND actor_id=a AND expired_at=at_leave)
 OR NOT EXISTS(SELECT 1 FROM tian_mark_effects WHERE team_id=u AND actor_id=a AND remaining=3 AND expired_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE team_id=u AND actor_id=a AND remaining=1 AND expired_at IS NULL)
 OR tian_gong_approved_effects_at(a,t,w,at_leave)->>'status'<>'not_available'
 OR jsonb_array_length(tian_gong_approved_effects_at(a,u,w,at_leave)->'effects')<>2
 THEN RAISE EXCEPTION 'leave must expire only own affected team immediately'; END IF;
 SELECT count(*) INTO used FROM tian_gong_usage WHERE actor_id=a;
 SELECT count(*) INTO paid FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND quantity<0;
 IF used<>5 OR paid<>5 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t08')<>1
 THEN RAISE EXCEPTION 'expired effect refunded or altered week usage'; END IF;
 UPDATE week_runs SET layer=13,effective_progress=735 WHERE team_id=v;
 FOREACH j IN ARRAY ARRAY['T04','T05','T06','T07','T08','T09','T10'] LOOP
  r:=tian_gong_approved_use_at(a,gen_random_uuid(),v,w,j,CASE WHEN j='T05' THEN NULL ELSE 13 END,CASE WHEN j='T04' THEN 1 END,at_leave);
  IF r->>'status'<>'buzhou_talisman_unavailable'
  THEN RAISE EXCEPTION 'Buzhou must reject forbidden item before debit % %',j,r; END IF;
 END LOOP;
 IF (SELECT count(*) FROM tian_gong_usage WHERE actor_id=a)<>used
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND quantity<0)<>paid
 THEN RAISE EXCEPTION 'Buzhou rejected item nevertheless spent'; END IF;
 FOREACH j IN ARRAY ARRAY['T01','T02','T03','T11','T12'] LOOP
  r:=tian_gong_redeem_at(a,gen_random_uuid(),j,1,w,at_leave);
  IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'missing mount inventory % %',j,r; END IF;
 END LOOP;
 FOREACH j IN ARRAY ARRAY['T01','T02','T03','T11'] LOOP
  r:=tian_gong_approved_use_at(a,gen_random_uuid(),v,w,j,NULL,NULL,at_leave);
  IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'should activate on Buzhou % %',j,r; END IF;
 END LOOP;
 r:=tian_gong_approved_effects_at(a,v,w,at_leave);
 IF jsonb_array_length(r->'effects')<>4 OR EXISTS(SELECT 1 FROM jsonb_array_elements(r->'effects') e WHERE e->>'usable_here'<>'true')
 THEN RAISE EXCEPTION 'Buzhou display wrong %',r; END IF;
 r:=hit_at(v,a,gen_random_uuid(),13,1,at_leave);
 IF r->>'marks'<>'5' OR r->>'damage'<>'0' OR r->>'stamp_remaining'<>'2'
 OR NOT EXISTS(SELECT 1 FROM tian_mark_effects WHERE actor_id=a AND team_id=v AND id='T01' AND remaining=3)
 OR NOT EXISTS(SELECT 1 FROM tian_mark_effects WHERE actor_id=a AND team_id=v AND id='T02' AND remaining=2)
 THEN RAISE EXCEPTION 'Buzhou mark priority or bonus charge wrong %',r; END IF;
 r:=event_interact_at(v,a,gen_random_uuid(),'ambient-01',at_leave);
 IF r->>'talisman_id'<>'T11' OR r ? 'reward' THEN RAISE EXCEPTION 'Buzhou T11 wrong %',r; END IF;
 r:=tian_gong_approved_use_at(a,gen_random_uuid(),v,w,'T12',NULL,NULL,at_leave);
 IF r->>'status'<>'ok' THEN RAISE EXCEPTION 'Buzhou T12 activation failed %',r; END IF;
 r:=event_interact_at(v,a,gen_random_uuid(),'ambient-02',at_leave);
 IF r->>'status'<>'pending' OR r->>'talisman_id'<>'T12' OR r ? 'reward'
 THEN RAISE EXCEPTION 'Buzhou T12 not guaranteed or wrong side effect %',r; END IF;
END $$;
ROLLBACK;
SELECT 'TIAN_FINAL_RULESET_PASS: real leave immediately expires mark/event/fruit with no refund, other teams intact; all five permitted Buzhou talismans work and seven forbidden reject before item or weekly use debit';
