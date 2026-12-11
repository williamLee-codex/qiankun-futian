BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Dormant by default; this migration never touches players or issues rewards.
DO $preflight$
BEGIN
 IF to_regprocedure('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_rewards.settle_chaos_crystal(text,boolean)') IS NULL
 OR to_regprocedure('farm_v2_rewards.earth_pot_voucher_quantity(uuid)') IS NULL
 OR to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)') IS NOT NULL
 OR (SELECT count(*) FROM core.mail_asset_catalog WHERE provider='farm_v2' AND allowed_source='farm_v2' AND max_quantity>=3
    AND asset_key IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot'))<>2
 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_SCHEMA_DRIFT'; END IF;
END $preflight$;

CREATE TABLE farm_v2_rewards.chaos_crystal_inbox_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enqueue_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_rewards.chaos_crystal_inbox_config DEFAULT VALUES;
CREATE TABLE farm_v2_rewards.chaos_crystal_mail (
 owner_id uuid NOT NULL,
 cycle_no bigint NOT NULL,
 message_id uuid NOT NULL UNIQUE REFERENCES core.mail_messages(notification_id) ON DELETE RESTRICT,
 PRIMARY KEY(owner_id,cycle_no),
 FOREIGN KEY(owner_id,cycle_no) REFERENCES farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_mail_claim (
 attachment_id uuid PRIMARY KEY REFERENCES core.mail_attachments(id) ON DELETE RESTRICT,
 message_id uuid NOT NULL REFERENCES farm_v2_rewards.chaos_crystal_mail(message_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 asset_key text NOT NULL CHECK (asset_key IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot')),
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 3),
 UNIQUE(message_id,asset_key)
);
CREATE INDEX chaos_crystal_mail_voucher_owner_idx ON farm_v2_rewards.chaos_crystal_mail_claim(owner_id)
 WHERE asset_key='farm_v2.random_earth_pot';
ALTER TABLE farm_v2_rewards.chaos_crystal_inbox_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_mail_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.chaos_crystal_inbox_config,farm_v2_rewards.chaos_crystal_mail,
 farm_v2_rewards.chaos_crystal_mail_claim FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.queue_chaos_crystal_cycle(p_owner uuid,p_cycle bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $enqueue$
DECLARE v_cycle farm_v2_rewards.chaos_crystal_cycle%ROWTYPE; v_attachments jsonb; v_mail uuid;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_inbox_config WHERE singleton AND enqueue_enabled)
 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery WHERE owner_id=p_owner AND cycle_no=p_cycle)
 OR EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail WHERE owner_id=p_owner AND cycle_no=p_cycle)
 THEN RETURN false; END IF;
 SELECT c.* INTO v_cycle FROM farm_v2_rewards.chaos_crystal_cycle c WHERE c.owner_id=p_owner AND c.cycle_no=p_cycle;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_CRYSTAL_CYCLE_UNKNOWN'; END IF;
 v_attachments:=jsonb_build_array(jsonb_build_object('assetKey','farm_v2.chaos_seed','quantity',v_cycle.chaos_seeds));
 IF v_cycle.earth_vouchers>0 THEN
  v_attachments:=v_attachments||jsonb_build_array(jsonb_build_object('assetKey','farm_v2.random_earth_pot','quantity',v_cycle.earth_vouchers));
 END IF;
 v_mail:=core.inbox_enqueue(p_owner,'farm_v2','chaos-crystal:v1:'||p_cycle,'cycle_reward',
   '混沌晶華・展示週期獎勵','混沌晶華已完成一個展示週期。請在站內信領取附件；混沌種子入福田倉庫，隨機地級盆栽符入乾坤寶囊。',
   v_attachments,'normal',v_cycle.completed_at,NULL);
 INSERT INTO farm_v2_rewards.chaos_crystal_mail(owner_id,cycle_no,message_id) VALUES(p_owner,p_cycle,v_mail)
 ON CONFLICT(owner_id,cycle_no) DO NOTHING;
 RETURN FOUND;
END $enqueue$;

-- The existing display trigger only records earned cycles, never calls
-- the inbox. An inbox failure cannot block the player's display mutation.
-- Authenticated settlement and the operator sweep drain this durable outbox.

-- Keep old callers safe: the compatibility flag can never credit assets.
-- An active timer may settle without mail during an operator pause, and its
-- persistent earned cycle remains available to enqueue after resume.
CREATE OR REPLACE FUNCTION farm_v2_rewards.settle_chaos_crystal(p_user text,p_deliver boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $settle$
DECLARE v_cutover timestamptz; v_owner uuid; v_now timestamptz; v_grade text;
 v_player public.farm_v2_player_state%ROWTYPE; v_timer farm_v2_rewards.chaos_crystal_timer%ROWTYPE;
 v_pending bigint; v_queued_cycle bigint; v_rewards jsonb; v_status text:='ready';
BEGIN
 SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
 IF v_cutover IS NULL THEN RETURN jsonb_build_object('status','not_active'); END IF;
 SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user);
 IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;

 v_now:=clock_timestamp();
 v_grade:=farm_v2_rewards.chaos_crystal_displayed(v_player.warehouse_state)->>'grade';
 v_timer:=farm_v2_rewards.chaos_crystal_advance(v_owner,v_grade,v_grade,v_now,
    greatest(v_cutover,coalesce(v_player.first_farm_entered_at,v_player.updated_at)));
 FOR v_queued_cycle IN
   SELECT c.cycle_no FROM farm_v2_rewards.chaos_crystal_cycle c
   WHERE c.owner_id=v_owner
    AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery d WHERE d.owner_id=c.owner_id AND d.cycle_no=c.cycle_no)
    AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail m WHERE m.owner_id=c.owner_id AND m.cycle_no=c.cycle_no)
   ORDER BY c.cycle_no LIMIT 20
 LOOP
   BEGIN
     PERFORM farm_v2_rewards.queue_chaos_crystal_cycle(v_owner,v_queued_cycle);
   EXCEPTION WHEN OTHERS THEN
     -- Keep the completed cycle; a retry cannot send a duplicate after a
     -- partial failure because enqueue and receipt are one subtransaction.
     v_status:='recovery_required';
   END;
 END LOOP;
 SELECT count(*) INTO v_pending FROM farm_v2_rewards.chaos_crystal_cycle c
 WHERE c.owner_id=v_owner
  AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery d WHERE d.owner_id=c.owner_id AND d.cycle_no=c.cycle_no)
  AND NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail m WHERE m.owner_id=c.owner_id AND m.cycle_no=c.cycle_no);
 SELECT jsonb_build_object('chaosSeeds',seeds,'earthPotVouchers',vouchers) INTO v_rewards
 FROM farm_v2_rewards.chaos_crystal_reward(v_timer.displayed_grade);
 RETURN jsonb_build_object('status',v_status,'displayedGrade',v_timer.displayed_grade,
   'completedCycles',v_timer.completed_cycles,'remainingActiveMs',2592000000-v_timer.accrued_ms,
   'cycleRewards',v_rewards,'pendingCycles',v_pending,'deliveredCycles',0);
