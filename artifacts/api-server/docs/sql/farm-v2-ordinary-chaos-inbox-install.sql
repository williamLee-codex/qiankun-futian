BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Install dormant, without changing any player, cycle, attachment or balance.
DO $preflight$
BEGIN
 IF to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)') IS NULL
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)'))
    IS DISTINCT FROM '4795b575d74658b97d735d433a54c24f'
 OR to_regprocedure('public.farm_v2_effective_paid_crystals(uuid)') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM core.mail_asset_catalog WHERE asset_key='farm_v2.chaos_seed'
   AND provider='farm_v2' AND allowed_source='farm_v2' AND max_quantity>=3)
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_SCHEMA_DRIFT'; END IF;
END $preflight$;

CREATE TABLE farm_v2_rewards.ordinary_chaos_inbox_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 activated_at timestamptz, enqueue_enabled boolean NOT NULL DEFAULT false,
 CHECK(NOT enqueue_enabled OR activated_at IS NOT NULL)
);
INSERT INTO farm_v2_rewards.ordinary_chaos_inbox_config DEFAULT VALUES;
CREATE TABLE farm_v2_rewards.ordinary_chaos_mail (
 owner_id uuid NOT NULL, cycle_no bigint,
 source_key text GENERATED ALWAYS AS (CASE WHEN cycle_no IS NULL THEN 'ordinary-chaos-72h:v2:legacy'
    ELSE 'ordinary-chaos-72h:v2:cycle:'||cycle_no::text END) STORED,
 message_id uuid NOT NULL UNIQUE, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 3),
 CHECK(cycle_no IS NULL OR (cycle_no>0 AND quantity=1)),
 PRIMARY KEY(owner_id,source_key)
);
-- The audit receipts survive Core's retention purge. No foreign key blocks it.
CREATE TABLE farm_v2_rewards.ordinary_chaos_mail_claim (
 attachment_id uuid PRIMARY KEY, message_id uuid NOT NULL UNIQUE
   REFERENCES farm_v2_rewards.ordinary_chaos_mail(message_id),
 owner_id uuid NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 3)
);
CREATE TABLE farm_v2_rewards.ordinary_chaos_retry (
 user_id text PRIMARY KEY, retry_after timestamptz NOT NULL
);
ALTER TABLE farm_v2_rewards.ordinary_chaos_inbox_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.ordinary_chaos_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.ordinary_chaos_mail_claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.ordinary_chaos_retry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.ordinary_chaos_inbox_config,farm_v2_rewards.ordinary_chaos_mail,
 farm_v2_rewards.ordinary_chaos_mail_claim,farm_v2_rewards.ordinary_chaos_retry FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.ordinary_chaos_inbox_mode() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $mode$
 SELECT CASE WHEN activated_at IS NULL THEN 'legacy'
             WHEN enqueue_enabled THEN 'inbox' ELSE 'paused' END
 FROM farm_v2_rewards.ordinary_chaos_inbox_config WHERE singleton
$mode$;

-- Once transferred, old application code must not direct-credit later cycles
-- during a rollback. This does not block initial anchor creation, paid-access
-- status changes, claims from existing mail, or updates to other assets.
CREATE FUNCTION farm_v2_rewards.ordinary_chaos_legacy_fence() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fence$
BEGIN
 IF current_user='farm_v2_runtime' AND OLD.chaos_seed_state IS NOT NULL
 AND NEW.chaos_seed_state IS DISTINCT FROM OLD.chaos_seed_state
 AND farm_v2_rewards.ordinary_chaos_inbox_mode()<>'legacy'
 THEN RAISE EXCEPTION 'FARM_CHAOS_USE_INBOX'; END IF;
 RETURN NEW;
END $fence$;
CREATE TRIGGER farm_v2_ordinary_chaos_legacy_fence BEFORE UPDATE OF chaos_seed_state
 ON public.farm_v2_player_state FOR EACH ROW EXECUTE FUNCTION farm_v2_rewards.ordinary_chaos_legacy_fence();

