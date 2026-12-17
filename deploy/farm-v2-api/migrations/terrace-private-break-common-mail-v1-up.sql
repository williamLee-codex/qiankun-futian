-- Reuse the shared, existing Farm rank bundle attachment. The existing
-- core enqueue/claim functions, sender grants, and old reward branch are
-- not replaced. Install only after the digest-verified compatibility check.
BEGIN;
CREATE FUNCTION farm_v2_terrace_sealed_private.break_mail_bundle_v1(p_payout uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $bundle$
 SELECT jsonb_build_object('source','terrace-break-v1','payoutId',r.payout_id,'week',r.week_key,
  'place',r.place,'chestCount',r.item_count,'settlementSHA256',r.settlement_sha,'award',jsonb_build_object('resources','{}'::jsonb))
 FROM farm_v2_terrace_sealed_private.rank_receipt r
 JOIN farm_v2_terrace_sealed_private.break_chest_prepared_v1 b ON (b.week,b.settlement_sha,b.policy_id)=
   (r.week_key,r.settlement_sha,r.authorized_policy_id)
 JOIN farm_v2_terrace.break_week_places_v1 p ON (p.week,p.actor_id,p.place)=(r.week_key,r.owner_id,r.place)
 WHERE r.payout_id=p_payout AND r.board='breaks' AND NOT p.exact_tie AND p.score>=p.approved_top_ten_threshold
  AND r.item_count=CASE WHEN r.place=2 THEN 1 ELSE 2 END
  AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item i
      WHERE i.payout_id=r.payout_id AND i.tier=CASE WHEN r.place<=2 THEN 'X' WHEN r.place<=5 THEN 'L' ELSE 'F' END)
$bundle$;
CREATE FUNCTION farm_v2_terrace_sealed_private.queue_break_mail_v1(p_payout uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $mail$
DECLARE b jsonb; r farm_v2_terrace_sealed_private.rank_receipt%ROWTYPE; q farm_v2_rank.reward_mail_intents%ROWTYPE;
 delivery text; subject_ text; body_ text;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled) THEN RETURN NULL; END IF;
 b:=farm_v2_terrace_sealed_private.break_mail_bundle_v1(p_payout);
 IF b IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO STRICT r FROM farm_v2_terrace_sealed_private.rank_receipt WHERE payout_id=p_payout;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=r.owner_id)
 OR public.farm_v2_resolve_verified_wallet_owner(r.owner_id::text) IS DISTINCT FROM r.owner_id
 THEN RETURN NULL; END IF;
 delivery:='farm_v2.terrace.break:'||p_payout::text;
 subject_:='仙緣梯田破障榜獎勵';
 body_:=format('週期：%s，第 %s 名。領取後，仙果及 %s 個天工寶箱會一次入庫。未開啟前不顯示寶箱內容。',
   r.week_key,r.place,r.item_count);
 INSERT INTO farm_v2_rank.reward_mail_intents(delivery_key,recipient,mail_kind,subject,body,bundle,available_at)
 VALUES(delivery,r.owner_id,'ranking_reward',subject_,body_,b,r.locked_at) ON CONFLICT(delivery_key) DO NOTHING;
 SELECT * INTO STRICT q FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=delivery;
 IF (q.recipient,q.mail_kind,q.subject,q.body,q.bundle,q.available_at) IS DISTINCT FROM
 (r.owner_id,'ranking_reward'::text,subject_,body_,b,r.locked_at)
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MAIL_INTENT_MISMATCH'; END IF;
 RETURN core.inbox_enqueue(q.recipient,'farm_v2',q.delivery_key,q.mail_kind,q.subject,q.body,
  '[{"assetKey":"farm_v2.rank_reward_bundle_v1","quantity":1}]'::jsonb,'transaction',q.available_at,NULL);
END $mail$;

