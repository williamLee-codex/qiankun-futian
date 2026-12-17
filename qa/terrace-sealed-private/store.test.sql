DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); snap uuid:=gen_random_uuid(); k uuid:=gen_random_uuid();
 atx timestamptz:=statement_timestamp()-interval '1 minute'; c uuid; hit jsonb;
BEGIN
 INSERT INTO auth.users(id) VALUES(a),(b);
 INSERT INTO core.users(auth_user_id,status) VALUES(a,'active'),(b,'active');
 INSERT INTO public.core_wallets(owner_id,status) VALUES(a,'active'),(b,'active');
 INSERT INTO public.farm_v2_player_state(user_id) VALUES(a::text),(b::text);
 INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_kind,source_id,ordinal,awarded_at,tier,reward,amount,pool_version)
 VALUES(a,'rank',k,1,atx,'F','zhu',3,1),(a,'rank',k,2,atx,'F','zhu',4,1),(a,'tap',k,1,atx,NULL,NULL,NULL,1);
 SELECT id INTO STRICT c FROM farm_v2_terrace_sealed_private.awards WHERE source_kind='rank' AND source_id=k AND ordinal=2;
 INSERT INTO farm_v2_terrace_sealed_private.opened_evidence VALUES(c,a,'rank',gen_random_uuid(),1,atx);
 INSERT INTO farm_v2_terrace_sealed_private.source_watermark VALUES(a,'tap',snap,gen_random_uuid(),atx);
 IF farm_v2_terrace_sealed_private.count_mine(a::text,snap)->>'status' IS DISTINCT FROM 'unavailable'
 THEN RAISE EXCEPTION 'MISSING_SOURCE_NOT_CLOSED'; END IF;
 INSERT INTO farm_v2_terrace_sealed_private.source_watermark VALUES(a,'rank',snap,gen_random_uuid(),atx);
 hit:=farm_v2_terrace_sealed_private.count_mine(a::text,snap);
 IF hit->'sealed' IS DISTINCT FROM '{"F":1}'::jsonb OR hit ? 'reward'
 OR farm_v2_terrace_sealed_private.count_mine(b::text,snap)->>'status' IS DISTINCT FROM 'unavailable'
 OR farm_v2_terrace_sealed_private.count_mine('unknown',snap)->>'status' IS DISTINCT FROM 'unavailable'
 OR has_function_privilege('anon','farm_v2_terrace_sealed_private.count_mine(text,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'SEALED_COUNT_INVALID:%',hit; END IF;
 BEGIN
  UPDATE farm_v2_terrace_sealed_private.awards SET amount=99 WHERE id=c;
  RAISE EXCEPTION 'ANCHOR';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_SEALED_IMMUTABLE' THEN RAISE; END IF; END;
 BEGIN
  INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_kind,source_id,ordinal,awarded_at,tier,reward,amount,pool_version)
  VALUES(a,'rank',gen_random_uuid(),1,atx,'F','zhu',3,1);
  RAISE EXCEPTION 'ANCHOR';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TERRACE_SEALED_CHECKPOINT_PINNED' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS immutable provenance/state, sealed-only counts after both watermarks, no public grants or fictional zero';
END $$;
ROLLBACK;