CREATE FUNCTION farm_v2_rewards.queue_ordinary_chaos(p_user text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $queue$
DECLARE cfg farm_v2_rewards.ordinary_chaos_inbox_config%ROWTYPE;
 p public.farm_v2_player_state%ROWTYPE; owner uuid; pending_inbox bigint;
 anchor bigint; cursor_no bigint; target bigint; old_end bigint; resume_after bigint; next_cursor bigint;
 held integer; legacy_award integer; queued integer:=0; current_cycle bigint; mail uuid; now_at timestamptz;
BEGIN
 SELECT * INTO STRICT cfg FROM farm_v2_rewards.ordinary_chaos_inbox_config WHERE singleton FOR SHARE;
 IF cfg.activated_at IS NULL THEN RETURN jsonb_build_object('status','legacy'); END IF;
 IF NOT cfg.enqueue_enabled THEN RETURN jsonb_build_object('status','paused'); END IF;
 owner := public.farm_v2_resolve_verified_wallet_owner(p_user);
 IF owner IS NULL OR owner::text<>p_user THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 -- Serialize against the same Core paid/refund authority without waiting on
 -- another operation holding that lock. Never trust cached paid-crystal data.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm-v2-paid:'||owner::text,0))
 THEN RETURN jsonb_build_object('status','busy'); END IF;
 IF public.farm_v2_effective_paid_crystals(owner)<600
 THEN RETURN jsonb_build_object('status','ineligible'); END IF;
 SELECT * INTO p FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','busy'); END IF;
 IF p.chaos_seed_state IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.farm_v2_land WHERE user_id=p_user AND land_id=6 AND access_active)
 THEN RETURN jsonb_build_object('status','ineligible'); END IF;
 IF coalesce(p.chaos_seed_state->>'anchorAt','') !~ '^[0-9]{1,15}$'
 OR coalesce(p.chaos_seed_state->>'processedCycle','') !~ '^[0-9]{1,12}$'
 OR coalesce(p.chaos_seed_state->>'pending','') !~ '^[0-3]$'
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_STATE'; END IF;
 anchor := (p.chaos_seed_state->>'anchorAt')::bigint;
 cursor_no := (p.chaos_seed_state->>'processedCycle')::bigint;
 held := (p.chaos_seed_state->>'pending')::integer;
 now_at := clock_timestamp();
 target := greatest(0, floor((extract(epoch FROM now_at)*1000-anchor)/259200000)::bigint);
 -- Only cycles strictly before activation use the old three-seed rule.
 -- A tick at the exact cutover timestamp already belongs to the new rule.
 old_end := least(target,greatest(0,ceil((extract(epoch FROM cfg.activated_at)*1000-anchor)/259200000)::bigint-1));
 legacy_award := least(3,held+least(3,greatest(0,old_end-cursor_no)))::integer;
 IF legacy_award>0 THEN
   mail := core.inbox_enqueue(owner,'farm_v2','ordinary-chaos-72h:v2:legacy','cycle_reward',
    '乾坤福田・舊制待領混沌種子','舊制待領混沌種子已保留。領取附件後，種子會存入福田倉庫。',
    jsonb_build_array(jsonb_build_object('assetKey','farm_v2.chaos_seed','quantity',legacy_award)),'normal',NULL,NULL);
   INSERT INTO farm_v2_rewards.ordinary_chaos_mail(owner_id,cycle_no,message_id,quantity)
    VALUES(owner,NULL,mail,legacy_award);
   queued:=legacy_award;
 END IF;
 resume_after:=greatest(cursor_no,old_end);
 -- Bound execution time, never the player's rewards. The cursor advances
 -- only through mail sent in this transaction; older backlog resumes later.
 next_cursor:=greatest(resume_after,least(target,resume_after+20));
 FOR current_cycle IN SELECT generate_series(resume_after+1,next_cursor) LOOP
   mail := core.inbox_enqueue(owner,'farm_v2','ordinary-chaos-72h:v2:cycle:'||current_cycle,'cycle_reward',
    '乾坤福田・混沌種子','第六田的週期混沌種子已送達。領取附件後，種子會存入福田倉庫。',
    jsonb_build_array(jsonb_build_object('assetKey','farm_v2.chaos_seed','quantity',1)),
    'normal',timestamptz 'epoch'+(anchor+259200000::bigint*current_cycle)*interval '1 millisecond',NULL);
   INSERT INTO farm_v2_rewards.ordinary_chaos_mail(owner_id,cycle_no,message_id,quantity)
    VALUES(owner,current_cycle,mail,1);
   queued:=queued+1;
 END LOOP;
 IF queued>0 OR next_cursor<>cursor_no THEN
   UPDATE public.farm_v2_player_state SET
    chaos_seed_state=chaos_seed_state||jsonb_build_object('processedCycle',next_cursor,'pending',0),
    updated_at=greatest(updated_at,now_at) WHERE user_id=p_user;
 END IF;
 SELECT coalesce(sum(a.quantity),0) INTO pending_inbox
 FROM farm_v2_rewards.ordinary_chaos_mail m JOIN core.mail_attachments a USING(message_id)
 WHERE m.owner_id=owner AND a.asset_key='farm_v2.chaos_seed' AND a.claimed_at IS NULL;
 RETURN jsonb_build_object('status','inbox','queued',queued,'pendingInbox',pending_inbox);
END $queue$;

