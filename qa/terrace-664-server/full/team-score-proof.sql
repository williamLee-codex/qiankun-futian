\set ON_ERROR_STOP on
-- All fixtures are synthetic; hardcoded IDs allow independent TCP race checks.
CREATE FUNCTION terrace_tap_qa.team_proof_fixture(t uuid,a uuid,w date,at1 timestamptz,new_board boolean) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO auth.users VALUES(a) ON CONFLICT DO NOTHING;
 INSERT INTO core.users(id,auth_user_id) VALUES(a,a) ON CONFLICT DO NOTHING;
 INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES(a::text,at1,'{}','{}','{}','{"owned":[]}','{}') ON CONFLICT DO NOTHING;
 INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active)
 SELECT a::text,i,'EMPTY',false FROM generate_series(1,6) i ON CONFLICT DO NOTHING;
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,l.layer,s,CASE WHEN l.layer=1 AND s=4 THEN 'rock' ELSE 'soil' END
 FROM farm_v2_terrace.layer_rules l CROSS JOIN LATERAL generate_series(1,l.hits-CASE WHEN l.layer=1 THEN 2 ELSE 0 END) s;
 PERFORM farm_v2_terrace.seal_layout(t,w);
 IF farm_v2_terrace.law_join_at(t,a,at1)<>'ok' OR farm_v2_terrace.law_swap_at(t,1,7,NULL,a,at1)->>'status'<>'ok'
 THEN RAISE EXCEPTION 'TEAM_FIXTURE_JOIN'; END IF;
 IF NOT new_board THEN RETURN; END IF;
 PERFORM terrace_spirit_qa.import_layout(t,w,(SELECT jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/3,'col_no',mod(slot-1,3),'water_edge',slot<=3))
 FROM farm_v2_terrace.obstacles WHERE team_id=t AND week_key=w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready' THEN RAISE EXCEPTION 'TEAM_FIXTURE_ARM'; END IF;
END $$;
BEGIN;
CREATE OR REPLACE FUNCTION farm_v2_terrace.event_tier_for_ticket(p_ticket integer,p_wheel boolean) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT 'initial'::text $$;
CREATE OR REPLACE FUNCTION terrace_tap_qa.damage_effect_draw(p_kind text) RETURNS numeric LANGUAGE sql VOLATILE STRICT SET search_path='' AS $$ SELECT 0::numeric $$;
DO $proof$
DECLARE
 w date:='2027-03-01'; oldw date:='2027-02-22'; at1 timestamptz:='2027-03-01 08:01+08'; at2 timestamptz:='2027-03-01 08:02+08';
 cutoff timestamptz:='2027-03-08 05:00+08'; oldstart timestamptz:='2027-02-22 08:01+08'; oldcutoff timestamptz:='2027-03-01 05:00+08';
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); t uuid:=gen_random_uuid();
 t2 uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); bad uuid:=gen_random_uuid(); chest uuid:=gen_random_uuid(); oldkey uuid:=gen_random_uuid();
 r jsonb; before jsonb; last_seen jsonb; old_frozen jsonb; points int;
