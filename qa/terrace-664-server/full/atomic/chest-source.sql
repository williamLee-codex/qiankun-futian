BEGIN;
DO $$ BEGIN
 IF current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR current_database()<>'terrace_chest_qa'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'TERRACE_CHEST_QA_ONLY'; END IF;
END $$;
CREATE SCHEMA terrace_chest;
REVOKE ALL ON SCHEMA terrace_chest FROM PUBLIC;
CREATE TABLE terrace_chest.awards(
 seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL,
 source_id uuid NOT NULL, source_kind text NOT NULL CHECK(source_kind IN ('tap','rank')),
 ordinal smallint NOT NULL CHECK(ordinal>0),
 awarded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 tier text CHECK(tier IN ('F','L','X')),
 reward text, amount int, pool_version int NOT NULL DEFAULT 1 CHECK(pool_version>0),
 PRIMARY KEY(source_kind,source_id,ordinal), UNIQUE(owner_id,id),
 CHECK(source_kind<>'tap' OR ordinal=1),
 CHECK(tier IS NOT NULL OR (source_kind='tap' AND reward IS NULL AND amount IS NULL)),
 CHECK(tier IS NULL OR (reward IS NOT NULL AND amount IS NOT NULL AND amount>0))
);
CREATE INDEX chest_fifo ON terrace_chest.awards(owner_id,tier,seq) WHERE tier IS NOT NULL;
-- Immutable grants are NOT the live Farm bag. The native inventory adapter must
-- replace this write in the same transaction before any runtime exposure.
CREATE TABLE terrace_chest.qa_inventory_grants(
 chest_id uuid PRIMARY KEY, owner_id uuid NOT NULL, reward text NOT NULL,
 amount int NOT NULL CHECK(amount>0),
 FOREIGN KEY(owner_id,chest_id) REFERENCES terrace_chest.awards(owner_id,id)
);
CREATE TABLE terrace_chest.open_receipts(
 owner_id uuid NOT NULL, request_id uuid NOT NULL, tier text NOT NULL, requested int,
 receipt jsonb NOT NULL, PRIMARY KEY(owner_id,request_id)
);
CREATE FUNCTION terrace_chest.immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'TERRACE_CHEST_IMMUTABLE'; END $$;
CREATE TRIGGER lock_awards BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.awards
FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.immutable();
CREATE TRIGGER lock_grants BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.qa_inventory_grants
FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.immutable();
CREATE TRIGGER lock_receipts BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.open_receipts
FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.immutable();

CREATE FUNCTION terrace_chest.tap_tier(p_roll int) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
SELECT CASE WHEN p_roll BETWEEN 0 AND 199 THEN 'F' WHEN p_roll BETWEEN 200 AND 279 THEN 'L'
 WHEN p_roll BETWEEN 280 AND 299 THEN 'X' END
$$;

-- Weights in basis points. Talisman SKU selection uses the existing fixed
-- per-grade SKU groups; uniform within a tier is provisional sampler policy.
CREATE FUNCTION terrace_chest.reward_for(p_tier text,p_roll int,p_amount int,p_sku int)
RETURNS TABLE(item text,qty int) LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 WITH p(t,w,k,lo,hi) AS(VALUES
 ('F',5000,'vermilion_fruit',3,5),('F',2000,'bodhi_fruit',1,2),('F',3000,'talisman',1,1),
 ('L',2000,'vermilion_fruit',6,10),('L',2000,'bodhi_fruit',3,5),('L',1000,'creation_fruit',1,2),
 ('L',3500,'talisman',1,1),('L',1500,'spirit_sand',1,3),
 ('X',1000,'vermilion_fruit',12,20),('X',1500,'bodhi_fruit',6,10),('X',1500,'creation_fruit',3,5),
 ('X',4000,'talisman',1,1),('X',1000,'spirit_sand',4,6),('X',1000,'celestial_jade_marrow',2,3)
 ), ordered AS (
 SELECT *,sum(w) OVER (PARTITION BY t ORDER BY CASE k WHEN 'vermilion_fruit' THEN 1
 WHEN 'bodhi_fruit' THEN 2 WHEN 'creation_fruit' THEN 3 WHEN 'talisman' THEN 4
 WHEN 'spirit_sand' THEN 5 ELSE 6 END) AS upto FROM p
 )
 SELECT CASE WHEN k<>'talisman' THEN k ELSE
 (CASE t WHEN 'F' THEN ARRAY['T01','T03','T04','T08'] WHEN 'L' THEN ARRAY['T02','T05','T06','T09']
 ELSE ARRAY['T07','T10','T11','T12'] END)[p_sku+1] END,
 lo+floor((hi-lo+1)*p_amount::numeric/10000)::int
 FROM ordered WHERE t=p_tier AND p_roll>=upto-w AND p_roll<upto
 AND p_amount BETWEEN 0 AND 9999 AND p_sku BETWEEN 0 AND 3
$$;

