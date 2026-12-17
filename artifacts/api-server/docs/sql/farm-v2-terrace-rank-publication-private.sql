-- Private unmounted ingress for independently authorized, immutable publications.
-- No ingest operation is provided. Existing test_settled results are not publication.
SAVEPOINT terrace_rank_admission;
CREATE TABLE farm_v2_terrace_sealed_private.rank_receipt(
 payout_id uuid PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 week_key date NOT NULL CHECK(isfinite(week_key) AND extract(isodow FROM week_key)=1),
 board text NOT NULL CHECK(board IN ('marks','breaks')),
 place int NOT NULL CHECK(place>0),
 settlement_sha text NOT NULL CHECK(settlement_sha ~ '^[0-9a-f]{64}$'),
 authorized_policy_id uuid NOT NULL, item_count smallint NOT NULL CHECK(item_count>0),
 locked_at timestamptz NOT NULL CHECK(isfinite(locked_at)),
 UNIQUE(week_key,board,owner_id)
);
CREATE TABLE farm_v2_terrace_sealed_private.rank_receipt_item(
 payout_id uuid NOT NULL REFERENCES farm_v2_terrace_sealed_private.rank_receipt,
 ordinal smallint NOT NULL CHECK(ordinal>0),
 tier text NOT NULL CHECK(tier IN ('F','L','X')),
 reward text NOT NULL CHECK(length(reward)>0), amount int NOT NULL CHECK(amount>0),
 pool_version int NOT NULL CHECK(pool_version>0),
 PRIMARY KEY(payout_id,ordinal)
);
ALTER TABLE farm_v2_terrace_sealed_private.rank_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.rank_receipt_item ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.rank_receipt
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.rank_receipt_item
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r WHERE r.payout_id=NEW.payout_id AND NEW.ordinal<=r.item_count)
 THEN RAISE EXCEPTION 'TERRACE_RANK_ITEM_ORDINAL'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_rank_item_ordinal BEFORE INSERT ON farm_v2_terrace_sealed_private.rank_receipt_item
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal();
CREATE FUNCTION farm_v2_terrace_sealed_private.check_rank_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.source_kind='rank' AND NOT EXISTS(
   SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r
   JOIN farm_v2_terrace_sealed_private.rank_receipt_item i USING(payout_id)
   WHERE (r.payout_id,i.ordinal,r.owner_id,i.tier,i.reward,i.amount,i.pool_version,r.locked_at)
    =(NEW.source_id,NEW.ordinal,NEW.owner_id,NEW.tier,NEW.reward,NEW.amount,NEW.pool_version,NEW.awarded_at)
    AND r.locked_at<=statement_timestamp() AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item j WHERE j.payout_id=r.payout_id)
 ) THEN RAISE EXCEPTION 'TERRACE_RANK_PUBLICATION_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_rank_receipt BEFORE INSERT ON farm_v2_terrace_sealed_private.awards
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.check_rank_receipt();
CREATE FUNCTION farm_v2_terrace_sealed_private.seal_published_rank(p_payout uuid,p_ordinal smallint) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE p record; c farm_v2_terrace_sealed_private.awards%ROWTYPE;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT r.owner_id,r.locked_at,i.tier,i.reward,i.amount,i.pool_version INTO p
 FROM farm_v2_terrace_sealed_private.rank_receipt r
 JOIN farm_v2_terrace_sealed_private.rank_receipt_item i USING(payout_id)
 WHERE (r.payout_id,i.ordinal)=(p_payout,p_ordinal) AND r.locked_at<=statement_timestamp() AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item j WHERE j.payout_id=r.payout_id);
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||p.owner_id::text,0));
 SELECT * INTO c FROM farm_v2_terrace_sealed_private.awards WHERE (source_kind,source_id,ordinal)=('rank',p_payout,p_ordinal);
 IF NOT FOUND THEN
  INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_kind,source_id,ordinal,awarded_at,tier,reward,amount,pool_version)
  VALUES(p.owner_id,'rank',p_payout,p_ordinal,p.locked_at,p.tier,p.reward,p.amount,p.pool_version) RETURNING * INTO c;
 END IF;
 IF (c.owner_id,c.tier,c.reward,c.amount,c.pool_version,c.awarded_at)
 IS DISTINCT FROM (p.owner_id,p.tier,p.reward,p.amount,p.pool_version,p.locked_at)
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 RETURN jsonb_build_object('status','sealed','chest_id',c.id,'tier',c.tier);
END $$;
REVOKE ALL ON farm_v2_terrace_sealed_private.rank_receipt,farm_v2_terrace_sealed_private.rank_receipt_item FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal(),farm_v2_terrace_sealed_private.check_rank_receipt(),farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint) FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','farm_v2_runtime','farm_terrace_664_preview') LOOP
  EXECUTE format('REVOKE ALL ON farm_v2_terrace_sealed_private.rank_receipt,farm_v2_terrace_sealed_private.rank_receipt_item FROM %I',r);
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal(),farm_v2_terrace_sealed_private.check_rank_receipt(),farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint) FROM %I',r);
 END LOOP;
END $$;
RELEASE SAVEPOINT terrace_rank_admission;