BEGIN
 PERFORM terrace_tap_qa.team_proof_fixture(legacy,c,oldw,oldstart,false);
 r:=farm_v2_terrace.hit_at(legacy,c,oldkey,1,1,oldstart);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'OLD_HIT:%',r; END IF;
 r:=farm_v2_terrace.terrace_rank_settle_at(oldw,oldcutoff);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'OLD_SETTLEMENT:%',r; END IF;
 SELECT frozen_basis INTO old_frozen FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=oldw;

 PERFORM terrace_tap_qa.team_proof_fixture(t,a,w,at1,true);
 PERFORM terrace_tap_qa.team_proof_fixture(t2,b,w,at1,true);
 -- Core expected red: candidate board is in mode but is not routed by reader before implementation.
 r:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,at1);
 IF r->>'mode' IS DISTINCT FROM 'spirit_effective_damage_test' THEN RAISE EXCEPTION 'TEAM_SPIRIT_MODE_MISSING:%',r; END IF;
 IF jsonb_array_length(r->'rows') IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'TEAM_INITIAL_ROWS:%',r; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,1,'manual',at1);
 IF r->>'dealt' IS DISTINCT FROM '30' THEN RAISE EXCEPTION 'TEAM_PRIMARY:%',r; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t2,w,b,gen_random_uuid(),1,1,'manual',at2);
 IF r->>'dealt' IS DISTINCT FROM '30' THEN RAISE EXCEPTION 'TEAM_SECOND_TEAM:%',r; END IF;
 r:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,at2);
 IF r->'rows'->0->>'team_id' IS DISTINCT FROM t::text OR r->'rows'->0->>'score' IS DISTINCT FROM '30'
 OR r->'rows'->1->>'place' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'TEAM_TIE_EARLIER:%',r; END IF;
 -- Native treasure bonus applies to one primary tap only and does not copy marks.
 INSERT INTO farm_v2_terrace.treasure_ownership VALUES(a,'05',at2);
 IF farm_v2_terrace.set_treasure_at(a,gen_random_uuid(),1,'05',at2)->>'status'<>'ok' THEN RAISE EXCEPTION 'DING_PLACE'; END IF;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,2,'manual',at2);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'dealt' IS DISTINCT FROM '60' THEN RAISE EXCEPTION 'TEAM_DING_HIT:%',r; END IF;
 points:=30+(r->>'dealt')::int;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,3,'manual',at2);
 points:=points+(r->>'dealt')::int;
 r:=terrace_tap_qa.perform_authoritative_power(t,w,a,gen_random_uuid(),1,3,'manual',at2);
 IF r->>'kind' IS DISTINCT FROM 'assist' OR r->>'personal_points' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'TEAM_ASSIST:%',r; END IF;
 points:=points+(r->>'dealt')::int;
 PERFORM terrace_chest.award_seeded(a,chest,'rank',1::smallint,'F',0,7000,0,2);
 PERFORM terrace_tap_qa.open_into_farm(a,gen_random_uuid(),'F',10);
 r:=farm_v2_terrace.tian_gong_approved_use_at(a,gen_random_uuid(),t,w,'T04',1,4,at2);
 IF r->>'team_points' IS DISTINCT FROM '400' THEN RAISE EXCEPTION 'TEAM_SPELL:%',r; END IF;
 points:=points+400;
 INSERT INTO terrace_tap_qa.event_damage_mapping VALUES('ambient-01','initial','clear_1');
 r:=farm_v2_terrace.event_apply_at(t,a,gen_random_uuid(),'ambient-01','manual',at2);
 IF r->'obstacle_effect'->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'TEAM_EVENT:%',r; END IF;
 points:=points+(r->'obstacle_effect'->>'team_points')::int;
 r:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,at2);
 IF r->'rows'->0->>'score' IS DISTINCT FROM points::text OR r->'mine'->0->>'team_id' IS DISTINCT FROM t::text
 OR r->'rows'->0->>'reward' IS NOT NULL OR r->'rows'->0->>'test_threshold_met' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'TEAM_TOTAL:% expected %',r,points; END IF;
 r:=farm_v2_terrace.terrace_rank_read_at(a,'personal',w,at2);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(r->'rows') x WHERE x->>'player_id'=a::text AND (x->>'score')::int BETWEEN 3 AND 15)
 THEN RAISE EXCEPTION 'TEAM_TIAN_GONG_UNCHANGED:%',r; END IF;
 PERFORM terrace_tap_qa.team_proof_fixture(bad,gen_random_uuid(),w,at2,false);
 r:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,at2);
 IF r->>'status' IS DISTINCT FROM 'coverage_missing' THEN RAISE EXCEPTION 'TEAM_MIXED_SCORES:%',r; END IF;
 UPDATE farm_v2_terrace.week_runs SET sealed=false WHERE team_id=bad AND week_key=w;
 r:=farm_v2_terrace.terrace_rank_settle_at(w,cutoff-interval '1 second');
 IF r->>'status' IS DISTINCT FROM 'not_due' THEN RAISE EXCEPTION 'TEAM_EARLY:%',r; END IF;
 r:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,cutoff);
 IF r->>'status' IS DISTINCT FROM 'pending_settlement' THEN RAISE EXCEPTION 'TEAM_PENDING:%',r; END IF;
 r:=farm_v2_terrace.terrace_rank_settle_at(w,cutoff);
 IF r->>'status' IS DISTINCT FROM 'ok' OR r->>'mode' IS DISTINCT FROM 'spirit_effective_damage_test'
 OR r->>'reward' IS NOT NULL THEN RAISE EXCEPTION 'TEAM_SETTLE:%',r; END IF;
 last_seen:=farm_v2_terrace.terrace_rank_read_at(a,'team',w,cutoff);
 IF last_seen->'rows'->0->>'score' IS DISTINCT FROM points::text OR last_seen->>'settled' IS DISTINCT FROM 'true'
 OR farm_v2_terrace.terrace_rank_read_at(a,'team',w,cutoff+interval '1 day') IS DISTINCT FROM last_seen
 OR farm_v2_terrace.terrace_rank_settle_at(w,cutoff+interval '1 day') IS DISTINCT FROM r
 OR (SELECT frozen_basis FROM farm_v2_terrace.rank_week_snapshots WHERE week_key=oldw) IS DISTINCT FROM old_frozen
 OR farm_v2_terrace.terrace_rank_read_at(c,'team',oldw,oldcutoff)->>'mode' IS DISTINCT FROM 'confirmed_base_only'
 THEN RAISE EXCEPTION 'TEAM_FROZEN_OR_LEGACY:%',last_seen; END IF;
 BEGIN
  UPDATE farm_v2_terrace.rank_week_snapshots SET frozen_basis='{}'::jsonb WHERE week_key=w;
  RAISE EXCEPTION 'TEAM_SNAPSHOT_NOT_PROTECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_TEAM_FROZEN' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS team native hit, assist, spell, event and treasure bonus; earlier tie break; no mixed totals; 05:00 settlement; legacy preserved';
END $proof$;
ROLLBACK;
