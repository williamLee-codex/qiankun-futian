SET search_path=farm_v2_terrace,public;
DO $$
DECLARE w date:='2026-12-14'; start_time timestamptz:='2026-12-14 08:00+08'; d2 timestamptz:='2026-12-15 05:00+08';
 next_monday timestamptz:='2026-12-21 08:00+08';
 t uuid:='41000000-0000-4000-8000-000000000041'; u uuid:='41000000-0000-4000-8000-000000000042';
 a uuid:='51000000-0000-4000-8000-000000000041'; b uuid:='51000000-0000-4000-8000-000000000042';
 k uuid:=gen_random_uuid(); op uuid:=gen_random_uuid(); x jsonb; old jsonb; total int;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes)
 SELECT id,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] FROM unnest(ARRAY[t,u]) id;
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT id,w,r.layer,n,'soil' FROM unnest(ARRAY[t,u]) id CROSS JOIN layer_rules r CROSS JOIN LATERAL generate_series(1,r.hits) n;
 PERFORM seal_layout(t,w); PERFORM seal_layout(u,w);
 PERFORM law_join_at(t,a,start_time); PERFORM law_swap_at(t,7,1,a,NULL,start_time); PERFORM law_join_at(t,b,start_time); PERFORM law_join_at(u,a,start_time);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(u,w,12,start_time);
 INSERT INTO base_fruit_grants VALUES(u,w,12,a,100,40,0);
 IF tian_gong_redeem_at(a,gen_random_uuid(),'T01',3,w,start_time)->>'status'<>'ok'
 OR tian_gong_redeem_at(a,gen_random_uuid(),'T03',1,w,start_time)->>'status'<>'ok' THEN RAISE EXCEPTION 'valid proof inventory failed'; END IF;
 PERFORM hit_at(t,a,gen_random_uuid(),1,1,start_time);
 PERFORM hit_at(t,a,gen_random_uuid(),1,2,start_time);
 x:=tian_mark_activate_at(a,op,t,'T01',w,start_time);
 IF x->>'status'<>'ok' OR x->>'native_bag_connected'<>'true' OR x->>'native_owned'<>'2' OR (x->>'remaining')::int<>3 THEN RAISE EXCEPTION 'T01 activation %',x; END IF;
 IF tian_mark_activate_at(a,op,t,'T01',w,start_time)<>x
 OR tian_mark_activate_at(a,op,u,'T01',w,start_time)->>'status'<>'request_conflict'
 OR tian_mark_activate_at(a,gen_random_uuid(),t,'T01',w,start_time)->>'status'<>'active'
 OR tian_mark_activate_at(a,gen_random_uuid(),t,'T03',w,start_time)->>'status'<>'interaction_unconfirmed'
 THEN RAISE EXCEPTION 'idempotency or unapproved overlap'; END IF;
 IF (SELECT count(*) FROM tian_gong_usage WHERE actor_id=a)<>1 THEN RAISE EXCEPTION 'denied activation charged item'; END IF;
 IF hit_at(t,a,gen_random_uuid(),1,2,start_time)->>'status'<>'already_clear' OR
    (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>3 THEN RAISE EXCEPTION 'invalid hit spent an effect'; END IF;
 x:=hit_at(t,a,k,1,3,start_time);
 IF (x->>'marks')::int NOT BETWEEN 3 AND 5 OR hit_at(t,a,k,1,3,start_time)<>x THEN RAISE EXCEPTION 'T01 or hit replay %',x; END IF;
 x:=hit_at(t,a,gen_random_uuid(),1,4,start_time);
 IF x->>'kind'<>'assist' OR x->>'marks'<>'0' OR (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>2
 THEN RAISE EXCEPTION 'assist or retry spent T01 %',x; END IF;
 IF tian_mark_status_at(a,t,start_time)->'effects' IS DISTINCT FROM '[{"id":"T01","name":"天工保底符","remaining":2}]'::jsonb
 OR tian_mark_status_at(b,t,start_time)->'effects' IS DISTINCT FROM '[]'::jsonb
 OR tian_mark_status_at(b,u,start_time)->>'status'<>'not_available'
 THEN RAISE EXCEPTION 'wrong HUD effect scope'; END IF;
 x:=law_swap_at(t,1,7,a,b,start_time);
 IF x->>'status'<>'ok' THEN RAISE EXCEPTION 'seat transfer fixture %',x; END IF;
 -- A's effects have no effect on B or the parallel team; personal effect follows A's team membership.
 PERFORM hit_at(u,a,gen_random_uuid(),1,1,start_time);
 IF (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>2 THEN RAISE EXCEPTION 'cross-team effect spent'; END IF;
 PERFORM hit_at(t,b,gen_random_uuid(),1,5,d2);
 IF (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>2 THEN RAISE EXCEPTION 'new occupant inherited talisman'; END IF;
 INSERT INTO auto_hit_entitlement VALUES(a,start_time);
 INSERT INTO auto_hit_opt_in VALUES(t,a,true);
 x:=auto_hit_run_at(t,a,'2026-12-15','[{"layer":1,"slot":6},{"layer":1,"slot":7}]',d2);
 IF x->>'status'<>'ok' OR (SELECT count(*) FROM jsonb_array_elements(x->'hits') h WHERE (h->>'marks')::int BETWEEN 3 AND 5)<>2 OR
    (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>0
 THEN RAISE EXCEPTION 'T01 manual and auto did not share charges %',x; END IF;
 op:=gen_random_uuid();
 IF tian_mark_activate_at(a,op,t,'T03',w,d2)->>'status'<>'ok' THEN RAISE EXCEPTION 'cannot activate T03 after T01 finishes'; END IF;
 x:=hit_at(t,a,gen_random_uuid(),1,8,d2);
 IF x->>'marks'<>'5' OR (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>0 THEN RAISE EXCEPTION 'T03 did not guarantee exactly five %',x; END IF;
 IF (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t03')<>0
    OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND item_id='farm_tian_gong_t03')<>2
 THEN RAISE EXCEPTION 'T03 not debited in native bag'; END IF;
 op:=gen_random_uuid();
 IF tian_mark_activate_at(a,op,u,'T01',w,d2)->>'status'<>'ok' THEN RAISE EXCEPTION 'second team use should be independent'; END IF;
 INSERT INTO week_runs(team_id,week_key,scenes) VALUES(u,w+7,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO obstacles(team_id,week_key,layer,slot,material) SELECT u,w+7,r.layer,n,'soil' FROM layer_rules r CROSS JOIN LATERAL generate_series(1,r.hits) n;
 PERFORM seal_layout(u,w+7); PERFORM law_join_at(u,a,next_monday);
 x:=hit_at(u,a,gen_random_uuid(),1,1,next_monday);
 IF x->>'status'<>'ok' OR (SELECT remaining FROM tian_mark_effects WHERE actor_id=a AND activation_id=op)<>3 OR
      tian_mark_activate_at(a,gen_random_uuid(),u,'T01',w,next_monday)->>'status'<>'stale_week'
 THEN RAISE EXCEPTION 'effect or stale activation carried to next week'; END IF;
END $$;
SELECT 'TIAN_MARK_PASS: T01 three marked strikes, T03 exactly five, isolated purchases/uses, no replay consumption, no cross-team/inherited/cross-week effect, manual and auto share state';
