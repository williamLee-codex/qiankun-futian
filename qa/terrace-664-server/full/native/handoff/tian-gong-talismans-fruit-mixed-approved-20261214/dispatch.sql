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
