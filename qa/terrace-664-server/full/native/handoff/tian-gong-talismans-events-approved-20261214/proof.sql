SET search_path=farm_v2_terrace,public;
DO $$
DECLARE w date:='2026-12-14'; t timestamptz:='2026-12-14 08:00+08'; d2 timestamptz:='2026-12-15 05:00+08'; next_t timestamptz:='2026-12-21 08:00+08';
 ta uuid:='42000000-0000-4000-8000-000000000011'; tb uuid:='42000000-0000-4000-8000-000000000012';
 tc uuid:='42000000-0000-4000-8000-000000000013';
 a uuid:='52000000-0000-4000-8000-000000000011'; b uuid:='52000000-0000-4000-8000-000000000012';
 x jsonb; y jsonb; req uuid; ar uuid:=gen_random_uuid(); br uuid:=gen_random_uuid(); v text; e boolean; counts int[]; expected int[];
BEGIN
 FOREACH v IN ARRAY ARRAY['T11','T12'] LOOP
  FOREACH e IN ARRAY ARRAY[false,true] LOOP
    expected:=CASE v WHEN 'T11' THEN CASE WHEN e THEN ARRAY[2100,1080,540,300,180] ELSE ARRAY[2100,1120,560,280,140] END
     ELSE CASE WHEN e THEN ARRAY[0,2160,1080,600,360] ELSE ARRAY[0,2240,1120,560,280] END END;
    SELECT ARRAY[count(*) FILTER(WHERE z='none'),count(*) FILTER(WHERE z='initial'),count(*) FILTER(WHERE z='resonance'),count(*) FILTER(WHERE z='manifest'),count(*) FILTER(WHERE z='descent')]
    INTO counts FROM (SELECT tian_event_ticket_tier(i,v,e) z FROM generate_series(0,4199) i) z;
    IF counts IS DISTINCT FROM expected THEN RAISE EXCEPTION 'T11/T12 wrong exact probabilities % % %',v,e,counts; END IF;
  END LOOP;
 END LOOP;
 IF tian_event_ticket_tier(2099,'T11',false)<>'none' OR tian_event_ticket_tier(2100,'T11',false)<>'initial'
   OR tian_event_ticket_tier(0,'T12',true)<>'initial' OR tian_event_ticket_tier(4199,'T12',true)<>'descent'
   OR tian_event_ticket_tier(0,'T12',false)<>'initial' THEN RAISE EXCEPTION 'bad roll edges'; END IF;
 INSERT INTO week_runs(team_id,week_key,scenes,sealed)
 SELECT id,ww,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true FROM unnest(ARRAY[ta,tb,tc]) id CROSS JOIN unnest(ARRAY[w,w+7]) ww;
 INSERT INTO members(team_id,week_key,actor_id,joined_at) SELECT id,ww,p,CASE WHEN ww=w THEN t ELSE next_t END
 FROM unnest(ARRAY[ta,tb,tc]) id CROSS JOIN unnest(ARRAY[w,w+7]) ww CROSS JOIN unnest(ARRAY[a,b]) p;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(tb,w,12,t);
 INSERT INTO base_fruit_grants VALUES(tb,w,12,a,100,40,0);
 IF tian_gong_redeem_at(a,gen_random_uuid(),'T11',3,w,t)->>'status'<>'ok'
 OR tian_gong_redeem_at(a,gen_random_uuid(),'T12',1,w,t)->>'status'<>'ok' THEN RAISE EXCEPTION 'real native bag seed failed'; END IF;
 FOR i IN 1..3 LOOP PERFORM event_interact_at(ta,a,gen_random_uuid(),'ambient-01',t); END LOOP;
 x:=tian_event_activate_at(a,ar,ta,'T11',w,t);
 IF x->>'status'<>'ok' OR x->>'native_owned'<>'2' OR x->>'remaining'<>'1' OR tian_event_activate_at(a,ar,ta,'T11',w,t) IS DISTINCT FROM x
   OR tian_event_activate_at(a,ar,tb,'T11',w,t)->>'status'<>'request_conflict'
   OR tian_event_activate_at(a,gen_random_uuid(),ta,'T12',w,t)->>'status'<>'interaction_unconfirmed'
   OR tian_event_activate_at(a,gen_random_uuid(),ta,'T11',w,t)->>'status'<>'active' THEN RAISE EXCEPTION 'activation/debit/replay %',x; END IF;
 IF (SELECT count(*) FROM tian_gong_usage WHERE actor_id=a)<>1 THEN RAISE EXCEPTION 'denied overlap debited'; END IF;
 IF event_interact_at(ta,a,gen_random_uuid(),'ambient-07',t)->>'status'<>'invalid_input'
 OR event_interact_at(ta,a,gen_random_uuid(),'ambient-01',t)->>'status'<>'daily_limit'
 THEN RAISE EXCEPTION 'bad input quota'; END IF;
 PERFORM event_interact_at(tb,a,gen_random_uuid(),'ambient-02',t);
 PERFORM event_interact_at(ta,b,gen_random_uuid(),'ambient-02',t);
 IF tian_event_status_at(a,ta,t)->'effects'->0->>'remaining'<>'1'
 OR tian_event_status_at(a,tb,t)->'effects' IS DISTINCT FROM '[]'::jsonb
 OR tian_event_status_at(b,ta,t)->'effects' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'cross-person/team or invalid consumption'; END IF;
 req:=gen_random_uuid(); x:=event_interact_at(ta,a,req,'ambient-03',d2);
 IF x->>'talisman_id'<>'T11' OR x->>'status' NOT IN('none','pending') OR x ? 'reward'
 OR event_interact_at(ta,a,req,'ambient-03',d2) IS DISTINCT FROM x
 OR (SELECT remaining FROM tian_event_effects WHERE activation_id=ar)<>0 THEN RAISE EXCEPTION 'T11 valid consumption %',x; END IF;
 IF tian_event_activate_at(a,br,ta,'T12',w,d2)->>'status'<>'ok' THEN RAISE EXCEPTION 'T12 after T11'; END IF;
 INSERT INTO treasure_ownership VALUES(a,'06',d2);
 IF set_treasure_at(a,gen_random_uuid(),1,'06',d2)->>'status'<>'ok' THEN RAISE EXCEPTION 'wheel not active'; END IF;
 INSERT INTO auto_hit_entitlement VALUES(a,t); INSERT INTO auto_hit_opt_in VALUES(ta,a,true);
 x:=auto_events_run_at(ta,a,'2026-12-15',ARRAY['ambient-04','ambient-05','ambient-06'],d2);
 IF x->>'applied'<>'2' OR x->'interactions'->0->>'talisman_id'<>'T12' OR x->'interactions'->0->>'status'<>'pending'
 OR x->'interactions'->1 ? 'talisman_id' OR auto_events_run_at(ta,a,'2026-12-15',ARRAY['ambient-04','ambient-05','ambient-06'],d2) IS DISTINCT FROM x
 OR (SELECT remaining FROM tian_event_effects WHERE activation_id=br)<>0
 OR NOT EXISTS(SELECT 1 FROM event_interactions i JOIN tian_event_effects eff ON i.request_id=eff.consumed_request AND i.actor_id=eff.actor_id WHERE eff.activation_id=br AND i.wheel_applied) THEN RAISE EXCEPTION 'T12 guaranteed next auto not every one %',x; END IF;
 req:=gen_random_uuid();
 IF tian_event_activate_at(a,req,tb,'T11',w,d2)->>'status'<>'ok' THEN RAISE EXCEPTION 'independent team use'; END IF;
 x:=event_interact_at(tb,a,gen_random_uuid(),'ambient-06',next_t);
 IF x ? 'talisman_id' OR (SELECT remaining FROM tian_event_effects WHERE activation_id=req)<>1
 OR tian_event_activate_at(a,gen_random_uuid(),tb,'T11',w,next_t)->>'status'<>'stale_week' THEN RAISE EXCEPTION 'spillover'; END IF;
 IF tian_event_activate_at(a,gen_random_uuid(),tc,'T12',w,d2)->>'status'<>'weekly_use_unavailable'
 OR tian_event_activate_at(a,gen_random_uuid(),tc,'T11',w,d2)->>'status'<>'ok'
 OR tian_event_activate_at(a,gen_random_uuid(),ta,'T11',w,d2)->>'status'<>'weekly_use_unavailable'
 THEN RAISE EXCEPTION 'weekly caps not shared across teams'; END IF;
 IF (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND quantity=-1 AND item_id LIKE 'farm_tian_gong_t1%')<>4
 OR EXISTS(SELECT 1 FROM hit_log)
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('anon','authenticated') AND has_function_privilege(rolname,'farm_v2_terrace.tian_event_ticket_tier(integer,text,boolean)','EXECUTE'))
 THEN RAISE EXCEPTION 'unexpected effects or public ticket'; END IF;
END $$;
SELECT 'TIAN_EVENT_PASS: 16800 exact rolls, T11 native/manual, T12 native/auto, 3/team, retry, conflict, unique bag debits, no Buzhou or reward rules changed';
