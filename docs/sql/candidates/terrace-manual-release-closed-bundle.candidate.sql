BEGIN;
-- Closed manual-only candidate; no schedule, auto hunt, or gameplay activation.
-- Source a1c9a92b:deploy/farm-v2-api/migrations/terrace-native-chest-awards-v1-up.sql blob f4433dd871c14d294ec33fd8b734f2eec7021c93
-- Production-shaped source and FIFO delivery. No RNG or public award command:
-- the approved natural/rank producer will install separately and use this
-- immutable ledger. No legacy QA objects or fallback wallet is consulted.

CREATE SCHEMA terrace_chest;
-- Reuse the owner-reviewed award identity used by the rank-publication and
-- medal readers. Never create a second spendable award table.
CREATE SCHEMA farm_v2_terrace_sealed_private;
REVOKE ALL ON SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON SCHEMA terrace_chest FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION terrace_chest.approved_award_v1(p_tier text,p_reward text,p_amount int)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $reward$
 SELECT CASE
 WHEN p_tier='F' THEN
  (p_reward='vermilion_fruit' AND p_amount BETWEEN 3 AND 5)
  OR (p_reward='bodhi_fruit' AND p_amount BETWEEN 1 AND 2)
  OR (p_reward IN ('T01','T03','T04','T08') AND p_amount=1)
 WHEN p_tier='L' THEN
  (p_reward='vermilion_fruit' AND p_amount BETWEEN 6 AND 10)
  OR (p_reward='bodhi_fruit' AND p_amount BETWEEN 3 AND 5)
  OR (p_reward='creation_fruit' AND p_amount BETWEEN 1 AND 2)
  OR (p_reward='spirit_sand' AND p_amount BETWEEN 1 AND 3)
  OR (p_reward IN ('T02','T05','T06','T09','T11') AND p_amount=1)
 WHEN p_tier='X' THEN
  (p_reward='vermilion_fruit' AND p_amount BETWEEN 12 AND 20)
  OR (p_reward='bodhi_fruit' AND p_amount BETWEEN 6 AND 10)
  OR (p_reward='creation_fruit' AND p_amount BETWEEN 3 AND 5)
  OR (p_reward='spirit_sand' AND p_amount BETWEEN 4 AND 6)
  OR (p_reward='celestial_jade_marrow' AND p_amount BETWEEN 2 AND 3)
  OR (p_reward IN ('T07','T10','T12') AND p_amount=1)
 ELSE false END
$reward$;
CREATE TABLE farm_v2_terrace_sealed_private.awards(
 seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 source_id uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('tap','rank')),
 ordinal smallint NOT NULL CHECK(ordinal>0),
 awarded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(awarded_at)),
 tier text CHECK(tier IN ('F','L','X')),
 reward text, amount int, pool_version int NOT NULL DEFAULT 1 CHECK(pool_version>0),
 PRIMARY KEY(source_kind,source_id,ordinal),UNIQUE(owner_id,id),UNIQUE(owner_id,id,source_kind),
 CHECK(source_kind<>'tap' OR ordinal=1),
 CHECK((tier IS NULL AND source_kind='tap' AND reward IS NULL AND amount IS NULL)
       OR (tier IS NOT NULL AND reward IS NOT NULL AND amount IS NOT NULL
           AND terrace_chest.approved_award_v1(tier,reward,amount)))
);
CREATE INDEX chest_native_fifo_v1 ON farm_v2_terrace_sealed_private.awards(owner_id,tier,awarded_at,seq) WHERE tier IS NOT NULL;
CREATE TABLE farm_v2_terrace_sealed_private.opened_evidence(
 chest_id uuid PRIMARY KEY,owner_id uuid NOT NULL,source_kind text NOT NULL,
 native_receipt uuid NOT NULL, receipt_ordinal integer NOT NULL CHECK(receipt_ordinal>0), opened_at timestamptz NOT NULL CHECK(isfinite(opened_at)),
 UNIQUE(owner_id,native_receipt,receipt_ordinal),
 FOREIGN KEY(owner_id,chest_id,source_kind) REFERENCES farm_v2_terrace_sealed_private.awards(owner_id,id,source_kind)
);
-- An owner may attest a complete snapshot only after reconciling both award and
-- opening evidence from a verified source. Merely inserting awards never enables reads.
CREATE TABLE farm_v2_terrace_sealed_private.source_watermark(
 owner_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 source_kind text NOT NULL CHECK(source_kind IN ('tap','rank')),
 snapshot_id uuid NOT NULL, authority_receipt uuid NOT NULL UNIQUE,
 through_at timestamptz NOT NULL CHECK(isfinite(through_at)),
 PRIMARY KEY(owner_id,source_kind,snapshot_id)
);
CREATE FUNCTION farm_v2_terrace_sealed_private.pin_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE atx timestamptz;
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'TERRACE_SEALED_READ_COMMITTED_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||NEW.owner_id::text,0));
 IF TG_TABLE_NAME='source_watermark' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='awards' THEN atx:=NEW.awarded_at;
 ELSE
   atx:=NEW.opened_at;
   IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards a WHERE a.id=NEW.chest_id
     AND a.tier IS NOT NULL AND a.awarded_at<=atx)
   THEN RAISE EXCEPTION 'TERRACE_SEALED_OPEN_EVIDENCE_INVALID'; END IF;
 END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace_sealed_private.source_watermark w
     WHERE w.owner_id=NEW.owner_id AND w.source_kind=NEW.source_kind AND w.through_at>=atx)
 THEN RAISE EXCEPTION 'TERRACE_SEALED_CHECKPOINT_PINNED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pin BEFORE INSERT ON farm_v2_terrace_sealed_private.awards
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.pin_snapshot();
CREATE TRIGGER pin BEFORE INSERT ON farm_v2_terrace_sealed_private.opened_evidence
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.pin_snapshot();
CREATE TRIGGER pin BEFORE INSERT ON farm_v2_terrace_sealed_private.source_watermark
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.pin_snapshot();
CREATE FUNCTION farm_v2_terrace_sealed_private.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'TERRACE_SEALED_IMMUTABLE'; END $$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.awards
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.opened_evidence
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.source_watermark
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE TABLE terrace_chest.native_open_events(
 chest_id uuid PRIMARY KEY,owner_id uuid NOT NULL,reward text NOT NULL,amount int NOT NULL CHECK(amount>0),
 granted_at timestamptz NOT NULL CHECK(isfinite(granted_at)),
 FOREIGN KEY(owner_id,chest_id) REFERENCES farm_v2_terrace_sealed_private.awards(owner_id,id)
);
CREATE TABLE terrace_chest.open_receipts(
 owner_id uuid NOT NULL,request_id uuid NOT NULL,tier text NOT NULL CHECK(tier IN ('F','L','X')),
 requested int NOT NULL CHECK(requested IN (1,2147483647)),receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(owner_id,request_id)
);
ALTER TABLE farm_v2_terrace_sealed_private.awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_chest.native_open_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_chest.open_receipts ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION terrace_chest.no_edit_awards_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $immutable$
BEGIN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_IMMUTABLE'; END $immutable$;
CREATE TRIGGER chest_open_native_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.native_open_events
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();
CREATE TRIGGER chest_request_native_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.open_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();

