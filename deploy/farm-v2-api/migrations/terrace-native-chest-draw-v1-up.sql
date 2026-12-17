-- Use the previously reviewed tier/category rules. A per-talisman weighting
-- is not assumed to be uniform. Until an approved policy is installed in this
-- owner-only table, no tap or ranking can draw from the pool.
BEGIN;
CREATE TABLE farm_v2_terrace_sealed_private.talisman_pool_policy_v1(
 version integer PRIMARY KEY CHECK(version>0), authorization_sha256 text NOT NULL CHECK(authorization_sha256 ~ '^[a-f0-9]{64}$'),
 enabled boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_active_talisman_pool_v1 ON farm_v2_terrace_sealed_private.talisman_pool_policy_v1(enabled) WHERE enabled;
CREATE TABLE farm_v2_terrace_sealed_private.talisman_pool_weight_v1(
 version integer NOT NULL REFERENCES farm_v2_terrace_sealed_private.talisman_pool_policy_v1,
 tier text NOT NULL CHECK(tier IN ('F','L','X')), sku text NOT NULL CHECK(sku ~ '^T(0[1-9]|1[0-2])$'),
 basis_points int NOT NULL CHECK(basis_points BETWEEN 1 AND 10000),
 PRIMARY KEY(version,tier,sku),UNIQUE(version,sku),CHECK(terrace_chest.approved_award_v1(tier,sku,1))
);
ALTER TABLE farm_v2_terrace_sealed_private.talisman_pool_policy_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.talisman_pool_weight_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_sealed_private.talisman_pool_policy_v1,farm_v2_terrace_sealed_private.talisman_pool_weight_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace_sealed_private.guard_dig_pool_history_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
DECLARE v integer:=CASE WHEN TG_OP='INSERT' THEN NEW.version ELSE OLD.version END;
BEGIN
 IF TG_TABLE_NAME='talisman_pool_policy_v1' AND TG_OP='UPDATE' THEN
  IF (OLD.version,OLD.authorization_sha256)=(NEW.version,NEW.authorization_sha256) THEN RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards WHERE pool_version=v)
  OR (TG_OP='UPDATE' AND EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards WHERE pool_version=NEW.version))
 THEN RAISE EXCEPTION 'TERRACE_DIG_POOL_HISTORY_IMMUTABLE'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER dig_pool_policy_history BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace_sealed_private.talisman_pool_policy_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.guard_dig_pool_history_v1();
CREATE TRIGGER dig_pool_weights_history BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace_sealed_private.talisman_pool_weight_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.guard_dig_pool_history_v1();
CREATE FUNCTION farm_v2_terrace_sealed_private.require_dig_pool_v1() RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $ready$
DECLARE v integer;
BEGIN
 -- Policy and its weights cannot change while a transaction draws.
 LOCK TABLE farm_v2_terrace_sealed_private.talisman_pool_policy_v1 IN SHARE MODE;
 LOCK TABLE farm_v2_terrace_sealed_private.talisman_pool_weight_v1 IN SHARE MODE;
 SELECT version INTO v FROM farm_v2_terrace_sealed_private.talisman_pool_policy_v1 WHERE enabled;
 IF v IS NULL OR EXISTS (
  SELECT FROM (VALUES('F',4),('L',5),('X',3)) expected(tier,n) LEFT JOIN LATERAL
   (SELECT sum(basis_points) total,count(*) n FROM farm_v2_terrace_sealed_private.talisman_pool_weight_v1 w
    WHERE w.version=v AND w.tier=expected.tier) actual ON true
  WHERE actual.total IS DISTINCT FROM 10000::bigint OR actual.n<>expected.n
 ) THEN RAISE EXCEPTION 'TERRACE_TALISMAN_POOL_POLICY_REQUIRED'; END IF;
 RETURN v;
END $ready$;

CREATE FUNCTION farm_v2_terrace_sealed_private.draw_dig_reward_v1(p_tier text)
RETURNS TABLE(reward text,amount integer,pool_version integer) LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $draw$
DECLARE v integer; key text; qty int; sku_roll int;
BEGIN
 IF p_tier IS NULL OR p_tier NOT IN ('F','L','X') THEN RAISE EXCEPTION 'TERRACE_DROPPED_TIER_REQUIRED'; END IF;
 v:=farm_v2_terrace_sealed_private.require_dig_pool_v1();
 SELECT d.item,d.qty INTO STRICT key,qty FROM farm_v2_terrace_sealed_private.dig_reward_category(
  p_tier,floor(random()*10000)::int,floor(random()*10000)::int) d;
 IF key='talisman' THEN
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

CREATE FUNCTION terrace_chest.roll_and_seal_native_tap_v1(p_actor uuid,p_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $natural$
DECLARE prior farm_v2_terrace_sealed_private.awards%ROWTYPE; v integer; tier_picked text; item record;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_AWARD_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT a.* INTO prior FROM terrace_chest.native_tap_links_v1 l
 JOIN farm_v2_terrace_sealed_private.awards a ON (a.owner_id,a.id)=(l.actor_id,l.award_id)
 WHERE (l.actor_id,l.request_key)=(p_actor,p_key);
 IF FOUND THEN RETURN CASE WHEN prior.tier IS NULL THEN jsonb_build_object('status','no_drop')
  ELSE jsonb_build_object('status','awarded','tier',prior.tier,'chest_id',prior.id) END; END IF;
 v:=farm_v2_terrace_sealed_private.require_dig_pool_v1();
 tier_picked:=farm_v2_terrace_sealed_private.tap_tier(floor(random()*10000)::int);
 IF tier_picked IS NULL THEN RETURN terrace_chest.seal_native_tap_v1(p_actor,p_key,NULL,NULL,NULL,v); END IF;
 SELECT * INTO STRICT item FROM farm_v2_terrace_sealed_private.draw_dig_reward_v1(tier_picked);
 RETURN terrace_chest.seal_native_tap_v1(p_actor,p_key,tier_picked,item.reward,item.amount,item.pool_version);
END $natural$;
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.guard_dig_pool_history_v1(),
 farm_v2_terrace_sealed_private.require_dig_pool_v1(),
 farm_v2_terrace_sealed_private.draw_dig_reward_v1(text),
 terrace_chest.roll_and_seal_native_tap_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
