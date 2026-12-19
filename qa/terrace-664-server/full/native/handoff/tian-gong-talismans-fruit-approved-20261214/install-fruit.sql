BEGIN;
DO $$BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated()
 OR to_regprocedure('farm_v2_terrace.tian_gong_native_bag(uuid)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='farm_v2_terrace.tian_gong_orders'::regclass
  AND tgname='tian_gong_native_buy' AND tgenabled='O')
 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_NATIVE_PROOF_ONLY'; END IF;
END $$;

CREATE TABLE farm_v2_terrace.tian_gong_fruit_queue(
 team_id uuid NOT NULL, week_key date NOT NULL, layer smallint NOT NULL REFERENCES farm_v2_terrace.layer_rules,
 actor_id uuid NOT NULL, request_id uuid NOT NULL, id text NOT NULL REFERENCES farm_v2_terrace.tian_gong_catalog CHECK(id IN ('T07','T08','T09','T10')),
 queued_at timestamptz NOT NULL CHECK(isfinite(queued_at)), receipt jsonb NOT NULL,
 PRIMARY KEY(team_id,week_key,layer,actor_id), UNIQUE(actor_id,request_id),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members,
 FOREIGN KEY(actor_id,request_id) REFERENCES farm_v2_terrace.tian_gong_usage
);
CREATE INDEX tian_gong_fruit_queue_actor_week ON farm_v2_terrace.tian_gong_fruit_queue(actor_id,week_key);
CREATE TABLE farm_v2_terrace.tian_gong_fruit_receipts(
 team_id uuid NOT NULL, week_key date NOT NULL, layer smallint NOT NULL, actor_id uuid NOT NULL,
 zhu smallint NOT NULL CHECK(zhu>=0), bodhi smallint NOT NULL CHECK(bodhi>=0), creation smallint NOT NULL CHECK(creation>=0),
 receipt jsonb NOT NULL,
 PRIMARY KEY(team_id,week_key,layer,actor_id),
 FOREIGN KEY(team_id,week_key,layer,actor_id) REFERENCES farm_v2_terrace.base_fruit_grants,
 FOREIGN KEY(team_id,week_key,layer,actor_id) REFERENCES farm_v2_terrace.tian_gong_fruit_queue
);
CREATE INDEX tian_gong_fruit_receipts_actor ON farm_v2_terrace.tian_gong_fruit_receipts(actor_id);
CREATE TABLE farm_v2_terrace.tian_gong_fruit_carry(
 actor_id uuid NOT NULL, fruit text NOT NULL CHECK(fruit IN ('zhuguo','putiguo','zaohuaguo')),
 tenths smallint NOT NULL CHECK(tenths BETWEEN 0 AND 9), PRIMARY KEY(actor_id,fruit)
);
ALTER TABLE farm_v2_terrace.tian_gong_fruit_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.tian_gong_fruit_queue,farm_v2_terrace.tian_gong_fruit_receipts,farm_v2_terrace.tian_gong_fruit_carry FROM PUBLIC,anon,authenticated;

CREATE FUNCTION farm_v2_terrace.tian_gong_mixed_fruit(id text,pieces text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE id WHEN 'T07' THEN pieces && ARRAY['01','02','03'] WHEN 'T08' THEN pieces @> ARRAY['01']
  WHEN 'T09' THEN pieces @> ARRAY['02'] WHEN 'T10' THEN pieces @> ARRAY['03'] ELSE false END;
$$;
CREATE FUNCTION farm_v2_terrace.tian_gong_activate_fruit_at(
 p_actor uuid,p_request uuid,p_team uuid,p_layer smallint,p_id text,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE w date; opened boolean; current_layer smallint; prior farm_v2_terrace.tian_gong_fruit_queue%ROWTYPE; r jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12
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
 IF farm_v2_terrace.tian_gong_mixed_fruit(p_id,farm_v2_terrace.display_pieces_at(p_actor,p_at))
 OR EXISTS(SELECT FROM farm_v2_terrace.treasure_display_edits WHERE actor_id=p_actor AND effective_at>p_at)
 THEN RETURN jsonb_build_object('status','mixed_treasure_policy_pending'); END IF;
 -- Cannot attach an old debit-proof receipt to a newly selected layer.
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 r:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_request,p_team,p_id,p_at);
 IF r->>'status' IS DISTINCT FROM 'ok' THEN RETURN r; END IF;
 r:=r||jsonb_build_object('activation','queued','layer',p_layer);
 INSERT INTO farm_v2_terrace.tian_gong_fruit_queue VALUES(p_team,w,p_layer,p_actor,p_request,p_id,p_at,r);
 RETURN r;
END $$;

-- Do not allow a newly displayed, overlapping treasure to turn a pending claim into undefined stacking.
CREATE FUNCTION farm_v2_terrace.tian_gong_guard_fruit_display() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE w date;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_NATIVE_PROOF_ONLY'; END IF;
 IF NEW.piece IS NULL THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||NEW.actor_id::text,0));
 SELECT week_key INTO w FROM farm_v2_terrace.clock_at(NEW.effective_at);
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_fruit_queue q
  LEFT JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  JOIN farm_v2_terrace.members m ON m.team_id=q.team_id AND m.week_key=q.week_key AND m.actor_id=q.actor_id
  WHERE q.actor_id=NEW.actor_id AND q.week_key=w AND m.active
  AND (l.cleared_at IS NULL OR l.cleared_at>NEW.effective_at)
  AND farm_v2_terrace.tian_gong_mixed_fruit(q.id,ARRAY[NEW.piece]))
 THEN RAISE EXCEPTION 'TIAN_GONG_MIXED_TREASURE_POLICY_PENDING'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tian_gong_guard_fruit_display BEFORE INSERT ON farm_v2_terrace.treasure_display_edits
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.tian_gong_guard_fruit_display();