ALTER TABLE farm_v2_terrace_sealed_private.opened_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.source_watermark ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE SCHEMA farm_v2_terrace_chest_delivery;
REVOKE ALL ON SCHEMA farm_v2_terrace_chest_delivery FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TABLE farm_v2_terrace_chest_delivery.native_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace_chest_delivery.native_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace_chest_delivery.native_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA terrace_chest FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA terrace_chest FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_chest FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_chest_delivery FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source a1c9a92b:deploy/farm-v2-api/migrations/terrace-native-chest-draw-v1-up.sql blob 703dc41bce89bc7b4d1b87d42b6292165faa1d61
-- Use the previously reviewed tier/category rules. A per-talisman weighting
-- is not assumed to be uniform. Until an approved policy is installed in this
-- owner-only table, no tap or ranking can draw from the pool.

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

-- Source a1c9a92b:deploy/farm-v2-api/migrations/terrace-native-chest-tap-source-v1-up.sql blob 0827c9f72401376ec7e418b8b14741e3a6c565c4
-- Bind a sealed natural award to a successful native tap receipt. This is not
-- a roll API: only the owner-side, separately approved probability engine
-- supplies the result. A rollback, missing receipt, or wrong action cannot pay.

CREATE TABLE terrace_chest.native_tap_links_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,award_id uuid NOT NULL UNIQUE,
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(actor_id,award_id) REFERENCES farm_v2_terrace_sealed_private.awards(owner_id,id)
);
ALTER TABLE terrace_chest.native_tap_links_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_chest.native_tap_links_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_tap_links_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.native_tap_links_v1
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();

CREATE FUNCTION terrace_chest.verify_native_tap_source_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $check$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  JOIN farm_v2_terrace_sealed_private.awards a ON a.owner_id=r.actor_id AND a.id=NEW.award_id
  WHERE (r.actor_id,r.request_key)=(NEW.actor_id,NEW.request_key)
    AND r.operation IN ('tap','gonggong') AND r.receipt->>'status'='ok'
    AND jsonb_typeof(r.receipt->'damage')='number' AND (r.receipt->>'damage')::numeric>0
    AND a.source_kind='tap' AND a.ordinal=1)
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_SOURCE_UNVERIFIED'; END IF;
 RETURN NULL;
END $check$;
CREATE CONSTRAINT TRIGGER native_chest_tap_source_at_commit
 AFTER INSERT ON terrace_chest.native_tap_links_v1 DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION terrace_chest.verify_native_tap_source_v1();

CREATE FUNCTION terrace_chest.seal_native_tap_v1(p_actor uuid,p_key text,p_tier text,p_reward text,p_amount integer,p_pool_version integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $seal$
DECLARE old farm_v2_terrace_sealed_private.awards%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_pool_version IS NULL OR p_pool_version<=0
 OR (p_tier IS NULL AND (p_reward IS NOT NULL OR p_amount IS NOT NULL))
 OR (p_tier IS NOT NULL AND NOT coalesce(terrace_chest.approved_award_v1(p_tier,p_reward,p_amount),false))
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_AWARD_INVALID'; END IF;
 -- Same durable key, then same warehouse/owner lock used by Open.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_OWNER_UNVERIFIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||p_actor::text,0));
 SELECT a.* INTO old FROM terrace_chest.native_tap_links_v1 l
 JOIN farm_v2_terrace_sealed_private.awards a ON (a.owner_id,a.id)=(l.actor_id,l.award_id)
 WHERE (l.actor_id,l.request_key)=(p_actor,p_key);
 IF NOT FOUND THEN
  INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_id,source_kind,ordinal,tier,reward,amount,pool_version)
  VALUES(p_actor,gen_random_uuid(),'tap',1,p_tier,p_reward,p_amount,p_pool_version) RETURNING * INTO old;
  INSERT INTO terrace_chest.native_tap_links_v1 VALUES(p_actor,p_key,old.id);
 END IF;
 RETURN CASE WHEN old.tier IS NULL THEN jsonb_build_object('status','no_drop')
  ELSE jsonb_build_object('status','awarded','tier',old.tier,'chest_id',old.id) END;
