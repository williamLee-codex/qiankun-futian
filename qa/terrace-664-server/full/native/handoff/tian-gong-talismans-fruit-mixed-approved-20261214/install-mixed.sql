BEGIN;
DO $$
DECLARE ref_name text; checks int;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() OR to_regclass('farm_v2_terrace.tian_gong_fruit_carry') IS NULL
 OR to_regprocedure('farm_v2_terrace.tian_gong_native_bag(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_PROOF_ONLY'; END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='farm_v2_terrace.base_fruit_grants'::regclass
  AND tgname='tian_gong_dispatch_fruit' AND tgenabled='O')
 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_UNKNOWN_OVERLAY'; END IF;
 SELECT min(conname),count(*) INTO ref_name,checks FROM pg_constraint
 WHERE contype='f' AND conrelid='farm_v2_terrace.tian_gong_fruit_receipts'::regclass
  AND confrelid='farm_v2_terrace.tian_gong_fruit_queue'::regclass;
 IF checks<>1 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_UNKNOWN_OVERLAY'; END IF;
 EXECUTE format('ALTER TABLE farm_v2_terrace.tian_gong_fruit_receipts DROP CONSTRAINT %I',ref_name);
END $$;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry DROP CONSTRAINT tian_gong_fruit_carry_tenths_check;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry RENAME COLUMN tenths TO twentieths;
UPDATE farm_v2_terrace.tian_gong_fruit_carry SET twentieths=twentieths*2;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry ADD CHECK(twentieths BETWEEN 0 AND 19);
ALTER TABLE farm_v2_terrace.tian_gong_fruit_queue ADD COLUMN expired_at timestamptz
 CHECK(expired_at IS NULL OR (isfinite(expired_at) AND expired_at>=queued_at));
DROP TRIGGER tian_gong_guard_fruit_display ON farm_v2_terrace.treasure_display_edits;
DROP FUNCTION farm_v2_terrace.tian_gong_guard_fruit_display();
DROP FUNCTION farm_v2_terrace.tian_gong_mixed_fruit(text,text[]);
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_gong_activate_fruit_at(
 p_actor uuid,p_request uuid,p_team uuid,p_layer smallint,p_id text,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE w date; opened boolean; current_layer smallint; prior farm_v2_terrace.tian_gong_fruit_queue%ROWTYPE; r jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13
 OR p_id IS NULL OR p_id NOT IN ('T07','T08','T09','T10') OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT c.week_key,c.opens INTO w,opened FROM farm_v2_terrace.clock_at(p_at) c;
 SELECT layer INTO current_layer FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=w AND sealed FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.tian_gong_fruit_queue WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF prior.team_id=p_team AND prior.layer=p_layer AND prior.id=p_id THEN RETURN prior.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF NOT opened THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF current_layer=13 THEN RETURN jsonb_build_object('status','buzhou_talisman_unavailable'); END IF;
 IF current_layer IS DISTINCT FROM p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=w AND actor_id=p_actor AND active AND joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.layer_clears WHERE team_id=p_team AND week_key=w AND layer=p_layer)
 THEN RETURN jsonb_build_object('status','already_cleared'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_queue WHERE actor_id=p_actor AND team_id=p_team AND week_key=w AND layer=p_layer)
 THEN RETURN jsonb_build_object('status','layer_talisman_already_queued'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.layer_rules WHERE layer=p_layer AND CASE p_id
  WHEN 'T07' THEN zhu+bodhi+creation>0 WHEN 'T08' THEN zhu>0 WHEN 'T09' THEN bodhi>0 WHEN 'T10' THEN creation>0 END)
 THEN RETURN jsonb_build_object('status','no_eligible_fruit'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.treasure_display_edits WHERE actor_id=p_actor AND effective_at>p_at)
 THEN RETURN jsonb_build_object('status','stale_time'); END IF;
 -- Cannot attach an old debit-proof receipt to a newly selected layer.
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 r:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_request,p_team,p_id,p_at);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RETURN r; END IF;
 r:=r||jsonb_build_object('activation','queued','layer',p_layer);
 INSERT INTO farm_v2_terrace.tian_gong_fruit_queue(team_id,week_key,layer,actor_id,request_id,id,queued_at,receipt) VALUES(p_team,w,p_layer,p_actor,p_request,p_id,p_at,r);
 RETURN r;
END $$;

