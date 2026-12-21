SET search_path=farm_v2_terrace,public;
DO $$
DECLARE w date:='2026-12-14'; t timestamptz:='2026-12-14 08:00+08'; d2 timestamptz:='2026-12-15 05:00+08';
 ta uuid:='43000000-0000-4000-8000-000000000011'; tb uuid:='43000000-0000-4000-8000-000000000012';
 a uuid:='53000000-0000-4000-8000-000000000011'; ar uuid:=gen_random_uuid(); br uuid:=gen_random_uuid();
 expire_id uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid(); event_id uuid:=gen_random_uuid(); x jsonb;
BEGIN
 -- Native fixture positions have already reached the approved layer-13 / 735 terminal state.
 INSERT INTO week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
 SELECT id,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,13,735 FROM unnest(ARRAY[ta,tb]) id;
 INSERT INTO members(team_id,week_key,actor_id,joined_at) SELECT id,w,a,t FROM unnest(ARRAY[ta,tb]) id;
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES(a::text,'{}','{}','{}','{}','{}');
 INSERT INTO layer_clears VALUES(tb,w,12,t); INSERT INTO base_fruit_grants VALUES(tb,w,12,a,100,40,0);
 IF tian_gong_redeem_at(a,gen_random_uuid(),'T11',3,w,t)->>'status'<>'ok'
 OR tian_gong_redeem_at(a,gen_random_uuid(),'T12',1,w,t)->>'status'<>'ok' THEN RAISE EXCEPTION 'native bag seed'; END IF;
 IF tian_event_activate_at(a,ar,ta,'T11',w,t)->>'status'<>'ok' THEN RAISE EXCEPTION 'Buzhou T11 activate'; END IF;
 x:=event_interact_at(ta,a,event_id,'ambient-01',t);
 IF x->>'talisman_id'<>'T11' OR x->>'status' NOT IN('none','pending') OR x ? 'reward'
 OR NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE activation_id=ar AND remaining=0 AND consumed_request=event_id AND expired_at IS NULL)
 THEN RAISE EXCEPTION 'Buzhou T11 did not consume native event %',x; END IF;
 IF tian_event_activate_at(a,br,ta,'T12',w,t)->>'status'<>'ok' THEN RAISE EXCEPTION 'Buzhou T12 activate'; END IF;
 x:=event_interact_at(ta,a,gen_random_uuid(),'ambient-02',t);
 IF x->>'talisman_id'<>'T12' OR x->>'status'<>'pending' OR x->>'tier'='none' OR x ? 'reward'
 THEN RAISE EXCEPTION 'Buzhou T12 did not guarantee a pending native event %',x; END IF;
 IF tian_event_activate_at(a,expire_id,ta,'T11',w,t)->>'status'<>'ok'
 OR tian_event_activate_at(a,other_id,tb,'T11',w,t)->>'status'<>'ok' THEN RAISE EXCEPTION 'scope fixtures'; END IF;
 -- Execute the exact statement the root leave trigger will call. No member trigger in this lane.
 UPDATE members SET active=false WHERE actor_id=a AND team_id=ta AND week_key=w;
 UPDATE tian_event_effects SET remaining=0,expired_at=d2
 WHERE team_id=ta AND week_key=w AND actor_id=a AND remaining>0;
 IF NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE activation_id=expire_id AND remaining=0 AND consumed_request IS NULL AND expired_at=d2)
 OR NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE activation_id=ar AND remaining=0 AND consumed_request=event_id AND expired_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE activation_id=other_id AND remaining=1 AND consumed_request IS NULL AND expired_at IS NULL)
 THEN RAISE EXCEPTION 'termination altered other-team effect or original natural receipt'; END IF;
 IF event_interact_at(ta,a,gen_random_uuid(),'ambient-03',d2)->>'status'<>'not_member' THEN RAISE EXCEPTION 'departed actor could interact'; END IF;
 -- Prove the effect itself remains dead even if the synthetic membership fixture is enabled again.
 UPDATE members SET active=true WHERE actor_id=a AND team_id=ta AND week_key=w;
 x:=event_interact_at(ta,a,gen_random_uuid(),'ambient-04',d2);
 IF x ? 'talisman_id' OR x->>'status' NOT IN('none','pending') THEN RAISE EXCEPTION 'expired effect used %',x; END IF;
 IF NOT EXISTS(SELECT 1 FROM tian_event_effects WHERE activation_id=other_id AND remaining=1)
 OR (SELECT count(*) FROM base_fruit_grants WHERE actor_id=a)<>1 OR EXISTS(SELECT 1 FROM hit_log)
 OR (SELECT count(*) FROM public.farm_v2_consumable_ledger WHERE user_id=a::text AND quantity=-1)<>4
 OR (SELECT sum(quantity) FROM public.farm_v2_consumable_balances WHERE user_id=a::text)<>0
 THEN RAISE EXCEPTION 'refund, rewards, or unrelated effect changed'; END IF;
 BEGIN
  UPDATE tian_event_effects SET expired_at=d2 WHERE activation_id=ar;
  RAISE EXCEPTION 'DOUBLE_TERMINAL_STATE_NOT_REJECTED';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  UPDATE tian_event_effects SET expired_at=d2 WHERE activation_id=other_id;
  RAISE EXCEPTION 'LIVE_WITH_EXPIRED_STATE_NOT_REJECTED';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
SELECT 'TIAN_EVENT_FINAL_PASS: both Buzhou effects invoke native pending/no reward; own-team leave expiry vs natural consumption exclusive, no refund, other-team charge intact';