END $seal$;
REVOKE ALL ON FUNCTION terrace_chest.verify_native_tap_source_v1(),
 terrace_chest.seal_native_tap_v1(uuid,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source a1c9a92b:artifacts/api-server/docs/sql/farm-v2-terrace-dig-policy-private.sql blob 2f9f7608b0058c9794e913a6434964fe9767153f
-- Pure offline rule lookup only: fail closed at talisman category, no SKU or award writer.
SAVEPOINT terrace_dig_policy;
CREATE FUNCTION farm_v2_terrace_sealed_private.tap_tier(p_roll int) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
SELECT CASE WHEN p_roll BETWEEN 0 AND 199 THEN 'F' WHEN p_roll BETWEEN 200 AND 279 THEN 'L'
 WHEN p_roll BETWEEN 280 AND 299 THEN 'X' END
$$;

-- Weights in basis points. Talisman SKU selection uses the existing fixed
-- per-grade SKU groups; uniform within a tier is provisional sampler policy.
CREATE FUNCTION farm_v2_terrace_sealed_private.dig_reward_category(p_tier text,p_roll int,p_amount int)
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
 SELECT k,
 lo+floor((hi-lo+1)*p_amount::numeric/10000)::int
 FROM ordered WHERE t=p_tier AND p_roll>=upto-w AND p_roll<upto
 AND p_amount BETWEEN 0 AND 9999
$$;

REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.tap_tier(int),farm_v2_terrace_sealed_private.dig_reward_category(text,int,int) FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','farm_v2_runtime','farm_terrace_664_preview') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.tap_tier(int),farm_v2_terrace_sealed_private.dig_reward_category(text,int,int) FROM %I',r);
 END LOOP;
END $$;
RELEASE SAVEPOINT terrace_dig_policy;

-- Source 8b91079e:deploy/farm-v2-api/migrations/terrace-private-amplification-v1-up.sql blob 557c27a1ee0a80889c4baed03b78b165f556fb93
-- Only the two individually approved chances. Simultaneous T05/? remains
-- blocked pending the stacking decision; T02 is never rolled here.

CREATE TABLE farm_v2_terrace.native_primary_amplification_uses_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE farm_v2_terrace.native_primary_amplification_uses_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_primary_amplification_uses_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE CONSTRAINT TRIGGER native_primary_amplification_after_receipt
 AFTER INSERT ON farm_v2_terrace.native_primary_amplification_uses_v1 DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1();
CREATE TRIGGER native_primary_amplification_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_primary_amplification_uses_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1();
CREATE FUNCTION farm_v2_terrace.resolve_native_amplification_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_kind text,p_base int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $amp$
DECLARE
 prior farm_v2_terrace.native_primary_amplification_uses_v1%ROWTYPE; charge farm_v2_terrace.native_mark_effects_v1%ROWTYPE;
 c record; joined timestamptz; display jsonb; has_t05 boolean; has_ding boolean; proc boolean:=false; plan jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_kind IS NULL OR p_kind NOT IN ('mark','assist') OR p_base IS NULL OR p_base NOT BETWEEN 30 AND 157
 OR p_at IS NULL OR NOT isfinite(p_at) THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_primary_amplification_uses_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id) IS DISTINCT FROM (p_week,p_team)
  THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_REPLAY_MISMATCH'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR UPDATE;
 IF NOT FOUND OR c.week IS DISTINCT FROM p_week OR c.weekly_closed THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 IF to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 display:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF display->'double_damage_chance_bps' IS NULL OR display->>'double_damage_chance_bps' NOT IN ('0','1000')
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 has_ding:=display->>'double_damage_chance_bps'='1000';
 SELECT * INTO charge FROM farm_v2_terrace.native_mark_effects_v1
 WHERE (actor_id,team_id,week,joined_at)=(p_actor,p_team,p_week,joined)
   AND talisman='T05' AND remaining>0 AND activated_at<=p_at
 ORDER BY activated_at,request_key LIMIT 1 FOR UPDATE;
 has_t05:=FOUND;
 IF has_t05 AND has_ding THEN RETURN jsonb_build_object('status','stacking_rule_pending'); END IF;
 IF has_t05 THEN
  proc:=random()<0.30;
  UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=remaining-1 WHERE (actor_id,request_key)=(p_actor,charge.request_key);
 ELSIF has_ding THEN proc:=random()<0.10;
 END IF;
 plan:=jsonb_build_object('status','ok','baseStrike',p_base,'primaryDamage',p_base*(CASE WHEN proc THEN 2 ELSE 1 END),
  'primaryKind',p_kind,'amplifier',CASE WHEN has_t05 THEN 'T05' WHEN has_ding THEN 'DING' END);
 INSERT INTO farm_v2_terrace.native_primary_amplification_uses_v1 VALUES(p_actor,p_key,p_week,p_team,plan);
 RETURN plan;
END $amp$;

