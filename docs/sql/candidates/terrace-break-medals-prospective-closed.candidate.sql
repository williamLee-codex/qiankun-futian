-- Closed candidate: immutable zero-history proof from authoritative stores, not
-- an actor watermark. No fabricated prior award, claim, or history; no payout.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_break_medals_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('public.farm_v2_read_break_championships_v1(uuid)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.break_mail_bundle_v1(uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.immutable()') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton AND NOT enabled AND first_week IS NULL AND policy_id IS NULL)
 THEN RAISE EXCEPTION 'TERRACE_MEDAL_CLOSED_BASE_REQUIRED'; END IF;
END $guard$;
-- Lock against any concurrent insertion before taking the baseline proof.
LOCK TABLE farm_v2_terrace_sealed_private.rank_receipt,farm_v2_terrace_sealed_private.rank_receipt_item,
 farm_v2_terrace_sealed_private.awards,farm_v2_rank.reward_mail_grants,farm_v2_rank.reward_mail_intents,
 farm_v2_terrace_sealed_private.source_watermark IN SHARE ROW EXCLUSIVE MODE;
DO $baseline$
BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt_item)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards WHERE source_kind='rank')
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants WHERE delivery_key LIKE 'farm_v2.terrace.break:%')
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_intents WHERE delivery_key LIKE 'farm_v2.terrace.break:%')
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.source_watermark WHERE source_kind='rank')
 THEN RAISE EXCEPTION 'TERRACE_MEDAL_HISTORICAL_COVERAGE_REQUIRED'; END IF;
END $baseline$;
CREATE TABLE farm_v2_terrace_sealed_private.break_medal_origin_proof_v1(
 singleton boolean PRIMARY KEY CHECK(singleton), verified_at timestamptz NOT NULL,
 earliest_week date NOT NULL CHECK(extract(isodow FROM earliest_week)=1)
);
INSERT INTO farm_v2_terrace_sealed_private.break_medal_origin_proof_v1
 SELECT true,statement_timestamp(),(date_trunc('week',statement_timestamp() AT TIME ZONE 'Asia/Taipei'-interval '5 hours')::date+7);
ALTER TABLE farm_v2_terrace_sealed_private.break_medal_origin_proof_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_sealed_private.break_medal_origin_proof_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER break_medal_origin_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.break_medal_origin_proof_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE FUNCTION public.farm_v2_read_break_championships_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
DECLARE owner uuid; first_ date; current_ date; wins bigint;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR session_user<>'farm_v2_runtime' OR p_actor IS NULL THEN RETURN NULL; END IF;
 owner:=public.farm_v2_resolve_verified_wallet_owner(p_actor::text);
 IF owner IS DISTINCT FROM p_actor THEN RETURN NULL; END IF;
 SELECT p.first_week INTO first_ FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 p
 CROSS JOIN farm_v2_terrace_sealed_private.break_medal_origin_proof_v1 b
 WHERE p.singleton AND b.singleton AND p.enabled AND p.first_week>=b.earliest_week;
 IF first_ IS NULL THEN RETURN NULL; END IF;
 current_:=date_trunc('week',statement_timestamp() AT TIME ZONE 'Asia/Taipei'-interval '5 hours')::date;
 IF first_>current_ THEN RETURN NULL; END IF;
 -- Every due prospective week must have an authoritative frozen/prepared result,
 -- including an empty week, never infer a missing row as zero wins.
 IF EXISTS(SELECT FROM generate_series(first_::timestamp,(current_-7)::timestamp,interval '7 days') w
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.break_week_snapshot_v1 s
   JOIN farm_v2_terrace_sealed_private.break_chest_prepared_v1 p USING(week)
   WHERE s.week=w::date AND s.cutoff<=statement_timestamp() AND p.settlement_sha=s.snapshot_sha256
   AND p.receipt_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt r WHERE r.board='breaks' AND r.week_key=s.week)))
 THEN RETURN NULL; END IF;
 -- Prior history must remain empty. New claims must reconcile with exact
 -- canonical bundle, actual rank receipt, and every sealed award item.
 IF EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt WHERE week_key<first_ OR week_key>=current_)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards a WHERE a.source_kind='rank' AND NOT EXISTS(
   SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r JOIN farm_v2_terrace_sealed_private.rank_receipt_item i USING(payout_id)
   JOIN farm_v2_rank.reward_mail_grants g ON g.delivery_key='farm_v2.terrace.break:'||r.payout_id::text
   WHERE g.recipient=r.owner_id AND g.bundle=farm_v2_terrace_sealed_private.break_mail_bundle_v1(r.payout_id)
   AND (a.source_id,a.ordinal,a.owner_id,a.tier,a.reward,a.amount,a.pool_version,a.awarded_at)=(r.payout_id,i.ordinal,r.owner_id,i.tier,i.reward,i.amount,i.pool_version,r.locked_at)))
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants g WHERE g.delivery_key LIKE 'farm_v2.terrace.break:%' AND NOT EXISTS(
   SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r WHERE g.delivery_key='farm_v2.terrace.break:'||r.payout_id::text
   AND g.recipient=r.owner_id AND g.bundle=farm_v2_terrace_sealed_private.break_mail_bundle_v1(r.payout_id)
   AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item i WHERE i.payout_id=r.payout_id)
   AND NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt_item i WHERE i.payout_id=r.payout_id AND NOT EXISTS(
    SELECT FROM farm_v2_terrace_sealed_private.awards a WHERE a.source_kind='rank'
    AND (a.source_id,a.ordinal,a.owner_id,a.tier,a.reward,a.amount,a.pool_version,a.awarded_at)=(r.payout_id,i.ordinal,r.owner_id,i.tier,i.reward,i.amount,i.pool_version,r.locked_at)))))
 THEN RETURN NULL; END IF;
 SELECT count(DISTINCT r.week_key) INTO wins FROM farm_v2_terrace_sealed_private.rank_receipt r
 JOIN farm_v2_rank.reward_mail_grants g ON g.delivery_key='farm_v2.terrace.break:'||r.payout_id::text AND g.recipient=r.owner_id
 WHERE r.owner_id=owner AND r.board='breaks' AND r.place=1 AND r.week_key>=first_ AND r.week_key<current_
 AND r.locked_at>=((r.week_key+7)+time '05:00') AT TIME ZONE 'Asia/Taipei' AND r.locked_at<=statement_timestamp();
 RETURN jsonb_build_object('authority','eligible_settled_break_championships','actorId',p_actor,'wins',wins);
END $read$;
REVOKE ALL ON FUNCTION public.farm_v2_read_break_championships_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_read_break_championships_v1(uuid) TO farm_v2_runtime;
COMMIT;