-- Single receipt for all eligible bonuses on the immutable baseline grant.
-- T07 can duplicate a baseline amount, never treasure output or previously accumulated carry.
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_gong_dispatch_fruit() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
<<dispatch>>
DECLARE g0 record; tag text; chosen text; fruit text; amt integer; i int; plus_units int; remainder_before int; charge_units int;
 names text[]:=ARRAY['zhuguo','putiguo','zaohuaguo']; pieces text[]; choices text[]; amounts int[]; credits int[];
 fruit_boost text[]:=ARRAY['01','02','03']; same_fruit_tag text[]:=ARRAY['T08','T09','T10'];
 trail jsonb; t07_bonus integer; treasure_units integer; talisman_units integer;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_PROOF_ONLY'; END IF;
 FOR g0 IN SELECT g.*,l.cleared_at
  FROM granted g JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  WHERE g.zhu+g.bodhi+g.creation>0 ORDER BY g.actor_id,g.team_id,g.week_key,g.layer
 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||g0.actor_id::text,0));
  SELECT q.id INTO tag FROM farm_v2_terrace.tian_gong_fruit_queue q
   WHERE q.team_id=g0.team_id AND q.week_key=g0.week_key AND q.layer=g0.layer AND q.actor_id=g0.actor_id
   AND q.queued_at<=g0.cleared_at AND q.expired_at IS NULL;
  pieces:=farm_v2_terrace.display_pieces_at(g0.actor_id,g0.cleared_at);
  IF tag IS NULL AND NOT(pieces && fruit_boost) THEN CONTINUE; END IF;
  amounts:=ARRAY[g0.zhu,g0.bodhi,g0.creation]; credits:=ARRAY[0,0,0];chosen:=NULL;trail:='{}'::jsonb;
  IF tag='T07' AND random()<0.30 THEN
   choices:=array_remove(ARRAY[CASE WHEN g0.zhu>0 THEN names[1] END,CASE WHEN g0.bodhi>0 THEN names[2] END,
    CASE WHEN g0.creation>0 THEN names[3] END],NULL);
   chosen:=choices[1+floor(random()*cardinality(choices))::int];
  END IF;
  FOR i IN 1..3 LOOP
   amt:=amounts[i]; fruit:=names[i];
   IF amt<=0 THEN CONTINUE; END IF;
   t07_bonus:=CASE WHEN chosen=fruit THEN amt ELSE 0 END;
   treasure_units:=CASE WHEN pieces @> ARRAY[fruit_boost[i]] THEN amt ELSE 0 END;
   talisman_units:=CASE WHEN tag=same_fruit_tag[i] THEN amt*6 ELSE 0 END;
   plus_units:=treasure_units+talisman_units;
   credits[i]:=t07_bonus;
   IF plus_units>0 THEN
    SELECT c.twentieths INTO remainder_before FROM farm_v2_terrace.tian_gong_fruit_carry c WHERE c.actor_id=g0.actor_id AND c.fruit=dispatch.fruit;
    charge_units:=plus_units+coalesce(remainder_before,0);
    credits[i]:=credits[i]+charge_units/20;
    INSERT INTO farm_v2_terrace.tian_gong_fruit_carry VALUES(g0.actor_id,fruit,charge_units%20)
     ON CONFLICT ON CONSTRAINT tian_gong_fruit_carry_pkey DO UPDATE SET twentieths=excluded.twentieths;
   END IF;
   IF plus_units>0 OR t07_bonus>0 THEN
    trail:=trail||jsonb_build_object(fruit,jsonb_build_object('base',amt,'bonus',credits[i],'t07_base_only',t07_bonus,
     'treasure_twentieths',treasure_units,'talisman_twentieths',talisman_units,
     'carry_twentieths',CASE WHEN plus_units>0 THEN charge_units%20 ELSE NULL END));
   END IF;
  END LOOP;
  IF tag IS NULL AND trail='{}'::jsonb THEN CONTINUE; END IF;
  INSERT INTO farm_v2_terrace.tian_gong_fruit_receipts VALUES(g0.team_id,g0.week_key,g0.layer,g0.actor_id,
   credits[1],credits[2],credits[3],jsonb_build_object('id',tag,
    'outcome',CASE WHEN tag='T07' AND chosen IS NOT NULL THEN 'doubled_base_only'
     WHEN tag='T07' THEN 'no_t07_bonus'
     WHEN tag IS NULL THEN 'treasure_only' ELSE 'bonus_accumulated' END,
    't07_choice',chosen,'breakdown',trail));
 END LOOP;
 RETURN NULL;
END $$;

COMMIT;