-- Fires only when the original protected inbox grant has accepted the exact
-- recipient, message, still-unclaimed attachment and existing paid controls.
-- Chest publication plus the proper fruit credit finish within that same
-- transaction. Failure rolls back the inbox grant and every asset write.
CREATE FUNCTION farm_v2_terrace_sealed_private.finish_break_mail_grant_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $grant$
DECLARE pid uuid; r farm_v2_terrace_sealed_private.rank_receipt%ROWTYPE;
 i smallint; sealed jsonb; z int; b int; c int;
BEGIN
 IF NEW.bundle->>'payoutId' IS NULL OR auth.uid() IS DISTINCT FROM NEW.recipient
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MAIL_VERIFIED_GRANT_REQUIRED'; END IF;
 pid:=(NEW.bundle->>'payoutId')::uuid;
 SELECT * INTO r FROM farm_v2_terrace_sealed_private.rank_receipt WHERE payout_id=pid;
 IF NOT FOUND OR r.owner_id IS DISTINCT FROM NEW.recipient OR NEW.delivery_key IS DISTINCT FROM ('farm_v2.terrace.break:'||pid::text)
 OR NEW.bundle IS DISTINCT FROM farm_v2_terrace_sealed_private.break_mail_bundle_v1(pid)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM core.mail_attachments a JOIN core.mail_messages m ON m.notification_id=a.message_id
   JOIN core.users u ON u.id=m.recipient_core_id
   WHERE a.id=NEW.attachment_id AND a.claimed_at IS NULL AND a.quantity=1 AND a.asset_key='farm_v2.rank_reward_bundle_v1'
     AND m.source='farm_v2' AND m.source_key=NEW.delivery_key AND m.kind='ranking_reward'
     AND m.retention='transaction' AND u.auth_user_id=NEW.recipient AND u.status='active')
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MAIL_AWARD_MISMATCH'; END IF;
 -- Match the native warehouse -> sealed -> fruit lock order.
 PERFORM FROM public.farm_v2_player_state WHERE user_id=NEW.recipient::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_BREAK_MAIL_PLAYER_UNVERIFIED'; END IF;
 FOR i IN SELECT ordinal FROM farm_v2_terrace_sealed_private.rank_receipt_item WHERE payout_id=pid ORDER BY ordinal LOOP
  sealed:=farm_v2_terrace_sealed_private.seal_published_rank(pid,i);
  IF sealed->>'status' IS DISTINCT FROM 'sealed' THEN RAISE EXCEPTION 'TERRACE_BREAK_MAIL_CHEST_NOT_SEALED'; END IF;
 END LOOP;
 z:=CASE WHEN r.place=1 THEN 60 WHEN r.place=2 THEN 50 WHEN r.place<=5 THEN 40 ELSE 30 END;
 b:=CASE WHEN r.place=1 THEN 30 WHEN r.place=2 THEN 25 WHEN r.place<=5 THEN 20 ELSE 15 END;
 c:=CASE WHEN r.place=1 THEN 10 WHEN r.place=2 THEN 8 WHEN r.place<=5 THEN 6 ELSE 5 END;
 PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||NEW.recipient::text));
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
 VALUES(NEW.recipient,z,b,c,'terrace_break_mail:'||pid::text);
 RETURN NEW;
END $grant$;
CREATE UNIQUE INDEX terrace_break_mail_fruit_once_v1 ON public.farm_v2_terrace_fruit_grants(source)
 WHERE source LIKE 'terrace_break_mail:%';
CREATE TRIGGER terrace_break_mail_claim_v1 AFTER INSERT ON farm_v2_rank.reward_mail_grants
 FOR EACH ROW WHEN (NEW.bundle->>'source'='terrace-break-v1')
 EXECUTE FUNCTION farm_v2_terrace_sealed_private.finish_break_mail_grant_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.break_mail_bundle_v1(uuid),
 farm_v2_terrace_sealed_private.queue_break_mail_v1(uuid),farm_v2_terrace_sealed_private.finish_break_mail_grant_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
