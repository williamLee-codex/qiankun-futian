-- Owner-reviewed private contract. Not a migration, producer, or opening endpoint.
SAVEPOINT terrace_sealed_store;
CREATE SCHEMA farm_v2_terrace_sealed_private;
REVOKE ALL ON SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC;
CREATE TABLE farm_v2_terrace_sealed_private.awards(
 id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 source_kind text NOT NULL CHECK(source_kind IN ('tap','rank')),
 source_id uuid NOT NULL, ordinal smallint NOT NULL CHECK(ordinal>0),
 awarded_at timestamptz NOT NULL CHECK(isfinite(awarded_at)),
 tier text CHECK(tier IN ('F','L','X')), reward text, amount integer,
 pool_version integer NOT NULL CHECK(pool_version>0),
 PRIMARY KEY(source_kind,source_id,ordinal),
 UNIQUE(owner_id,id,source_kind),
 CHECK(source_kind<>'tap' OR ordinal=1),
 CHECK((tier IS NULL AND source_kind='tap' AND reward IS NULL AND amount IS NULL)
       OR (tier IS NOT NULL AND reward IS NOT NULL AND amount IS NOT NULL AND amount>0))
);
CREATE INDEX ON farm_v2_terrace_sealed_private.awards(owner_id,source_kind);
-- Import evidence of already completed native openings only. No function writes this table.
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
-- Caller is the private schema owner; p_actor is never supplied by a public client.
-- Count only the caller-specified, fully attested checkpoint, explicitly as-of.
CREATE FUNCTION farm_v2_terrace_sealed_private.count_mine(p_actor text,p_snapshot uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE a uuid; cut timestamptz; proofs integer; counts jsonb;
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 a:=public.farm_v2_resolve_verified_wallet_owner(p_actor);
 IF a IS NULL OR p_snapshot IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT count(*),min(through_at) INTO proofs,cut
 FROM farm_v2_terrace_sealed_private.source_watermark WHERE owner_id=a AND snapshot_id=p_snapshot
 HAVING min(through_at)=max(through_at);
 IF proofs IS DISTINCT FROM 2 OR cut>statement_timestamp() OR EXISTS(
  SELECT FROM farm_v2_terrace_sealed_private.awards WHERE owner_id=a AND awarded_at>cut
  UNION ALL
  SELECT FROM farm_v2_terrace_sealed_private.opened_evidence WHERE owner_id=a AND opened_at>cut
 ) THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT coalesce(jsonb_object_agg(tier,n),'{}') INTO counts FROM (
  SELECT c.tier,count(*) n FROM farm_v2_terrace_sealed_private.awards c
  WHERE c.owner_id=a AND c.tier IS NOT NULL AND NOT EXISTS(
    SELECT FROM farm_v2_terrace_sealed_private.opened_evidence o WHERE o.chest_id=c.id)
  GROUP BY c.tier
 ) q;
 RETURN jsonb_build_object('status','ok','sealed',counts,'as_of',cut);
END $$;
ALTER TABLE farm_v2_terrace_sealed_private.awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.opened_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.source_watermark ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace_sealed_private FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','farm_v2_runtime') LOOP
  EXECUTE format('REVOKE ALL ON SCHEMA farm_v2_terrace_sealed_private FROM %I',r);
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_sealed_private FROM %I',r);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA farm_v2_terrace_sealed_private FROM %I',r);
  EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace_sealed_private FROM %I',r);
 END LOOP;
END $$;
RELEASE SAVEPOINT terrace_sealed_store;
