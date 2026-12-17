-- Owner-side T04/T06 adapter. One usage and one debit; no seat charge, marks,
-- treasure draw or individual rank credit. The last square requires the
-- separately attested layer payout path, never a partial settlement.
BEGIN;
CREATE TABLE farm_v2_terrace.native_damage_spell_uses_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 spell text NOT NULL CHECK(spell IN ('T04','T06')),used_at timestamptz NOT NULL CHECK(isfinite(used_at)),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX native_damage_spell_week_cap_v1 ON farm_v2_terrace.native_damage_spell_uses_v1(actor_id,week,spell);
ALTER TABLE farm_v2_terrace.native_damage_spell_uses_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_damage_spell_uses_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_private_damage_spell_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_spell text,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $spell$
DECLARE
 clock_row record; atime timestamptz; target record; expected smallint;
 q jsonb; old jsonb; item text; plan jsonb:='[]'::jsonb; hit int; total_damage int:=0;
 complete_count int; active_count int; used int; left_ int; used_cap int; final_hit boolean; payout_ok boolean;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_spell IS NULL OR p_spell NOT IN('T04','T06')
 OR (p_spell='T04')<>(p_slot IS NOT NULL) OR (p_slot IS NOT NULL AND p_slot<0)
 THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 q:=jsonb_build_object('id',p_spell,'slot',p_slot);
 old:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'damage',q);
 IF old IS NOT NULL THEN RETURN old; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO clock_row FROM farm_v2_terrace.live_clock_v1(atime);
 IF clock_row.week IS DISTINCT FROM p_week OR clock_row.weekly_closed THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT min(layer_no) INTO expected FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
 IF expected IS DISTINCT FROM p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 SELECT count(*) INTO active_count FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer) AND barrier>0;
 complete_count:=0;
 FOR target IN SELECT t.slot,t.barrier
   FROM farm_v2_terrace.live_tiles_v1 t JOIN farm_v2_terrace.sealed_terrain_v1 s ON (s.layer,s.slot)=(t.layer_no,t.slot)
   WHERE (t.week,t.team_id,t.layer_no)=(p_week,p_team,p_layer) AND t.barrier>0 AND s.kind=t.material
    AND (p_spell='T06' OR (t.slot=p_slot AND t.material='rock'))
   ORDER BY random() LIMIT CASE WHEN p_spell='T06' THEN 3 ELSE 1 END FOR UPDATE OF t
 LOOP
  hit:=CASE WHEN p_spell='T04' THEN target.barrier ELSE least(target.barrier,80+floor(random()*41)::int) END;
  left_:=target.barrier-hit;
  total_damage:=total_damage+hit;
  complete_count:=complete_count+CASE WHEN left_=0 THEN 1 ELSE 0 END;
  plan:=plan||jsonb_build_array(jsonb_build_object('slot',target.slot,'damage',hit,'barrier_left',left_,'cleared',left_=0));
 END LOOP;
 IF plan='[]'::jsonb THEN RETURN jsonb_build_object('status',CASE WHEN p_spell='T04' THEN 'rock_required' ELSE 'no_obstacles' END); END IF;
 final_hit:=complete_count=active_count;
 IF final_hit AND to_regprocedure('farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 used_cap:=CASE WHEN p_spell='T04' THEN 3 ELSE 2 END;
 SELECT count(*) INTO used FROM farm_v2_terrace.native_damage_spell_uses_v1
  WHERE (actor_id,week,spell)=(p_actor,p_week,p_spell);
 IF used>=used_cap THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 item:='farm_tian_gong_'||lower(p_spell);
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,atime)
  WHERE user_id=p_actor::text AND item_id=item AND quantity>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_actor::text,item,-1,'farm_v2_terrace_damage_spell',p_key,atime);
 UPDATE farm_v2_terrace.live_tiles_v1 AS t SET barrier=(j->>'barrier_left')::int
 FROM jsonb_array_elements(plan) j WHERE (t.week,t.team_id,t.layer_no)=(p_week,p_team,p_layer)
  AND t.slot=(j->>'slot')::int AND t.barrier=(j->>'barrier_left')::int+(j->>'damage')::int;
 GET DIAGNOSTICS complete_count=ROW_COUNT;
 IF complete_count<>jsonb_array_length(plan) THEN RAISE EXCEPTION 'TERRACE_DAMAGE_TARGET_DRIFT'; END IF;
 IF final_hit THEN
  EXECUTE 'select farm_v2_terrace.settle_native_layer_fruit_v1($1,$2,$3,$4,$5,$6)'
   INTO payout_ok USING p_actor,p_key,p_team,p_week,p_layer,atime;
  IF payout_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_DAMAGE_LAYER_PAYOUT_UNCONFIRMED'; END IF;
 END IF;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 AS s(week,team_id,harmony) VALUES(p_week,p_team,total_damage)
  ON CONFLICT(week,team_id) DO UPDATE SET harmony=s.harmony+excluded.harmony;
 INSERT INTO farm_v2_terrace.native_damage_spell_uses_v1 VALUES(p_actor,p_key,p_week,p_team,p_spell,atime);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'damage',q,
  jsonb_build_object('status','ok','targets',plan,'marks',0));
END $spell$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_damage_spell_v1(uuid,text,uuid,date,smallint,text,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