-- 4,200 uniform tickets preserve the recorded event tier distribution whether
-- the qualified treasure-wheel power is active or not. This lookup does not
-- consume an effect: the next verified interaction, not a tap, owns that step.
CREATE FUNCTION farm_v2_terrace.native_talisman_event_ticket_v1(p_ticket integer,p_id text,p_wheel boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $ticket$
DECLARE n int; w integer[]; scale int; i int; bound int:=0; tiers text[]:=ARRAY['initial','resonance','manifest','descent'];
BEGIN
 IF p_ticket NOT BETWEEN 0 AND 4199 OR p_id NOT IN ('T11','T12') THEN RAISE EXCEPTION 'TERRACE_NATIVE_EVENT_TICKET_INVALID'; END IF;
 IF p_id='T11' AND p_ticket<2100 THEN RETURN 'none'; END IF;
 n:=CASE WHEN p_id='T11' THEN 2100 ELSE 4200 END;
 w:=CASE WHEN p_wheel THEN ARRAY[18,9,5,3] ELSE ARRAY[16,8,4,2] END;
 scale:=n/(CASE WHEN p_wheel THEN 35 ELSE 30 END);
 FOR i IN 1..4 LOOP
  bound:=bound+w[i]*scale;
  IF p_ticket-(4200-n)<bound THEN RETURN tiers[i]; END IF;
 END LOOP;
 RAISE EXCEPTION 'TERRACE_NATIVE_EVENT_TICKET_UNMAPPED';
END $ticket$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,int,timestamptz),
 farm_v2_terrace.native_talisman_event_ticket_v1(integer,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source 8b91079e:deploy/farm-v2-api/migrations/terrace-private-primary-tap-v1-up.sql blob 4baccfa7846772d1c6804f5e1731adff228526f3
-- Commit a canonical primary tap under the existing seat, receipt, team and
-- score locks. The exact owner-owned effect resolver must be separately
-- installed and must settle treasure and explicitly keep daily events separate in this same
-- transaction. A missing or unverified resolver never spends a hit.

CREATE FUNCTION farm_v2_terrace.apply_primary_same_tile_damage_v1(
 p_barrier integer,p_base integer,p_primary integer,p_extra integer,p_kind text
) RETURNS integer LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $damage$
DECLARE first_hit integer;
BEGIN
 IF p_barrier<1 OR p_base NOT BETWEEN 30 AND 157 OR p_primary NOT BETWEEN p_base AND p_base*3
 OR p_kind NOT IN ('mark','assist') OR p_extra NOT IN (0,p_base) OR (p_kind='assist' AND p_extra<>0)
 THEN RAISE EXCEPTION 'TERRACE_T02_EFFECT_UNVERIFIED'; END IF;
 first_hit:=least(p_barrier,p_primary);
 RETURN first_hit+least(p_barrier-first_hit,p_extra);
END $damage$;
REVOKE ALL ON FUNCTION farm_v2_terrace.apply_primary_same_tile_damage_v1(integer,integer,integer,integer,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_private_primary_tap_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_auto boolean
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $tap$
DECLARE
 locked jsonb; effect jsonb; r jsonb; resolver regprocedure; owner_oid oid;
 atime timestamptz; day_key date; locked_slot smallint; seat_id smallint;
 barrier_before integer; barrier_after integer; base integer; rolled integer; hit integer; t02_damage integer; mark_effect jsonb;
 gain integer; score integer; marks_used integer; assist_used integer; assist_limit integer;
 use_seat_marks boolean; primary_kind text; last_tile boolean; payout_ok boolean; stamps_left integer; assists_left integer;
BEGIN
 -- Prefix and targeting mode are bound by the protected manual entry or private daily batch.
 IF p_key IS NULL OR p_auto IS NULL OR (p_key LIKE 'auto-hunt:v1:%')<>p_auto
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 locked:=farm_v2_terrace.begin_clock_safe_tap_v1(p_actor,p_key,p_team,p_week,p_layer,p_slot,p_auto);
 IF locked->>'status'='replay' THEN RETURN locked->'receipt'; END IF;
 IF locked->>'status' IN ('wrong_layer','daily_limit','weekly_closed','slot_not_strikeable')
 THEN RETURN jsonb_build_object('status',locked->>'status'); END IF;
 IF locked->>'status' IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;

 resolver:=to_regprocedure('farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamp with time zone)');
 SELECT relowner INTO owner_oid FROM pg_class WHERE oid='farm_v2_terrace.live_tiles_v1'::regclass;
 IF resolver IS NULL OR to_regclass('terrace_chest.native_tap_links_v1') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=resolver AND p.proowner=owner_oid
   AND p.prokind='f' AND NOT p.prosecdef AND p.prorettype='jsonb'::regtype
   AND 'search_path=pg_catalog'=ANY(p.proconfig)
   AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0)
   AND NOT has_function_privilege('farm_v2_runtime',p.oid,'EXECUTE')
   AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
   AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
   AND NOT has_function_privilege('anon',p.oid,'EXECUTE'))
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 atime:=(locked->>'authorityAt')::timestamptz;
 day_key:=(locked->>'day')::date;
 locked_slot:=(locked->>'slot')::smallint;
 seat_id:=(locked->>'seatNo')::smallint;
 barrier_before:=(locked->>'barrier')::integer;
 primary_kind:=locked->>'kind';
 marks_used:=(locked->>'markTaps')::integer;
 assist_used:=(locked->>'assistTaps')::integer;
 assist_limit:=(locked->>'assistLimit')::integer;
 last_tile:=NOT EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1
  WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer) AND slot<>locked_slot AND barrier>0);
 EXECUTE 'select farm_v2_terrace.resolve_primary_tap_commit_authority_v1($1,$2,$3,$4,$5,$6,$7,$8)'
   INTO effect USING p_actor,p_key,p_team,p_week,p_layer,locked_slot,primary_kind,atime;
 IF effect->'eventSettled' IS DISTINCT FROM 'true'::jsonb
 OR effect->'event' IS DISTINCT FROM 'null'::jsonb
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EVENT_MUST_BE_SEPARATE'; END IF;
 -- Only authoritative primary-only effects are supported; there is no fake
 -- no-drop, no-event, or final-layer payout default. Any resolver refusal
 -- throws so writes it attempted cannot leak into a parent transaction.
 IF jsonb_typeof(effect) IS DISTINCT FROM 'object'
  OR effect->'primaryOnly' IS DISTINCT FROM 'true'::jsonb
  OR effect->'treasureSettled' IS DISTINCT FROM 'true'::jsonb
  OR NOT EXISTS(SELECT FROM terrace_chest.native_tap_links_v1 l
    JOIN farm_v2_terrace_sealed_private.awards a ON (a.owner_id,a.id)=(l.actor_id,l.award_id)
    WHERE (l.actor_id,l.request_key)=(p_actor,p_key) AND a.source_kind='tap' AND a.ordinal=1)
  OR jsonb_typeof(effect->'baseStrike') IS DISTINCT FROM 'number' OR effect->>'baseStrike' !~ '^[0-9]{2,3}$'
  OR jsonb_typeof(effect->'primaryDamage') IS DISTINCT FROM 'number' OR effect->>'primaryDamage' !~ '^[0-9]{2,3}$'
  OR jsonb_typeof(effect->'marks') IS DISTINCT FROM 'number' OR effect->>'marks' !~ '^[0-9]{1,3}$'
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_AUTHORITY_UNCONFIRMED'; END IF;
 base:=(effect->>'baseStrike')::int;
 rolled:=(effect->>'primaryDamage')::int;
 gain:=(effect->>'marks')::int;
 IF base NOT BETWEEN 30 AND 157 OR rolled<base OR rolled>base*3
  OR (primary_kind='assist' AND gain<>0)
  OR (primary_kind='mark' AND gain=0)
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_AUTHORITY_UNCONFIRMED'; END IF;
 -- T02 is a damage-only continuation on this locked tile, with no extra
 -- request/roll/marks/allowance/award. It may contribute to Harmony damage,
 -- but the personal score below still reserves only the effective base hit.
 IF to_regclass('farm_v2_terrace.native_mark_effect_uses_v1') IS NULL THEN
  RAISE EXCEPTION 'TERRACE_T02_EFFECT_UNVERIFIED'; END IF;
 SELECT result INTO mark_effect FROM farm_v2_terrace.native_mark_effect_uses_v1
 WHERE (actor_id,request_key,week,team_id)=(p_actor,p_key,p_week,p_team);
 IF NOT FOUND OR mark_effect->>'primaryKind' IS DISTINCT FROM primary_kind
 OR jsonb_typeof(mark_effect->'marks') IS DISTINCT FROM 'number'
 OR jsonb_typeof(mark_effect->'extraDamageOnly') IS DISTINCT FROM 'number'
 OR mark_effect->>'marks' IS DISTINCT FROM gain::text
 OR mark_effect->>'extraDamageOnly' !~ '^(0|[1-9][0-9]{1,2})$'
 THEN RAISE EXCEPTION 'TERRACE_T02_EFFECT_UNVERIFIED'; END IF;
 t02_damage:=(mark_effect->>'extraDamageOnly')::integer;
 hit:=farm_v2_terrace.apply_primary_same_tile_damage_v1(barrier_before,base,rolled,t02_damage,primary_kind);
 barrier_after:=barrier_before-hit;
 IF hit<=0 OR (last_tile AND barrier_after=0
  AND to_regprocedure('farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)') IS NULL)
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_LAYER_PAYOUT_UNCONFIRMED'; END IF;

 score:=farm_v2_terrace.reserve_personal_score_v1(
   p_actor,p_key,p_team,p_week,p_layer,atime,primary_kind,base,barrier_before);
 IF score>0 THEN
  INSERT INTO farm_v2_terrace.break_score_occurrence_v1(actor_id,request_key,occurred_at) VALUES(p_actor,p_key,atime);
 END IF;
 UPDATE farm_v2_terrace.live_tiles_v1 SET barrier=barrier_after
  WHERE (week,team_id,layer_no,slot,barrier)=(p_week,p_team,p_layer,locked_slot,barrier_before);
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_PRIMARY_TILE_CHANGED'; END IF;
 IF last_tile AND barrier_after=0 THEN
  EXECUTE 'select farm_v2_terrace.settle_native_layer_fruit_v1($1,$2,$3,$4,$5,$6)'
   INTO payout_ok USING p_actor,p_key,p_team,p_week,p_layer,atime;
  IF payout_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_PRIMARY_LAYER_PAYOUT_UNCONFIRMED'; END IF;
 END IF;
 stamps_left:=3-marks_used-CASE WHEN primary_kind='mark' THEN 1 ELSE 0 END;
 assists_left:=greatest(0,assist_limit-assist_used-CASE WHEN primary_kind='assist' THEN 1 ELSE 0 END);
 INSERT INTO farm_v2_terrace.live_seat_day_v1 AS q(week,team_id,seat_no,day,mark_taps,assist_taps)
 VALUES(p_week,p_team,seat_id,day_key,
  marks_used+CASE WHEN primary_kind='mark' THEN 1 ELSE 0 END,
  assist_used+CASE WHEN primary_kind='assist' THEN 1 ELSE 0 END)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE
 SET mark_taps=excluded.mark_taps,assist_taps=excluded.assist_taps
 WHERE q.mark_taps=marks_used AND q.assist_taps=assist_used;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_PRIMARY_QUOTA_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 AS q(week,team_id,harmony) VALUES(p_week,p_team,hit)
 ON CONFLICT(week,team_id) DO UPDATE SET harmony=q.harmony+excluded.harmony;
 use_seat_marks:=to_regprocedure('farm_v2_terrace.record_native_seat_marks_v1(uuid,text,timestamp with time zone)') IS NOT NULL;
 INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 AS q(week,team_id,actor_id,marks,effective_base_breaks)
 VALUES(p_week,p_team,p_actor,CASE WHEN use_seat_marks THEN 0 ELSE gain END,score)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE SET marks=q.marks+excluded.marks,
    effective_base_breaks=q.effective_base_breaks+excluded.effective_base_breaks;
 r:=jsonb_build_object('status','ok','slot',locked_slot,'kind',primary_kind,'damage',hit,
   'barrier_left',barrier_after,'cleared',barrier_after=0,'marks',gain,'event',NULL,
   'quota',jsonb_build_object('stamp_remaining',stamps_left,'assist_remaining',assists_left,'remaining',stamps_left+assists_left));
 r:=farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'tap',locked->'receiptParameters',r);
 IF use_seat_marks AND gain>0 THEN
  PERFORM farm_v2_terrace.record_native_seat_marks_v1(p_actor,p_key,atime);
 END IF;
 RETURN r;
