-- Production-shaped source and FIFO delivery. No RNG or public award command:
-- the approved natural/rank producer will install separately and use this
-- immutable ledger. No legacy QA objects or fallback wallet is consulted.
BEGIN;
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
COMMIT;