-- Private transition invoked by trusted effective-tap hook or settled ranking
-- payout adapter. The hook supplies one stable source id, not a client id.
-- Inputs carrying RNG are for QA use only. Misses are also permanently stored.
CREATE FUNCTION terrace_chest.award_seeded(
 p_owner uuid,p_source uuid,p_kind text,p_ordinal smallint,p_rank_tier text,
 p_roll int,p_reward_roll int,p_qty_roll int,p_sku_roll int
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE a terrace_chest.awards%rowtype; chosen text; picked record;
BEGIN
 IF p_owner IS NULL OR p_source IS NULL OR p_kind IS NULL OR p_ordinal IS NULL
 OR NOT coalesce(((p_kind='tap' AND p_ordinal=1 AND p_rank_tier IS NULL AND p_roll BETWEEN 0 AND 9999)
 OR (p_kind='rank' AND p_ordinal>0 AND p_rank_tier IS NOT NULL AND p_rank_tier IN ('F','L','X'))),false)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-chest/source/'||p_kind||'/'||p_source,0));
 SELECT * INTO a FROM terrace_chest.awards WHERE (source_kind,source_id,ordinal)=(p_kind,p_source,p_ordinal);
 IF FOUND THEN
  IF a.owner_id<>p_owner OR (p_kind='rank' AND a.tier IS DISTINCT FROM p_rank_tier)
  THEN RETURN jsonb_build_object('status','source_conflict'); END IF;
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('terrace-chest/owner/'||p_owner,0));
  chosen:=CASE WHEN p_kind='tap' THEN terrace_chest.tap_tier(p_roll) ELSE p_rank_tier END;
  IF chosen IS NOT NULL THEN
   SELECT * INTO STRICT picked FROM terrace_chest.reward_for(chosen,p_reward_roll,p_qty_roll,p_sku_roll);
  ELSE SELECT NULL::text AS item,NULL::int AS qty INTO picked; END IF;
  INSERT INTO terrace_chest.awards(owner_id,source_id,source_kind,ordinal,tier,reward,amount)
  VALUES(p_owner,p_source,p_kind,p_ordinal,chosen,picked.item,picked.qty) RETURNING * INTO a;
 END IF;
 IF a.tier IS NULL THEN RETURN jsonb_build_object('status','no_drop'); END IF;
 RETURN jsonb_build_object('status','awarded','tier',a.tier,'chest_id',a.id);
END $$;

-- Trusted adapter only; untrusted client must not assert tap eligibility,
-- tap type, owner, rank payout, or random sources.
CREATE FUNCTION terrace_chest.record_effective_tap(p_owner uuid,p_tap uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT terrace_chest.award_seeded(p_owner,p_tap,'tap',1::smallint,NULL,
 floor(random()*10000)::int,floor(random()*10000)::int,floor(random()*10000)::int,floor(random()*4)::int)
$$;
CREATE FUNCTION terrace_chest.record_rank_chest(p_owner uuid,p_payout uuid,p_ordinal smallint,p_tier text)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT terrace_chest.award_seeded(p_owner,p_payout,'rank',p_ordinal,p_tier,
 floor(random()*10000)::int,floor(random()*10000)::int,floor(random()*10000)::int,floor(random()*4)::int)
$$;
CREATE FUNCTION terrace_chest.bag_summary(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
SELECT coalesce(jsonb_object_agg(tier,qty),'{}'::jsonb) FROM (
 SELECT a.tier,count(*) qty FROM terrace_chest.awards a
 WHERE a.owner_id=p_owner AND a.tier IS NOT NULL
 AND NOT EXISTS(SELECT FROM terrace_chest.qa_inventory_grants g WHERE g.chest_id=a.id)
 GROUP BY a.tier
) s
$$;
-- Null p_count means all boxes of the selected tier. No user-facing cap.
CREATE FUNCTION terrace_chest.open_fifo(p_owner uuid,p_request uuid,p_tier text,p_count int)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE previous terrace_chest.open_receipts%rowtype; result jsonb;
BEGIN
 IF p_owner IS NULL OR p_request IS NULL OR p_tier IS NULL OR p_tier NOT IN ('F','L','X') OR p_count<=0
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-chest/owner/'||p_owner,0));
 SELECT * INTO previous FROM terrace_chest.open_receipts WHERE owner_id=p_owner AND request_id=p_request;
 IF FOUND THEN
  IF previous.tier IS DISTINCT FROM p_tier OR previous.requested IS DISTINCT FROM p_count
  THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN previous.receipt;
 END IF;
 WITH todo AS MATERIALIZED (
  SELECT a.id,a.seq,a.reward,a.amount FROM terrace_chest.awards a
  WHERE a.owner_id=p_owner AND a.tier=p_tier
  AND NOT EXISTS(SELECT FROM terrace_chest.qa_inventory_grants g WHERE g.chest_id=a.id)
  ORDER BY a.seq LIMIT p_count
 ), grant_rows AS (
  INSERT INTO terrace_chest.qa_inventory_grants(chest_id,owner_id,reward,amount)
  SELECT id,p_owner,reward,amount FROM todo
  RETURNING chest_id,reward,amount
 ), totals AS (SELECT reward,sum(amount) qty FROM grant_rows GROUP BY reward)
 SELECT jsonb_build_object('status','opened','items',
 coalesce((SELECT jsonb_agg(jsonb_build_object('chest_id',g.chest_id,'reward',g.reward,'amount',g.amount) ORDER BY t.seq)
 FROM grant_rows g JOIN todo t ON t.id=g.chest_id),'[]'::jsonb),
 'totals',coalesce((SELECT jsonb_object_agg(reward,qty) FROM totals),'{}'::jsonb)) INTO result;
 INSERT INTO terrace_chest.open_receipts VALUES (p_owner,p_request,p_tier,p_count,result);
 RETURN result;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA terrace_chest FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_chest FROM PUBLIC;
COMMIT;
