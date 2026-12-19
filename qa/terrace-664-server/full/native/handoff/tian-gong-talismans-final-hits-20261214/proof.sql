SET search_path=farm_v2_terrace,public;
BEGIN;
-- Force success only for separately tested 10/30/50% branches in this fixture.
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_damage_roll(p_percent int) RETURNS boolean
LANGUAGE sql VOLATILE STRICT SET search_path='' AS $$ SELECT true $$;
DO $$
DECLARE w date:='2026-12-14'; at1 timestamptz:='2026-12-14 08:00+08'; at2 timestamptz:='2026-12-15 05:00+08';
 t uuid:='41000000-0000-4000-8000-000000000066'; u uuid:='41000000-0000-4000-8000-000000000067'; v uuid:='41000000-0000-4000-8000-000000000068';
 a uuid:='51000000-0000-4000-8000-000000000066';
 k uuid; r jsonb; prev int; j text; mark_used int; assist_used int; assigned int;
BEGIN
 IF tian_damage_chance_at(50,0.5) OR NOT tian_damage_chance_at(50,0.499)
 OR tian_damage_chance_at(30,0.3) OR NOT tian_damage_chance_at(30,0.299)
 OR tian_damage_chance_at(10,0.1) OR NOT tian_damage_chance_at(10,0.099)
 THEN RAISE EXCEPTION 'incorrect boundary odds'; END IF;
 INSERT INTO week_runs(team_id,week_key,scenes)
 SELECT id,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] FROM unnest(ARRAY[t,u,v]) id;
 INSERT INTO obstacles(team_id,week_key,layer,slot,material)
 SELECT id,w,r.layer,n,CASE WHEN r.layer=1 AND n<=4 THEN 'rock' WHEN r.layer=1 AND n<=6 THEN 'root' ELSE 'soil' END
 FROM unnest(ARRAY[t,u,v]) id CROSS JOIN layer_rules r CROSS JOIN LATERAL generate_series(1,CASE WHEN r.layer=1 THEN 10 ELSE r.hits END) n;
 PERFORM seal_layout(t,w); PERFORM seal_layout(u,w); PERFORM seal_layout(v,w);
 PERFORM law_join_at(t,a,at1); PERFORM law_swap_at(t,7,1,a,NULL,at1); PERFORM law_join_at(u,a,at1); PERFORM law_join_at(v,a,at1);
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(u,w,12,at1);
 INSERT INTO base_fruit_grants VALUES(u,w,12,a,200,75,0);
 FOREACH j IN ARRAY ARRAY['T01','T02','T03','T04','T05','T06'] LOOP
  IF tian_gong_redeem_at(a,gen_random_uuid(),j,CASE WHEN j IN('T02','T04','T05','T06') THEN 2 ELSE 1 END,w,at1)->>'status'<>'ok'
  THEN RAISE EXCEPTION 'stock %',j; END IF;
 END LOOP;
 k:=gen_random_uuid();
 IF tian_mark_activate_at(a,k,t,'T01',w,at1)->>'status'<>'ok'
 OR tian_mark_activate_at(a,gen_random_uuid(),t,'T03',w,at1)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'approved T01 and T03 can coexist'; END IF;
 r:=hit_at(t,a,gen_random_uuid(),1,1,at1);
 IF r->>'marks'<>'5'
 OR (SELECT remaining FROM tian_mark_effects WHERE activation_id=k)<>3
 THEN RAISE EXCEPTION 'T03 should leave all T01 charges %',r; END IF;
 r:=hit_at(t,a,gen_random_uuid(),1,1,at1);
 IF (r->>'marks')::int<3 OR (SELECT remaining FROM tian_mark_effects WHERE activation_id=k)<>2
 THEN RAISE EXCEPTION 'T01 not activated after T03: %',r; END IF;

 INSERT INTO treasure_ownership VALUES(a,'05',at2);
 IF set_treasure_at(a,gen_random_uuid(),1,'05',at2)->>'status'<>'ok' THEN RAISE EXCEPTION '鼎 fixture'; END IF;
 IF tian_mark_activate_at(a,gen_random_uuid(),t,'T02',w,at2)->>'status'<>'ok'
 OR tian_mark_activate_at(a,gen_random_uuid(),t,'T05',w,at2)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'T02/T05 activation'; END IF;
 k:=gen_random_uuid();
 r:=hit_at(t,a,k,1,2,at2);
 IF (r->>'primary_damage')::int<>2 OR (r->>'bonus_damage')::int<>1 OR (r->>'damage')::int<>3
 OR (r->>'stamp_remaining')::int<>2 OR (r->>'marks')::int NOT BETWEEN 3 AND 5
 OR (SELECT count(*) FROM hit_log WHERE actor_id=a AND day_key='2026-12-15')<>1
 OR hit_at(t,a,k,1,2,at2)<>r THEN RAISE EXCEPTION 'T02/T05/鼎 composition %',r; END IF;
 r:=hit_at(t,a,gen_random_uuid(),1,7,at2);
 IF (r->>'bonus_damage')::int<>0 OR (r->>'damage')::int<>1 OR (SELECT damage FROM obstacles WHERE team_id=t AND layer=1 AND slot=8)<>0
 THEN RAISE EXCEPTION 'already cleared must not retarget %',r; END IF;
 SELECT stamp_hits,assist_hits INTO mark_used,assist_used FROM law_seat_day WHERE team_id=t AND day_key='2026-12-15' AND seat_no=1;
 k:=gen_random_uuid();
 IF tian_damage_use_at(a,k,t,'T04',w,1,8,at2)->>'status'<>'rock_required'
 OR EXISTS(SELECT 1 FROM tian_gong_usage WHERE request_id=k) THEN RAISE EXCEPTION 'invalid target must not spend'; END IF;
 r:=tian_damage_use_at(a,k,t,'T04',w,1,1,at2);
 IF r->>'status'<>'ok' OR (r->>'damage')::int<>1 OR r->>'marks'<>'0'
 OR tian_damage_use_at(a,k,t,'T04',w,1,1,at2)<>r THEN RAISE EXCEPTION 'T04 break selected rock %',r; END IF;
 k:=gen_random_uuid();
 r:=tian_damage_use_at(a,k,t,'T06',w,1,NULL,at2);
 IF r->>'status'<>'ok' OR (r->>'damage')::int<>3 OR jsonb_array_length(r->'targets')<>3
 OR (SELECT count(DISTINCT e->>'slot') FROM jsonb_array_elements(r->'targets') e)<>3
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(r->'targets') e WHERE e->>'damage'<>'1')
 OR tian_damage_use_at(a,k,t,'T06',w,1,NULL,at2)<>r THEN RAISE EXCEPTION 'T06 distinct damage %',r; END IF;
 IF NOT EXISTS(SELECT 1 FROM law_seat_day WHERE team_id=t AND day_key='2026-12-15' AND seat_no=1 AND stamp_hits=mark_used AND assist_hits=assist_used)
 THEN RAISE EXCEPTION 'direct talismans spend seat quota'; END IF;
 r:=terrace_rank_read_at(a,'team',w,at2);
 IF r->>'status'<>'ok' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'rows') e
    WHERE e->>'team_id'=t::text AND (e->>'score')::int=(SELECT effective_progress FROM week_runs WHERE team_id=t AND week_key=w))
 THEN RAISE EXCEPTION 'rank did not count verified talisman damage %',r; END IF;
 IF EXISTS(SELECT 1 FROM event_interactions WHERE actor_id=a AND team_id=t)
 THEN RAISE EXCEPTION 'bonus hit must never create natural interactions'; END IF;
 UPDATE obstacles SET damage=capacity WHERE team_id=u AND layer=1 AND slot<9;
 UPDATE week_runs SET effective_progress=18 WHERE team_id=u;
 prev:=(SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t06');
 k:=gen_random_uuid();
 r:=tian_damage_use_at(a,k,u,'T06',w,1,NULL,at2);
 IF r->>'status'<>'ok' OR jsonb_array_length(r->'targets')<>2 OR r->>'damage'<>'2' OR r->>'layer_cleared'<>'true'
 OR (SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=a::text AND item_id='farm_tian_gong_t06')<>prev-1
 OR tian_damage_use_at(a,k,u,'T06',w,1,NULL,at2)<>r THEN RAISE EXCEPTION 'less than 3 should attack only existing obstacles %',r; END IF;

 -- The immortal stone does not record effective terrain progress. T02 bonus taps
 -- remain part of one mark action; T05 and direct terrain items may not be used.
 UPDATE week_runs SET layer=13,effective_progress=735 WHERE team_id=v;
 k:=gen_random_uuid();
 IF tian_mark_activate_at(a,k,v,'T05',w,at2)->>'status'<>'buzhou_talisman_unavailable'
 OR EXISTS(SELECT 1 FROM tian_gong_usage WHERE request_id=k) THEN RAISE EXCEPTION 'T05 charged on mountain'; END IF;
 IF tian_damage_use_at(a,k,v,'T04',w,13,1,at2)->>'status'<>'mountain_not_eligible'
 OR tian_damage_use_at(a,k,v,'T06',w,13,NULL,at2)->>'status'<>'mountain_not_eligible'
 OR EXISTS(SELECT 1 FROM tian_gong_usage WHERE request_id=k) THEN RAISE EXCEPTION 'direct terrain talisman charged on mountain'; END IF;
 IF tian_mark_activate_at(a,k,v,'T02',w,at2)->>'status'<>'ok' THEN RAISE EXCEPTION 'T02 should work on Buzhou'; END IF;
 r:=hit_at(v,a,gen_random_uuid(),13,1,at2);
 IF r->>'bonus_strike'<>'true' OR r->>'damage'<>'0' OR r->>'bonus_damage'<>'0'
 OR (r->>'marks')::int NOT BETWEEN 1 AND 5 OR r->>'stamp_remaining'<>'2'
 OR (SELECT remaining FROM tian_mark_effects WHERE activation_id=k)<>2
 OR EXISTS(SELECT 1 FROM tian_damage_history WHERE team_id=v)
 OR EXISTS(SELECT 1 FROM event_interactions WHERE actor_id=a AND team_id=v)
 THEN RAISE EXCEPTION 'T02 Buzhou same stone, no extra quota/marks/progress/event: %',r; END IF;
END $$;
ROLLBACK;
SELECT 'TIAN_DAMAGE_FINAL_PASS: T01/T03 priority; T02 same tile at most one bonus; T05+ding primary max double; T04 chosen rock; T06 distinct damage incl fewer than three, approved Buzhou uses; native replay atomic';