END $tap$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source 8b91079e:docs/sql/candidates/terrace-native-friend-power-source.candidate.sql blob 2d52fdaab10029b8976bbd549a571c62e646fdee
-- Private 664 strike input from the co-located Core friendship authority.
-- Does not set the strike formula, outcomes, or award anything.

DO $require$
BEGIN
 IF to_regclass('public.platform_friendships') IS NULL
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_CORE_FRIEND_SOURCE_REQUIRED'; END IF;
END $require$;
CREATE FUNCTION farm_v2_terrace.lock_native_strike_friend_count_v1(
 p_actor uuid,p_team uuid,p_week date,p_at timestamptz
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $friends$
DECLARE total integer;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.week_clock_v1(p_at) c WHERE c.week=p_week AND NOT c.weekly_closed)
 THEN RAISE EXCEPTION 'TERRACE_FRIEND_SCOPE_UNVERIFIED'; END IF;
 -- Call under the normal native tap lock order; don't establish a second team policy.
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE
  (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_FRIEND_SCOPE_UNVERIFIED'; END IF;
 -- One snapshot of the real active, unblocked bilateral rows. Hold those
 -- relationships through settlement; a later new friendship applies next hit.
 SELECT count(*)::int INTO total FROM (
   SELECT f.user_a_id,f.user_b_id FROM public.platform_friendships f
   WHERE p_actor IN(f.user_a_id,f.user_b_id) AND f.status='active'
   AND f.blocked_by_user_id IS NULL
   ORDER BY f.user_a_id,f.user_b_id
   LIMIT 80 FOR SHARE
 ) friends;
 RETURN total;
END $friends$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_native_strike_friend_count_v1(uuid,uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source 8b91079e:docs/sql/candidates/terrace-native-primary-core-permit.candidate.sql blob 6b43bac114f72eb5a6581b90abef87f2367de4ea
-- Owner-side co-located native Core permit proof. Call inside the same transaction
-- as one canonical tap begin, after receipt replay, before any game write.

CREATE FUNCTION farm_v2_terrace.lock_primary_core_paid_permit_v1(
 p_actor uuid,p_key text,p_operation uuid
) RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
DECLARE q bigint;
BEGIN
 IF p_actor IS NULL OR p_operation IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RAISE EXCEPTION 'TERRACE_CORE_PAID_PERMIT_UNVERIFIED'; END IF;
 -- Both durable rows bind the same Core-issued id and native caller's request.
 -- The existing Core END cannot revoke the permit concurrently with settlement.
 SELECT p.qualification INTO q
 FROM public.farm_v2_authorization_attempt a
 JOIN public.farm_v2_paid_operations p ON p.id=a.id
 WHERE a.id=p_operation AND a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/tap' AND a.state='OPEN'
 AND p.user_id=p_actor AND p.request_id=p_key AND p.action='POST:/farm/v2/terrace/grid/tap' AND p.state='OPEN'
 FOR SHARE OF a,p;
 IF NOT FOUND OR q IS NULL OR q NOT BETWEEN 0 AND 2147483647
 THEN RAISE EXCEPTION 'TERRACE_CORE_PAID_PERMIT_UNVERIFIED'; END IF;
 RETURN q;
END $proof$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_primary_core_paid_permit_v1(uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source 8b91079e:docs/sql/candidates/terrace-native-locked-base-power.candidate.sql blob a6bd699a8d0418a9e4bff8a1284a627e8eea184d
-- Owner-only native base computation. Mirrors terrace664Spec.ts, petRuntime.ts,
-- and farm-v2-terrace-local-power.ts. Neither function grants or spends anything.

CREATE FUNCTION farm_v2_terrace.compute_native_base_power_v1(
 access_state jsonb, pet_state jsonb, qualification bigint, friends integer, wave double precision
) RETURNS integer LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $math$
DECLARE lands jsonb; unlocked jsonb; pets jsonb; v jsonb; lv numeric; ts numeric;
 seen smallint[]:='{}'; owned text[]:='{}'; pet text; extra numeric:=0;
BEGIN
 IF qualification IS NULL OR qualification NOT BETWEEN 0 AND 2147483647
 OR friends IS NULL OR friends NOT BETWEEN 0 AND 80 OR wave IS NULL OR wave NOT BETWEEN 0 AND 1
 OR jsonb_typeof(access_state) IS DISTINCT FROM 'object' OR jsonb_typeof(pet_state) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 lands:=access_state->'historicallyUnlocked'; unlocked:=access_state->'firstUnlockedAt'; pets:=pet_state->'owned';
 IF jsonb_typeof(lands) IS DISTINCT FROM 'array' OR jsonb_typeof(unlocked) IS DISTINCT FROM 'object'
 OR jsonb_typeof(pets) IS DISTINCT FROM 'array' OR jsonb_array_length(lands) NOT BETWEEN 1 AND 6
 OR jsonb_array_length(pets)>4 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(lands) LOOP
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  lv:=(v#>>'{}')::numeric;
  IF lv NOT BETWEEN 1 AND 6 OR trunc(lv)<>lv OR lv::smallint=ANY(seen)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  seen:=array_append(seen,lv::smallint);
  v:=unlocked->(lv::smallint::text);
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  ts:=(v#>>'{}')::numeric;
  IF trunc(ts)<>ts OR ts>9007199254740991 OR ts<(CASE WHEN lv=1 THEN 0 ELSE 1 END)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  extra:=extra+(ARRAY[1,2,3,5,8,12])[lv::smallint];
 END LOOP;
 IF NOT (1=ANY(seen)) OR (SELECT count(*) FROM jsonb_object_keys(unlocked))<>cardinality(seen)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(pets) LOOP
  pet:=v#>>'{}';
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR pet NOT IN ('尋星犬','辟邪狻猊','噬時諦聽','乾坤麒麟') OR pet=ANY(owned)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  owned:=array_append(owned,pet);
 END LOOP;
 extra:=least(106,extra+ CASE WHEN '尋星犬'=ANY(owned) THEN 1 ELSE 0 END
  +CASE WHEN '辟邪狻猊'=ANY(owned) THEN 3 ELSE 0 END
  +CASE WHEN qualification>=450 THEN 6 ELSE 0 END+CASE WHEN qualification>=799 THEN 10 ELSE 0 END
  +CASE WHEN qualification>=999 THEN 15 ELSE 0 END+friends*0.5);
 RETURN 30+floor(extra::double precision*(0.8::double precision+(1.2::double precision-0.8::double precision)*wave)+0.5)::integer;
END $math$;

CREATE FUNCTION farm_v2_terrace.resolve_locked_native_base_power_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_day date,p_layer smallint,p_slot smallint,
 p_at timestamptz,p_auto boolean,p_manual_permit uuid
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $resolve$
DECLARE c record; tenure timestamptz; q bigint; count_ integer; paid_result jsonb; a jsonb; pets jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NULL OR p_slot<0
 OR p_auto IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_auto=(p_manual_permit IS NOT NULL)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_SCOPE_UNVERIFIED'; END IF;
 -- Parent has resolved and locked this native tap exactly once. Shared rechecks
 -- keep this helper private and bound to the same server timestamp and seat.
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week IS DISTINCT FROM p_week OR c.day IS DISTINCT FROM p_day OR c.weekly_closed
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_SCOPE_UNVERIFIED'; END IF;
 SELECT seated_at INTO tenure FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id,layer_no,slot)=(p_week,p_team,p_layer,p_slot) AND barrier>0)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_SCOPE_UNVERIFIED'; END IF;
 IF p_auto THEN
  paid_result:=farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(p_actor,p_team,p_week,p_day,tenure);
  IF paid_result->>'status' IS DISTINCT FROM 'ok'
  THEN RAISE EXCEPTION 'TERRACE_SCHEDULED_POWER_UNAVAILABLE'; END IF;
  q:=(paid_result->>'qualification')::bigint;
 ELSE
  q:=farm_v2_terrace.lock_primary_core_paid_permit_v1(p_actor,p_key,p_manual_permit);
 END IF;
 SELECT access_state,pet_state INTO a,pets FROM public.farm_v2_player_state
 WHERE user_id=p_actor::text AND first_farm_entered_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 count_:=farm_v2_terrace.lock_native_strike_friend_count_v1(p_actor,p_team,p_week,p_at);
 RETURN farm_v2_terrace.compute_native_base_power_v1(a,pets,q,count_,random());
END $resolve$;
REVOKE ALL ON FUNCTION farm_v2_terrace.compute_native_base_power_v1(jsonb,jsonb,bigint,integer,double precision),
 farm_v2_terrace.resolve_locked_native_base_power_v1(uuid,text,uuid,date,date,smallint,smallint,timestamptz,boolean,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source 8b91079e:docs/sql/candidates/terrace-native-primary-effect-resolver.candidate.sql blob aac4ce878edf0546cdd6e5a89873d2c53b5f576b
-- Owner-side effects for BOTH 664 primary modes, through canonical writer only.
-- Runtime root must mount a protected dispatcher; this is not a new RPC or cron.

CREATE FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_kind text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $effects$
DECLARE clock_ record; run_clock record; permit_ids uuid[]; permit_ uuid; auto_ boolean;
 base_ int; amp jsonb; mark_ jsonb; treasure jsonb; chest jsonb; raw_marks int;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_kind IS NULL OR p_kind NOT IN ('mark','assist')
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
 IF to_regprocedure('terrace_chest.roll_and_seal_native_tap_v1(uuid,text)') IS NULL
 OR to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_locked_native_base_power_v1(uuid,text,uuid,date,date,smallint,smallint,timestamp with time zone,boolean,uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_native_mark_effect_v1(uuid,text,uuid,date,text,integer,integer,timestamp with time zone)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED'; END IF;
 SELECT * INTO clock_ FROM farm_v2_terrace.live_clock_v1(p_at);
 IF clock_.weekly_closed OR clock_.week IS DISTINCT FROM p_week
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
 auto_:=p_key LIKE 'auto-hunt:v1:%';
 IF auto_ THEN
  IF p_kind<>'mark' OR p_key NOT IN (
    format('auto-hunt:v1:%s:%s:1',p_team,to_char(clock_.day,'YYYY-MM-DD')),
    format('auto-hunt:v1:%s:%s:2',p_team,to_char(clock_.day,'YYYY-MM-DD')),
    format('auto-hunt:v1:%s:%s:3',p_team,to_char(clock_.day,'YYYY-MM-DD')))
  THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
  SELECT * INTO run_clock FROM farm_v2_terrace.auto_hunt_daily_clock_v1(p_at);
  IF run_clock.reached IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SCOPE'; END IF;
 ELSE
  SELECT array_agg(id ORDER BY id) INTO permit_ids FROM (
   SELECT a.id FROM public.farm_v2_authorization_attempt a
   WHERE a.user_id=p_actor::text AND a.request_id=p_key
   AND a.action='POST:/farm/v2/terrace/grid/tap'
   AND a.state='OPEN'
   ORDER BY a.id LIMIT 2 FOR SHARE OF a
  ) bounded;
  IF cardinality(permit_ids) IS DISTINCT FROM 1
  THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_PERMIT_UNVERIFIED'; END IF;
  permit_:=permit_ids[1];
 END IF;
 base_:=farm_v2_terrace.resolve_locked_native_base_power_v1(
  p_actor,p_key,p_team,p_week,clock_.day,p_layer,p_slot,p_at,auto_,permit_);
 -- Existing amplification locks the display; unknown stacking aborts this transaction.
 amp:=farm_v2_terrace.resolve_native_amplification_v1(p_actor,p_key,p_team,p_week,p_kind,base_,p_at);
 IF amp->>'status'='stacking_rule_pending' THEN RAISE EXCEPTION 'TERRACE_PRIMARY_STACKING_PENDING'; END IF;
 IF amp->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED'; END IF;
 treasure:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF p_kind='mark' AND treasure->'mark_bonus_bps' IS DISTINCT FROM '0'::jsonb
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_MARK_BONUS_UNVERIFIED'; END IF;
 raw_marks:=CASE WHEN p_kind='mark' THEN 1+floor(random()*5)::int ELSE 0 END;
 mark_:=farm_v2_terrace.resolve_native_mark_effect_v1(p_actor,p_key,p_team,p_week,p_kind,raw_marks,base_,p_at);
 IF mark_->>'primaryKind' IS DISTINCT FROM p_kind OR jsonb_typeof(mark_->'marks') IS DISTINCT FROM 'number'
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_EFFECT_SOURCE_UNVERIFIED'; END IF;
 chest:=terrace_chest.roll_and_seal_native_tap_v1(p_actor,p_key);
 IF coalesce(chest->>'status','') NOT IN ('no_drop','awarded')
 THEN RAISE EXCEPTION 'TERRACE_PRIMARY_CHEST_UNCONFIRMED'; END IF;
 -- The primary commit verifies same native mark/chest rows and attaches a
 -- deferred receipt. Daily interactions have no role, quota or event here.
 RETURN jsonb_build_object('primaryOnly',true,'eventSettled',true,'event',NULL,'treasureSettled',true,
  'baseStrike',base_,'primaryDamage',amp->'primaryDamage','marks',mark_->'marks');
END $effects$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Source 8b91079e:docs/sql/candidates/terrace-native-uniform-dig-pool.candidate.sql blob d46d8714256c74d3de9dd700bc27e77c9a9fec26
-- Existing sealed draw policy extension. Default disabled; no retroactive edit.
-- Authorization: Sentinel_da997b8de3f88191aa2d1b419532f124, 2026-12-21 17:42:57 Asia/Taipei.
-- SHA-256 of compact authorization ID, timestamp, uniform mode and exact tier/SKU list.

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

-- Manual-only excerpt of shared-primary-entry; auto boundary not imported.
CREATE TABLE farm_v2_terrace.manual_primary_control_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.manual_primary_control_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.manual_primary_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.manual_primary_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $manual$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL
 OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_request LIKE 'auto-hunt:v1:%'
 OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NULL OR p_slot<0
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/grid/tap','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 RETURN farm_v2_terrace.commit_private_primary_tap_v1(p_actor,p_request,p_team,p_week,p_layer,p_slot,false);
END $manual$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Install only on the closed candidate after native sources and owner checks.

DO $preflight$
DECLARE w regprocedure:=to_regprocedure('farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint)');
 t regprocedure:=to_regprocedure('farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)');
 c regprocedure:=to_regprocedure('farm_v2_terrace.lock_primary_core_paid_permit_v1(uuid,text,uuid)');
 owner_oid oid;
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF w IS NULL OR t IS NULL OR c IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND NOT enabled)
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN (w,t,c) AND proowner<>owner_oid)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR has_function_privilege('farm_v2_runtime',t,'EXECUTE') OR has_function_privilege('farm_v2_runtime',c,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_MANUAL_GRANT_CLOSED_BASE_REQUIRED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $manual$
DECLARE receipt jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL
 OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_request LIKE 'auto-hunt:v1:%'
 OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NULL OR p_slot<0
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/grid/tap','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- Verify the exact passed operation, including its OPEN Core row, before
 -- the canonical writer may return a receipt or acquire a mutation scope.
 PERFORM farm_v2_terrace.lock_primary_core_paid_permit_v1(p_actor,p_request,p_attempt);
 receipt:=farm_v2_terrace.commit_private_primary_tap_v1(p_actor,p_request,p_team,p_week,p_layer,p_slot,false);
 IF receipt->>'status'='ok' THEN
  -- Flush the verified source checks as the definer, after the tap receipt
  -- exists and before returning to the restricted runtime role at COMMIT.
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,
   farm_v2_terrace.native_primary_amplification_after_receipt,
   farm_v2_terrace.native_layer_clear_receipt_v1,
   farm_v2_terrace.native_mark_effects_verified_after_receipt,
   terrace_chest.native_chest_tap_source_at_commit IMMEDIATE;
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,
   farm_v2_terrace.native_primary_amplification_after_receipt,
   farm_v2_terrace.native_layer_clear_receipt_v1,
   farm_v2_terrace.native_mark_effects_verified_after_receipt,
   terrace_chest.native_chest_tap_source_at_commit DEFERRED;
 END IF;
 RETURN receipt;
END $manual$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint)
 TO farm_v2_runtime;

COMMIT;
