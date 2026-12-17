-- Read an already finalized 破障榜 award. No winner, reward, watermark or
-- settlement is created here. Install only alongside the reviewed source store.
SAVEPOINT terrace_break_medals_read;
DO $prerequisites$
BEGIN
 IF to_regclass('farm_v2_terrace_sealed_private.rank_receipt') IS NULL
    OR to_regclass('farm_v2_terrace_sealed_private.rank_receipt_item') IS NULL
    OR to_regclass('farm_v2_terrace_sealed_private.awards') IS NULL
    OR to_regclass('farm_v2_terrace_sealed_private.source_watermark') IS NULL
    OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='farm_v2_runtime' AND NOT (rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MEDALS_SOURCE_REQUIRED'; END IF;
END $prerequisites$;
CREATE FUNCTION public.farm_v2_read_break_championships_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
DECLARE owner uuid; through timestamptz; taipei_now timestamp; week_start timestamptz; wins bigint;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR session_user<>'farm_v2_runtime' OR p_actor IS NULL
 THEN RETURN NULL; END IF;
 owner:=public.farm_v2_resolve_verified_wallet_owner(p_actor::text);
 IF owner IS NULL THEN RETURN NULL; END IF;
 taipei_now:=statement_timestamp() AT TIME ZONE 'Asia/Taipei';
 week_start:=(date_trunc('week',taipei_now-interval '5 hours')+interval '5 hours') AT TIME ZONE 'Asia/Taipei';
 SELECT max(w.through_at) INTO through FROM farm_v2_terrace_sealed_private.source_watermark w
 WHERE w.owner_id=owner AND w.source_kind='rank' AND w.through_at<=statement_timestamp();
 IF through IS NULL OR through<week_start THEN RETURN NULL; END IF;
 SELECT count(DISTINCT r.week_key) INTO wins FROM farm_v2_terrace_sealed_private.rank_receipt r
 WHERE r.owner_id=owner AND r.board='breaks' AND r.place=1
  AND r.locked_at>=((r.week_key+7)+time '05:00') AT TIME ZONE 'Asia/Taipei'
  AND r.locked_at<=through
  AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item i
                     WHERE i.payout_id=r.payout_id)
  AND NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt_item i
    WHERE i.payout_id=r.payout_id AND NOT EXISTS(
     SELECT FROM farm_v2_terrace_sealed_private.awards a WHERE a.source_kind='rank'
      AND (a.source_id,a.ordinal,a.owner_id,a.tier,a.reward,a.amount,a.pool_version,a.awarded_at)=
          (r.payout_id,i.ordinal,r.owner_id,i.tier,i.reward,i.amount,i.pool_version,r.locked_at)))
  ;
 RETURN jsonb_build_object('authority','eligible_settled_break_championships','actorId',p_actor,'wins',wins);
END $read$;
REVOKE ALL ON FUNCTION public.farm_v2_read_break_championships_v1(uuid) FROM PUBLIC;
DO $acl$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=r) THEN
    EXECUTE format('REVOKE ALL ON FUNCTION public.farm_v2_read_break_championships_v1(uuid) FROM %I',r);
  END IF;
 END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION public.farm_v2_read_break_championships_v1(uuid) TO farm_v2_runtime;
RELEASE SAVEPOINT terrace_break_medals_read;