END $settle$;

-- Private Core adapter. Verify the actual, unclaimed attachment belongs to
-- the authenticated actor and one exact earned cycle before settling assets.
CREATE FUNCTION farm_v2_rewards.inbox_grant(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $grant$
DECLARE v_player public.farm_v2_player_state%ROWTYPE; v_seed_json jsonb; v_existing bigint; v_message uuid;
BEGIN
 IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor
 OR p_asset_key IS NULL OR p_asset_key NOT IN ('farm_v2.chaos_seed','farm_v2.random_earth_pot')
 OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_INVALID_CLAIM'; END IF;
 SELECT m.message_id INTO v_message FROM core.mail_attachments a
 JOIN farm_v2_rewards.chaos_crystal_mail m ON m.message_id=a.message_id
 JOIN farm_v2_rewards.chaos_crystal_cycle c USING(owner_id,cycle_no)
 JOIN core.mail_messages e ON e.notification_id=a.message_id
 JOIN core.users u ON u.id=e.recipient_core_id
 WHERE a.id=p_attachment AND a.claimed_at IS NULL AND a.asset_key=p_asset_key AND a.quantity=p_quantity
  AND m.owner_id=p_actor AND u.auth_user_id=p_actor AND u.status='active'
  AND e.source='farm_v2' AND e.kind='cycle_reward' AND e.source_key='chaos-crystal:v1:'||m.cycle_no
  AND p_quantity=CASE p_asset_key WHEN 'farm_v2.chaos_seed' THEN c.chaos_seeds ELSE c.earth_vouchers END;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_ATTACHMENT_NOT_OWNED'; END IF;
 SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_UNVERIFIED_ACTOR'; END IF;
 IF EXISTS (SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_actor::text
 AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
 AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
  RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED';
 END IF;
 INSERT INTO farm_v2_rewards.chaos_crystal_mail_claim(attachment_id,message_id,owner_id,asset_key,quantity)
 VALUES(p_attachment,v_message,p_actor,p_asset_key,p_quantity) ON CONFLICT(attachment_id) DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_asset_key='farm_v2.chaos_seed' THEN
  v_seed_json:=v_player.warehouse_state#>'{seeds,6}';
  IF jsonb_typeof(v_player.warehouse_state->'seeds') IS DISTINCT FROM 'object'
  OR (v_seed_json IS NOT NULL AND (jsonb_typeof(v_seed_json)<>'number' OR v_seed_json::text !~ '^[0-9]{1,10}$'))
  THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_WAREHOUSE'; END IF;
  v_existing:=coalesce(v_seed_json::text::bigint,0);
  IF v_existing+p_quantity>2147483647 THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_SEED_OVERFLOW'; END IF;
  UPDATE public.farm_v2_player_state SET
    warehouse_state=jsonb_set(v_player.warehouse_state,'{seeds,6}',to_jsonb(v_existing+p_quantity)),
    updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_actor::text;
 END IF;
END $grant$;

-- Existing awarded vouchers stay valid; only a successfully claimed inbox
-- attachment contributes a new voucher quantity to the same balance.
CREATE OR REPLACE FUNCTION farm_v2_rewards.earth_pot_voucher_quantity(p_owner uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path='' AS $balance$
 SELECT (SELECT COALESCE(sum(quantity),0) FROM farm_v2_rewards.chaos_crystal_earth_voucher_award WHERE owner_id=p_owner)
      + (SELECT COALESCE(sum(quantity),0) FROM farm_v2_rewards.chaos_crystal_mail_claim WHERE owner_id=p_owner AND asset_key='farm_v2.random_earth_pot')
      - (SELECT count(*) FROM farm_v2_rewards.chaos_crystal_earth_voucher_spend WHERE owner_id=p_owner)
$balance$;

-- A bounded offline sweeper reuses the existing Farm operator cron endpoint.
-- Record only the retry window, not a raw database error or member payload.
CREATE TABLE farm_v2_rewards.chaos_crystal_mail_retry (
 user_id text PRIMARY KEY REFERENCES public.farm_v2_player_state(user_id) ON DELETE CASCADE,
 retry_after timestamptz NOT NULL
);
ALTER TABLE farm_v2_rewards.chaos_crystal_mail_retry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.chaos_crystal_mail_retry FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_rewards.sweep_chaos_crystal_inbox(p_limit integer DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $sweep$
DECLARE v_cutover timestamptz; v_user text; v_result jsonb; v_now timestamptz:=clock_timestamp(); v_processed integer:=0; v_failed integer:=0;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'FARM_CRYSTAL_INBOX_INVALID_SWEEP_LIMIT'; END IF;
 IF NOT EXISTS (SELECT 1 FROM farm_v2_rewards.chaos_crystal_inbox_config WHERE singleton AND enqueue_enabled) THEN
  RETURN jsonb_build_object('status','paused','processed',0,'failed',0); END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm_v2.crystal_inbox.sweep',0)) THEN
  RETURN jsonb_build_object('status','busy','processed',0,'failed',0); END IF;
 SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
 IF v_cutover IS NULL THEN RETURN jsonb_build_object('status','paused','processed',0,'failed',0); END IF;
 FOR v_user IN
  WITH candidates AS MATERIALIZED (
   SELECT t.owner_id::text AS user_id FROM farm_v2_rewards.chaos_crystal_timer t
   WHERE t.displayed_grade IS NOT NULL AND
     t.settled_at+((2592000000-t.accrued_ms)*interval '1 millisecond')<=v_now
   UNION
   SELECT c.owner_id::text FROM farm_v2_rewards.chaos_crystal_cycle c
   WHERE NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail m WHERE m.owner_id=c.owner_id AND m.cycle_no=c.cycle_no)
     AND NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_delivery d WHERE d.owner_id=c.owner_id AND d.cycle_no=c.cycle_no)
   UNION
   SELECT p.user_id FROM public.farm_v2_player_state p
   WHERE v_cutover<=v_now-interval '720 hours'
    AND greatest(v_cutover,coalesce(p.first_farm_entered_at,p.updated_at))<=v_now-interval '720 hours'
    AND NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_timer t WHERE t.owner_id::text=p.user_id)
    AND farm_v2_rewards.chaos_crystal_displayed(p.warehouse_state) IS NOT NULL
  )
  SELECT p.user_id FROM candidates q JOIN public.farm_v2_player_state p USING(user_id)
  WHERE NOT EXISTS(SELECT 1 FROM farm_v2_rewards.chaos_crystal_mail_retry r WHERE r.user_id=p.user_id AND r.retry_after>v_now)
  ORDER BY p.user_id LIMIT p_limit FOR UPDATE OF p SKIP LOCKED
 LOOP
  BEGIN
   v_result:=farm_v2_rewards.settle_chaos_crystal(v_user,false);
   IF v_result->>'status'='ready' THEN
     v_processed:=v_processed+1;
   ELSE
     INSERT INTO farm_v2_rewards.chaos_crystal_mail_retry(user_id,retry_after) VALUES(v_user,v_now+interval '30 minutes')
     ON CONFLICT(user_id) DO UPDATE SET retry_after=EXCLUDED.retry_after;
     v_failed:=v_failed+1;
   END IF;
  EXCEPTION WHEN OTHERS THEN
   INSERT INTO farm_v2_rewards.chaos_crystal_mail_retry(user_id,retry_after) VALUES(v_user,v_now+interval '30 minutes')
   ON CONFLICT(user_id) DO UPDATE SET retry_after=EXCLUDED.retry_after;
   v_failed:=v_failed+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('status','ready','processed',v_processed,'failed',v_failed);
END $sweep$;

REVOKE ALL ON FUNCTION farm_v2_rewards.queue_chaos_crystal_cycle(uuid,bigint),
 farm_v2_rewards.inbox_grant(uuid,uuid,text,integer),farm_v2_rewards.sweep_chaos_crystal_inbox(integer) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.sweep_chaos_crystal_inbox(integer) TO farm_v2_runtime;
COMMIT;
