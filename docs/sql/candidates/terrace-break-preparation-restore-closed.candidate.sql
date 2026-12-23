-- Restore the existing exact private preparation only; formal catalog confirms
-- policy/prepared/function absent while break cutoff and rank receipts exist.
-- No awards, participants, settlement, mail dispatch or schedule are enabled.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_break_chest_restore',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace_sealed_private.break_chest_policy_v1','farm_v2_terrace_sealed_private.break_chest_prepared_v1']) r WHERE to_regclass(r) IS NOT NULL)
 OR to_regprocedure('farm_v2_terrace_sealed_private.prepare_break_chest_v1(date)') IS NOT NULL
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace.break_week_snapshot_v1','farm_v2_terrace.break_week_places_v1','farm_v2_terrace_sealed_private.rank_receipt','farm_v2_terrace_sealed_private.rank_receipt_item']) r WHERE to_regclass(r) IS NULL)
 OR to_regprocedure('farm_v2_terrace_sealed_private.immutable()') IS NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.require_dig_pool_v1()') IS NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.draw_dig_reward_v1(text)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace.freeze_break_week_v1(date)') AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='8ffa21e008f41951a9db19c5ef75bf39e1408c3c5fe669708d9a8959f5996b9f')
 THEN RAISE EXCEPTION 'TERRACE_BREAK_PREPARATION_WRONG_BASE'; END IF;
END $guard$;
-- deploy/farm-v2-api/migrations/terrace-private-break-chest-preparation-v1-up.sql | SHA-256 5110fa8496eb385bb672ebd500071e701c14b12c2c2783818357c0c808b5ae1a
-- Prepare immutable break chest receipts only. The common mailbox must
-- acknowledge delivery before the existing rank sealer publishes spendable
-- awards. Nothing here queues another mail, grants assets or flips a flag.
CREATE TABLE farm_v2_terrace_sealed_private.break_chest_policy_v1(
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 policy_id uuid, first_week date,
 CHECK(NOT enabled OR (policy_id IS NOT NULL AND first_week IS NOT NULL AND
  isfinite(first_week) AND extract(isodow FROM first_week)=1))
);
INSERT INTO farm_v2_terrace_sealed_private.break_chest_policy_v1(singleton) VALUES(true);
CREATE TABLE farm_v2_terrace_sealed_private.break_chest_prepared_v1(
 week date PRIMARY KEY REFERENCES farm_v2_terrace.break_week_snapshot_v1,
 settlement_sha text NOT NULL CHECK(settlement_sha ~ '^[a-f0-9]{64}$'),
 policy_id uuid NOT NULL, prepared_at timestamptz NOT NULL, receipt_count int NOT NULL CHECK(receipt_count>=0)
);
ALTER TABLE farm_v2_terrace_sealed_private.break_chest_policy_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.break_chest_prepared_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_sealed_private.break_chest_policy_v1,farm_v2_terrace_sealed_private.break_chest_prepared_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER break_chest_receipt_preparation_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON farm_v2_terrace_sealed_private.break_chest_prepared_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE FUNCTION farm_v2_terrace_sealed_private.prepare_break_chest_v1(p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $prepare$
DECLARE
 prior farm_v2_terrace_sealed_private.break_chest_prepared_v1%ROWTYPE;
 control farm_v2_terrace_sealed_private.break_chest_policy_v1%ROWTYPE;
 snapshot farm_v2_terrace.break_week_snapshot_v1%ROWTYPE;
 r record; item record; pid uuid; tier_ text; count_ int; i int; n int:=0; atime timestamptz:=statement_timestamp();
BEGIN
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1 OR
  current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','invalid_week'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-break-payout-v1:'||(p_week-date '2000-01-01')::text,0));
 SELECT * INTO prior FROM farm_v2_terrace_sealed_private.break_chest_prepared_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','prepared_for_mail','week',p_week,'receipts',prior.receipt_count,'sha256',prior.settlement_sha); END IF;
 SELECT * INTO control FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton FOR SHARE;
 IF NOT coalesce(control.enabled AND p_week>=control.first_week,false)
 THEN RETURN jsonb_build_object('status','paused'); END IF;
 SELECT * INTO snapshot FROM farm_v2_terrace.break_week_snapshot_v1 WHERE week=p_week;
 IF NOT FOUND OR snapshot.cutoff>atime THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.break_week_places_v1 a
   WHERE week=p_week AND score>=approved_top_ten_threshold AND exact_tie)
 THEN RETURN jsonb_build_object('status','tie_requires_authorized_rule'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.break_week_places_v1 a
   WHERE week=p_week AND score>=approved_top_ten_threshold
   AND public.farm_v2_resolve_verified_wallet_owner(a.actor_id::text) IS DISTINCT FROM a.actor_id)
 THEN RETURN jsonb_build_object('status','owner_unverified'); END IF;
 PERFORM farm_v2_terrace_sealed_private.require_dig_pool_v1();
 FOR r IN SELECT actor_id,place FROM farm_v2_terrace.break_week_places_v1
  WHERE week=p_week AND score>=approved_top_ten_threshold ORDER BY actor_id LOOP
  pid:=gen_random_uuid();
  tier_:=CASE WHEN r.place<=2 THEN 'X' WHEN r.place<=5 THEN 'L' ELSE 'F' END;
  count_:=CASE WHEN r.place=2 THEN 1 ELSE 2 END;
  INSERT INTO farm_v2_terrace_sealed_private.rank_receipt
   VALUES(pid,r.actor_id,p_week,'breaks',r.place,snapshot.snapshot_sha256,control.policy_id,count_,atime);
  FOR i IN 1..count_ LOOP
   SELECT * INTO STRICT item FROM farm_v2_terrace_sealed_private.draw_dig_reward_v1(tier_);
   INSERT INTO farm_v2_terrace_sealed_private.rank_receipt_item VALUES(pid,i,tier_,item.reward,item.amount,item.pool_version);
  END LOOP;
  n:=n+1;
 END LOOP;
 INSERT INTO farm_v2_terrace_sealed_private.break_chest_prepared_v1
 VALUES(p_week,snapshot.snapshot_sha256,control.policy_id,atime,n);
 RETURN jsonb_build_object('status','prepared_for_mail','week',p_week,'receipts',n,'sha256',snapshot.snapshot_sha256);
END $prepare$;
-- The existing Farm award-mail pipeline consumes these receipts; no
-- listener or separate client attachment path is installed here.
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.prepare_break_chest_v1(date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


DO $closed$
BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE enabled OR policy_id IS NOT NULL OR first_week IS NOT NULL)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_prepared_v1)
 THEN RAISE EXCEPTION 'TERRACE_BREAK_PREPARATION_NOT_CLOSED'; END IF;
END $closed$;
COMMIT;