CREATE FUNCTION farm_v2_rewards.sweep_ordinary_chaos_inbox(p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $sweep$
DECLARE mode text:=farm_v2_rewards.ordinary_chaos_inbox_mode(); u text; r jsonb; n integer:=0; failures integer:=0; at_time timestamptz:=clock_timestamp();
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_LIMIT'; END IF;
 IF mode<>'inbox' THEN RETURN jsonb_build_object('status',mode,'processed',0,'failed',0); END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm_v2.ordinary_chaos_inbox.sweep',0))
 THEN RETURN jsonb_build_object('status','busy','processed',0,'failed',0); END IF;
 FOR u IN
  SELECT p.user_id FROM public.farm_v2_player_state p JOIN public.farm_v2_land l USING(user_id)
  WHERE l.land_id=6 AND l.access_active AND p.chaos_seed_state IS NOT NULL
   AND (p.chaos_seed_state->>'pending' IN('1','2','3')
    OR CASE WHEN p.chaos_seed_state->>'anchorAt' ~ '^[0-9]{1,15}$'
        AND p.chaos_seed_state->>'processedCycle' ~ '^[0-9]{1,12}$'
        THEN (p.chaos_seed_state->>'anchorAt')::numeric
        + 259200000::numeric*((p.chaos_seed_state->>'processedCycle')::numeric+1)<=extract(epoch FROM at_time)*1000
        ELSE false END)
   AND NOT EXISTS(SELECT 1 FROM farm_v2_rewards.ordinary_chaos_retry x WHERE x.user_id=p.user_id AND x.retry_after>at_time)
   ORDER BY p.user_id LIMIT p_limit
 LOOP
   BEGIN
     r:=farm_v2_rewards.queue_ordinary_chaos(u);
     IF r->>'status'='inbox' THEN n:=n+1; CONTINUE; END IF;
   EXCEPTION WHEN OTHERS THEN NULL; END;
   INSERT INTO farm_v2_rewards.ordinary_chaos_retry(user_id,retry_after) VALUES(u,at_time+interval '30 minutes')
    ON CONFLICT(user_id) DO UPDATE SET retry_after=EXCLUDED.retry_after;
   failures:=failures+1;
 END LOOP;
 RETURN jsonb_build_object('status','inbox','processed',n,'failed',failures);
END $sweep$;

CREATE FUNCTION farm_v2_rewards.grant_ordinary_chaos_inbox(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $grant$
DECLARE p public.farm_v2_player_state%ROWTYPE; mail uuid; old_qty bigint; seed jsonb;
BEGIN
 IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor OR p_asset_key IS DISTINCT FROM 'farm_v2.chaos_seed'
 OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 3
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_CLAIM'; END IF;
 SELECT m.message_id INTO mail FROM core.mail_attachments a
 JOIN farm_v2_rewards.ordinary_chaos_mail m ON m.message_id=a.message_id
 JOIN core.mail_messages e ON e.notification_id=a.message_id JOIN core.users u ON u.id=e.recipient_core_id
 WHERE a.id=p_attachment AND a.claimed_at IS NULL AND a.asset_key=p_asset_key AND a.quantity=p_quantity
  AND m.quantity=p_quantity AND m.owner_id=p_actor AND u.auth_user_id=p_actor AND u.status='active'
  AND e.source='farm_v2' AND e.kind='cycle_reward' AND e.source_key=m.source_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_MAIL_NOT_OWNED'; END IF;
 SELECT * INTO p FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_UNVERIFIED'; END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_actor::text
 AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
 AND wallet_transaction->'assetPlan' IS NOT NULL) THEN RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED'; END IF;
 seed:=p.warehouse_state#>'{seeds,6}';
 IF jsonb_typeof(p.warehouse_state->'seeds') IS DISTINCT FROM 'object'
 OR (seed IS NOT NULL AND (jsonb_typeof(seed)<>'number' OR seed::text !~ '^[0-9]{1,10}$'))
 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_INVALID_WAREHOUSE'; END IF;
 old_qty:=coalesce(seed::text::bigint,0);
 IF old_qty+p_quantity>2147483647 THEN RAISE EXCEPTION 'FARM_ORDINARY_CHAOS_OVERFLOW'; END IF;
 INSERT INTO farm_v2_rewards.ordinary_chaos_mail_claim(attachment_id,message_id,owner_id,quantity)
 VALUES(p_attachment,mail,p_actor,p_quantity) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(p.warehouse_state,'{seeds,6}',to_jsonb(old_qty+p_quantity)),
  updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_actor::text;
END $grant$;

CREATE OR REPLACE FUNCTION farm_v2_rewards.inbox_grant(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $grant$
DECLARE v_player public.farm_v2_player_state%ROWTYPE; v_seed_json jsonb; v_existing bigint; v_message uuid;
BEGIN
 -- Core uses one Farm provider; dispatch only attachments bound to the
 -- independent ordinary-cycle ledger. The crystal claim path is unchanged.
 IF EXISTS(SELECT 1 FROM core.mail_attachments a JOIN farm_v2_rewards.ordinary_chaos_mail m USING(message_id)
    WHERE a.id=p_attachment) THEN
   PERFORM farm_v2_rewards.grant_ordinary_chaos_inbox(p_actor,p_attachment,p_asset_key,p_quantity);
   RETURN;
 END IF;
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
REVOKE ALL ON FUNCTION farm_v2_rewards.ordinary_chaos_inbox_mode(),farm_v2_rewards.ordinary_chaos_legacy_fence(),
 farm_v2_rewards.queue_ordinary_chaos(text),farm_v2_rewards.sweep_ordinary_chaos_inbox(integer),
 farm_v2_rewards.grant_ordinary_chaos_inbox(uuid,uuid,text,integer),farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.ordinary_chaos_inbox_mode(),
 farm_v2_rewards.queue_ordinary_chaos(text),farm_v2_rewards.sweep_ordinary_chaos_inbox(integer) TO farm_v2_runtime;
COMMIT;