CREATE FUNCTION farm_v2_terrace.tian_gong_dispatch_fruit() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
<<dispatch>>
DECLARE q record; fruit text; amt smallint; credit smallint; old_tenths int; total_tenths int; choices text[]; result jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_NATIVE_PROOF_ONLY'; END IF;
 FOR q IN SELECT pending.*,g.zhu,g.bodhi,g.creation,l.cleared_at
  FROM granted g JOIN farm_v2_terrace.tian_gong_fruit_queue pending USING(team_id,week_key,layer,actor_id)
  JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  WHERE pending.queued_at<=l.cleared_at AND g.zhu+g.bodhi+g.creation>0
  ORDER BY g.actor_id,g.team_id,g.week_key,g.layer
 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||q.actor_id::text,0));
  IF farm_v2_terrace.tian_gong_mixed_fruit(q.id,farm_v2_terrace.display_pieces_at(q.actor_id,q.cleared_at))
  THEN RAISE EXCEPTION 'TIAN_GONG_MIXED_TREASURE_POLICY_PENDING'; END IF;
  IF q.id='T07' THEN
   choices:=array_remove(ARRAY[CASE WHEN q.zhu>0 THEN 'zhuguo' END,CASE WHEN q.bodhi>0 THEN 'putiguo' END,
    CASE WHEN q.creation>0 THEN 'zaohuaguo' END],NULL);
   fruit:=NULL;credit:=0;
   IF random()<0.30 THEN
    fruit:=choices[1+floor(random()*cardinality(choices))::int];
    credit:=CASE fruit WHEN 'zhuguo' THEN q.zhu WHEN 'putiguo' THEN q.bodhi WHEN 'zaohuaguo' THEN q.creation END;
   END IF;
   result:=jsonb_build_object('id',q.id,'outcome',CASE WHEN fruit IS NULL THEN 'no_bonus' ELSE 'doubled' END,
    'fruit',fruit,'bonus',credit);
  ELSE
   fruit:=CASE q.id WHEN 'T08' THEN 'zhuguo' WHEN 'T09' THEN 'putiguo' ELSE 'zaohuaguo' END;
   amt:=CASE fruit WHEN 'zhuguo' THEN q.zhu WHEN 'putiguo' THEN q.bodhi ELSE q.creation END;
   IF amt=0 THEN CONTINUE; END IF;
   SELECT tenths INTO old_tenths FROM farm_v2_terrace.tian_gong_fruit_carry c WHERE c.actor_id=q.actor_id AND c.fruit=dispatch.fruit;
   total_tenths:=coalesce(old_tenths,0)+amt*3;
   credit:=total_tenths/10;
   INSERT INTO farm_v2_terrace.tian_gong_fruit_carry VALUES(q.actor_id,fruit,total_tenths%10)
    ON CONFLICT ON CONSTRAINT tian_gong_fruit_carry_pkey DO UPDATE SET tenths=excluded.tenths;
   result:=jsonb_build_object('id',q.id,'outcome','bonus_accumulated','fruit',fruit,'bonus',credit,'carry_tenths',total_tenths%10);
  END IF;
  INSERT INTO farm_v2_terrace.tian_gong_fruit_receipts VALUES(q.team_id,q.week_key,q.layer,q.actor_id,
   CASE WHEN fruit='zhuguo' THEN credit ELSE 0 END,
   CASE WHEN fruit='putiguo' THEN credit ELSE 0 END,
   CASE WHEN fruit='zaohuaguo' THEN credit ELSE 0 END,result);
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER tian_gong_dispatch_fruit AFTER INSERT ON farm_v2_terrace.base_fruit_grants REFERENCING NEW TABLE AS granted
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.tian_gong_dispatch_fruit();
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_gong_mixed_fruit(text,text[]),
 farm_v2_terrace.tian_gong_activate_fruit_at(uuid,uuid,uuid,smallint,text,timestamptz),
 farm_v2_terrace.tian_gong_guard_fruit_display(),farm_v2_terrace.tian_gong_dispatch_fruit() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION farm_v2_terrace.fruit_shop_balance_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH earned AS (
  SELECT coalesce(sum(r.zhu),0) z,coalesce(sum(r.bodhi),0) b,coalesce(sum(r.creation),0) c
  FROM (
   SELECT b.zhu,b.bodhi,b.creation FROM farm_v2_terrace.base_fruit_grants b JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
   WHERE b.actor_id=p_actor AND l.cleared_at<=p_at
   UNION ALL
   SELECT f.zhu,f.bodhi,f.creation FROM farm_v2_terrace.tian_gong_fruit_receipts f JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
   WHERE f.actor_id=p_actor AND l.cleared_at<=p_at
  ) r
 ), spent AS (
  SELECT coalesce(sum(all_spends.zhu),0) z,coalesce(sum(all_spends.bodhi),0) b,coalesce(sum(all_spends.creation),0) c
  FROM (
   SELECT o.zhu,o.bodhi,o.creation FROM farm_v2_terrace.fruit_shop_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
   UNION ALL
   SELECT o.zhu,o.bodhi,0 FROM farm_v2_terrace.tian_gong_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
  ) all_spends
 )
 SELECT jsonb_build_object('zhuguo',earned.z-spent.z,'putiguo',earned.b-spent.b,'zaohuaguo',earned.c-spent.c)
 FROM earned CROSS JOIN spent;
$$;

COMMIT;
