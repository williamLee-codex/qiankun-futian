-- Synthetic authority rows prove wiring only, not publication or criteria.
DO $$ DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); p uuid:=gen_random_uuid();
 atx timestamptz:=statement_timestamp()-interval '1 min'; s jsonb; r jsonb; s2 jsonb; n int;
BEGIN
 INSERT INTO public.core_wallets(owner_id,status) VALUES(a,'active'),(b,'active');
 IF farm_v2_terrace_sealed_private.seal_published_rank(p,1::smallint)->>'status' IS DISTINCT FROM 'unavailable'
 THEN RAISE EXCEPTION 'UNPUBLISHED_ACCEPTED'; END IF;
 INSERT INTO farm_v2_terrace_sealed_private.rank_receipt VALUES(p,a,'2026-12-14','breaks',1,repeat('a',64),gen_random_uuid(),2,atx);
 IF farm_v2_terrace_sealed_private.seal_published_rank(p,1::smallint)->>'status' IS DISTINCT FROM 'unavailable'
 THEN RAISE EXCEPTION 'UNPUBLISHED_ITEM_ACCEPTED'; END IF;
 INSERT INTO farm_v2_terrace_sealed_private.rank_receipt_item VALUES(p,1,'X','vermilion_fruit',12,1),(p,2,'X','bodhi_fruit',6,1);
 BEGIN
  INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_id,source_kind,ordinal,awarded_at,tier,reward,amount,pool_version)
  VALUES(b,p,'rank',1,atx,'X','vermilion_fruit',12,1);
  RAISE EXCEPTION 'BAD_OWNER_GRANTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_RANK_PUBLICATION_REQUIRED' THEN RAISE; END IF; END;
 s:=farm_v2_terrace_sealed_private.seal_published_rank(p,1::smallint);
 r:=farm_v2_terrace_sealed_private.seal_published_rank(p,1::smallint);
 s2:=farm_v2_terrace_sealed_private.seal_published_rank(p,2::smallint);
 SELECT count(*) INTO n FROM farm_v2_terrace_sealed_private.awards WHERE source_id=p;
 IF s->>'status' IS DISTINCT FROM 'sealed' OR s ? 'reward' OR s ? 'amount'
 OR r IS DISTINCT FROM s
 OR s2->>'status' IS DISTINCT FROM 'sealed' OR s2->>'chest_id' IS NOT DISTINCT FROM s->>'chest_id'
 OR n<>2
 OR has_function_privilege('anon','farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint)','EXECUTE')
 THEN RAISE EXCEPTION 'RANK_SEAL:%,%,%,%',s,r,s2,n; END IF;
 BEGIN
  UPDATE farm_v2_terrace_sealed_private.rank_receipt SET place=2 WHERE payout_id=p;
  RAISE EXCEPTION 'RANK_MUTATION_ALLOWED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_SEALED_IMMUTABLE' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS unpublished and wrong actor denied; two exact immutable rank awards sealed once and hidden until opening; no public grant';
END $$;
ROLLBACK;
