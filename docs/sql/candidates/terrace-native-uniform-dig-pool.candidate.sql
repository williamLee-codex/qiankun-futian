-- Existing sealed draw policy extension. Default disabled; no retroactive edit.
-- Authorization: Sentinel_da997b8de3f88191aa2d1b419532f124, 2026-12-21 17:42:57 Asia/Taipei.
-- SHA-256 of compact authorization ID, timestamp, uniform mode and exact tier/SKU list.
BEGIN;
INSERT INTO farm_v2_terrace_sealed_private.talisman_pool_policy_v1(version,authorization_sha256,enabled)
VALUES(20261221,'f911c2256ed1a6ee250c5394300fac3f5005d96e70d5fa08aa92c10ea22d9785',false);

CREATE FUNCTION farm_v2_terrace_sealed_private.uniform_talisman_skus_v1(p_tier text)
RETURNS text[] LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $catalog$
 SELECT CASE p_tier WHEN 'F' THEN ARRAY['T01','T03','T04','T08']
  WHEN 'L' THEN ARRAY['T02','T05','T06','T09','T11']
  WHEN 'X' THEN ARRAY['T07','T10','T12'] END
$catalog$;

-- One uniformly random UUID byte, rejection-sampled to a multiple of N.
-- Modulo on all 256 outcomes would bias the tiers with 3 or 5 SKUs.
CREATE FUNCTION farm_v2_terrace_sealed_private.uniform_talisman_index_v1(p_byte integer,p_n integer)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $index$
 SELECT CASE WHEN p_n IN (3,4,5) AND p_byte BETWEEN 0 AND 255 AND p_byte<256-mod(256,p_n)
 THEN 1+mod(p_byte,p_n) END
$index$;

CREATE OR REPLACE FUNCTION farm_v2_terrace_sealed_private.require_dig_pool_v1() RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $ready$
DECLARE v integer;
BEGIN
 -- Policy and its weights cannot change while a transaction draws.
 LOCK TABLE farm_v2_terrace_sealed_private.talisman_pool_policy_v1 IN SHARE MODE;
 LOCK TABLE farm_v2_terrace_sealed_private.talisman_pool_weight_v1 IN SHARE MODE;
 SELECT version INTO v FROM farm_v2_terrace_sealed_private.talisman_pool_policy_v1 WHERE enabled;
 IF v=20261221 THEN
  IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.talisman_pool_policy_v1
       WHERE version=v AND authorization_sha256='f911c2256ed1a6ee250c5394300fac3f5005d96e70d5fa08aa92c10ea22d9785')
  OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.talisman_pool_weight_v1 WHERE version=v)
  OR EXISTS(SELECT FROM (VALUES ('F'),('L'),('X')) t(tier)
       CROSS JOIN LATERAL unnest(farm_v2_terrace_sealed_private.uniform_talisman_skus_v1(t.tier)) s(sku)
       WHERE terrace_chest.approved_award_v1(t.tier,s.sku,1) IS DISTINCT FROM true)
  THEN RAISE EXCEPTION 'TERRACE_TALISMAN_POOL_POLICY_REQUIRED'; END IF;
  RETURN v;
 END IF;
 IF v IS NULL OR EXISTS (
  SELECT FROM (VALUES('F',4),('L',5),('X',3)) expected(tier,n) LEFT JOIN LATERAL
   (SELECT sum(basis_points) total,count(*) n FROM farm_v2_terrace_sealed_private.talisman_pool_weight_v1 w
    WHERE w.version=v AND w.tier=expected.tier) actual ON true
  WHERE actual.total IS DISTINCT FROM 10000::bigint OR actual.n<>expected.n
 ) THEN RAISE EXCEPTION 'TERRACE_TALISMAN_POOL_POLICY_REQUIRED'; END IF;
 RETURN v;
END $ready$;

CREATE OR REPLACE FUNCTION farm_v2_terrace_sealed_private.draw_dig_reward_v1(p_tier text)
RETURNS TABLE(reward text,amount integer,pool_version integer) LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $draw$
DECLARE v integer; key text; qty int; sku_roll int; picks text[]; idx integer;
BEGIN
 IF p_tier IS NULL OR p_tier NOT IN ('F','L','X') THEN RAISE EXCEPTION 'TERRACE_DROPPED_TIER_REQUIRED'; END IF;
 v:=farm_v2_terrace_sealed_private.require_dig_pool_v1();
 SELECT d.item,d.qty INTO STRICT key,qty FROM farm_v2_terrace_sealed_private.dig_reward_category(
  p_tier,floor(random()*10000)::int,floor(random()*10000)::int) d;
 IF key='talisman' AND v=20261221 THEN
  picks:=farm_v2_terrace_sealed_private.uniform_talisman_skus_v1(p_tier);
  LOOP
   idx:=farm_v2_terrace_sealed_private.uniform_talisman_index_v1(
    get_byte(decode(substr(gen_random_uuid()::text,1,2),'hex'),0),cardinality(picks));
   EXIT WHEN idx IS NOT NULL;
  END LOOP;
  key:=picks[idx];
 ELSIF key='talisman' THEN
  sku_roll:=floor(random()*10000)::int;
  SELECT b.sku INTO STRICT key FROM (
   SELECT w.sku,w.basis_points,sum(w.basis_points) OVER(ORDER BY w.sku) high
   FROM farm_v2_terrace_sealed_private.talisman_pool_weight_v1 w WHERE w.version=v AND w.tier=p_tier
  ) b WHERE sku_roll>=b.high-b.basis_points AND sku_roll<b.high;
 END IF;
 IF NOT coalesce(terrace_chest.approved_award_v1(p_tier,key,qty),false)
 THEN RAISE EXCEPTION 'TERRACE_DIG_POLICY_RECEIPT_INVALID'; END IF;
 RETURN QUERY SELECT key,qty,v;
END $draw$;
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.uniform_talisman_index_v1(integer,integer),
 farm_v2_terrace_sealed_private.uniform_talisman_skus_v1(text),
 farm_v2_terrace_sealed_private.require_dig_pool_v1(),
 farm_v2_terrace_sealed_private.draw_dig_reward_v1(text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
