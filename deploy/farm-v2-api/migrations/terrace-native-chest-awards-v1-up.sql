-- Production-shaped source and FIFO delivery. No RNG or public award command:
-- the approved natural/rank producer will install separately and use this
-- immutable ledger. No legacy QA objects or fallback wallet is consulted.
BEGIN;
CREATE SCHEMA terrace_chest;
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
CREATE TABLE terrace_chest.awards(
 seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL,
 source_id uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('tap','rank')),
 ordinal smallint NOT NULL CHECK(ordinal>0),
 awarded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(awarded_at)),
 tier text CHECK(tier IN ('F','L','X')),
 reward text, amount int, pool_version int NOT NULL DEFAULT 1 CHECK(pool_version>0),
 PRIMARY KEY(source_kind,source_id,ordinal),UNIQUE(owner_id,id),
 CHECK(source_kind<>'tap' OR ordinal=1),
 CHECK((tier IS NULL AND source_kind='tap' AND reward IS NULL AND amount IS NULL)
       OR (tier IS NOT NULL AND reward IS NOT NULL AND amount IS NOT NULL
           AND terrace_chest.approved_award_v1(tier,reward,amount)))
);
CREATE INDEX chest_native_fifo_v1 ON terrace_chest.awards(owner_id,tier,awarded_at,seq) WHERE tier IS NOT NULL;
CREATE TABLE terrace_chest.native_open_events(
 chest_id uuid PRIMARY KEY,owner_id uuid NOT NULL,reward text NOT NULL,amount int NOT NULL CHECK(amount>0),
 granted_at timestamptz NOT NULL CHECK(isfinite(granted_at)),
 FOREIGN KEY(owner_id,chest_id) REFERENCES terrace_chest.awards(owner_id,id)
);
CREATE TABLE terrace_chest.open_receipts(
 owner_id uuid NOT NULL,request_id uuid NOT NULL,tier text NOT NULL CHECK(tier IN ('F','L','X')),
 requested int NOT NULL CHECK(requested IN (1,2147483647)),receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(owner_id,request_id)
);
ALTER TABLE terrace_chest.awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_chest.native_open_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE terrace_chest.open_receipts ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION terrace_chest.no_edit_awards_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $immutable$
BEGIN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_IMMUTABLE'; END $immutable$;
CREATE TRIGGER chest_award_native_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.awards
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();
CREATE TRIGGER chest_open_native_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.native_open_events
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();
CREATE TRIGGER chest_request_native_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.open_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();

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
COMMIT;
