SET search_path=farm_v2_terrace,public;
BEGIN;
DO $$
DECLARE w date:='2026-12-14'; at1 timestamptz:='2026-12-14 08:00+08'; at2 timestamptz:='2026-12-15 05:00+08';
 t uuid:='41000000-0000-4000-8000-000000001001'; u uuid:='41000000-0000-4000-8000-000000001002';
 a uuid:='51000000-0000-4000-8000-000000001001'; helper uuid; h int; i int; j text; k uuid; r jsonb;
BEGIN
 INSERT INTO week_runs(team_id,week_key,scenes)
 SELECT id,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] FROM unnest(ARRAY[t,u]) id;
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT id,w,p.layer,n,CASE WHEN p.layer=1 AND n=1 THEN 'rock' ELSE 'soil' END
 FROM unnest(ARRAY[t,u]) id CROSS JOIN layer_rules p
 CROSS JOIN LATERAL generate_series(1,CASE WHEN p.layer=1 THEN 18 ELSE p.hits END) n;
 PERFORM seal_layout(t,w);PERFORM seal_layout(u,w);
 PERFORM law_join_at(t,a,at1);PERFORM law_swap_at(t,7,1,a,NULL,at1); PERFORM law_join_at(u,a,at1);
 FOR h IN 1..6 LOOP
   helper:=('61000000-0000-4000-8000-00000000000'||h)::uuid;
   PERFORM law_join_at(t,helper,at1);
   FOR i IN (2+(h-1)*3)..least(18,1+h*3) LOOP
     IF hit_at(t,helper,gen_random_uuid(),1,i,at1)->>'status'<>'ok' THEN RAISE EXCEPTION 'normal starting hit failed'; END IF;
   END LOOP;
 END LOOP;
 IF (SELECT effective_progress FROM week_runs WHERE team_id=t)<>17 THEN RAISE EXCEPTION 'fixture had incorrect clearing'; END IF;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(u,w,12,at1);
 INSERT INTO base_fruit_grants VALUES(u,w,12,a,100,50,0);
 FOREACH j IN ARRAY ARRAY['T01','T03','T04','T08','T12'] LOOP
  r:=tian_gong_redeem_at(a,gen_random_uuid(),j,1,w,at2);
  IF r->>'status'<>'ok' OR r->>'native_bag_connected'<>'true' THEN RAISE EXCEPTION 'native bag unknown % %',j,r; END IF;
 END LOOP;
 IF tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T08',1,NULL,at2)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T12',NULL,NULL,at2)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T01',NULL,NULL,at2)->>'status'<>'ok'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T03',NULL,NULL,at2)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'combined activation failed'; END IF;
 k:=gen_random_uuid();
 r:=tian_gong_approved_effects_at(a,t,w,at2);
 IF r->>'status'<>'ok' OR jsonb_array_length(r->'effects')<>4
 OR tian_gong_approved_effects_at('71000000-0000-4000-8000-000000001099',t,w,at2)->>'status'<>'not_available'
 OR tian_gong_approved_use_at(a,gen_random_uuid(),t,w+7,'T04',1,1,at2)->>'status'<>'stale_week'
 THEN RAISE EXCEPTION 'wrong combined active effects scope %',r; END IF;
 r:=tian_gong_approved_use_at(a,k,t,w,'T04',1,1,at2);
 IF r->>'status'<>'ok' OR r->>'damage'<>'3' OR r->>'layer_cleared'<>'true' OR r->>'marks'<>'0'
 OR tian_gong_approved_use_at(a,k,t,w,'T04',1,1,at2)<>r THEN RAISE EXCEPTION 'bad direct damage %',r; END IF;
 IF (SELECT count(*) FROM base_fruit_grants WHERE actor_id=a AND team_id=t AND layer=1)<>1
 OR (SELECT zhu FROM tian_gong_fruit_receipts WHERE actor_id=a AND team_id=t AND layer=1)<>1
 OR (SELECT twentieths FROM tian_gong_fruit_carry WHERE actor_id=a AND fruit='zhuguo')<>16
 THEN RAISE EXCEPTION 'wrong combined base reward or carry'; END IF;
 k:=gen_random_uuid();r:=event_interact_at(t,a,k,'ambient-01',at2);
 IF r->>'status'<>'pending' OR r->>'talisman_id'<>'T12' OR r ? 'reward' OR event_interact_at(t,a,k,'ambient-01',at2)<>r
 THEN RAISE EXCEPTION 'wrong combined event %',r; END IF;
 k:=gen_random_uuid();r:=hit_at(t,a,k,2,1,at2);
 IF r->>'marks'<>'5' OR hit_at(t,a,k,2,1,at2)<>r OR NOT EXISTS(SELECT 1 FROM tian_mark_effects
   WHERE actor_id=a AND team_id=t AND id='T01' AND remaining=3) THEN RAISE EXCEPTION 'T03 priority lost across scripts %',r; END IF;
 IF (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND quantity=-1)<>5
 THEN RAISE EXCEPTION 'native bag issue duplicated'; END IF;
 r:=tian_gong_approved_effects_at(a,t,w,at2);
 IF jsonb_array_length(r->'effects')<>1 OR r->'effects'->0->>'id'<>'T01' OR r->'effects'->0->>'remaining'<>'3'
 THEN RAISE EXCEPTION 'consumed effects still visible in active HUD %',r; END IF;
 r:=terrace_rank_read_at(a,'team',w,at2);
 IF r->>'status'<>'ok' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'rows') e WHERE e->>'team_id'=t::text AND e->>'score'='21')
 THEN RAISE EXCEPTION 'combined team rank should reflect actual damage %',r; END IF;
END $$;
ROLLBACK;
SELECT 'TIAN_COMBINED_PASS: native bag → direct rock break → same-transaction layer clear and T08 fraction, T12 pending natural event, T03 priority and T01 preserved, team score 21 from 18 ordinary strikes plus three damage, no duplicate inventory/fruit/event';
