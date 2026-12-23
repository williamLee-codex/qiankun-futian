-- Restore the exact prior reviewed top-ten common mail and scheduler routines
-- from 0574d75b; verified same formal DB, today's Peak-compatible inbox helper
-- pins only. No shared function replacement, rewards, messages, or sends.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_break_common_mail_restore',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace_sealed_private.rank_receipt','farm_v2_terrace_sealed_private.rank_receipt_item','farm_v2_terrace.break_week_places_v1','farm_v2_terrace_sealed_private.break_chest_policy_v1','farm_v2_terrace_sealed_private.break_chest_prepared_v1','farm_v2_rank.reward_mail_intents','farm_v2_rank.reward_mail_grants','farm_v2_rank.reward_mail_control','farm_v2_rank.control','farm_v2_rank.participants','core.mail_attachments','core.mail_messages','core.users','public.farm_v2_terrace_fruit_grants','public.farm_v2_player_state']) r WHERE to_regclass(r) IS NULL)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton AND NOT enabled AND policy_id IS NULL AND first_week IS NULL)
 OR to_regprocedure('farm_v2_terrace_sealed_private.break_mail_bundle_v1(uuid)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.queue_break_mail_v1(uuid)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.finish_break_mail_grant_v1()') IS NOT NULL
 OR to_regprocedure('public.farm_v2_break_rank_mail_maintenance_v1()') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint)') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace.freeze_break_week_v1(date)') AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='8ffa21e008f41951a9db19c5ef75bf39e1408c3c5fe669708d9a8959f5996b9f')
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace_sealed_private.prepare_break_chest_v1(date)') AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='e942fc7d072549d6827c2659e8496e6772b99ae00150634f178f982471182023')
 THEN RAISE EXCEPTION 'TERRACE_BREAK_MAIL_RESTORE_WRONG_BASE'; END IF;
END $guard$;
DO $approved$
BEGIN
 IF (SELECT count(*) FROM (VALUES
  ('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '4bf112589130591f51e3e685129ade3fabb8ba30c381aecf3af3f4f7b6752961'),
  ('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '93e06f18960f1a23c84220237a8783dbbc15da71db7163ec0616a265c6a3ba46'),
  ('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)',
   'ff730e24dbbad6e13a9fae5759758b48c85e47666f8882f4eaa48acfdd8cf078'),
  ('public.inbox_action(text,uuid)',
   '63b95ccedea5435dd6f9242610a724b4811e53b488c91ed22de5527f325439cb')
 ) v(signature,sha) JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=v.sha)<>4
 OR EXISTS(SELECT FROM (VALUES ('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
 WHERE has_table_privilege(r.role_name,'farm_v2_rank.reward_mail_grants','INSERT,UPDATE,DELETE,TRUNCATE'))
 THEN RAISE EXCEPTION 'TERRACE_COMMON_MAIL_OFFICIAL_BASELINE_CHANGED'; END IF;
END $approved$;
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
CREATE FUNCTION public.farm_v2_break_rank_mail_maintenance_v1()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $tick$
DECLARE w date; snapshot jsonb; plans jsonb; p record; n int:=0; attempted int:=0;
BEGIN
 IF session_user<>'farm_v2_runtime' THEN RAISE EXCEPTION 'TERRACE_BREAK_WORKER_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE singleton AND enabled)
   OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
   OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 THEN RETURN jsonb_build_object('status','paused'); END IF;
 SELECT week-7 INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 snapshot:=farm_v2_terrace.freeze_break_week_v1(w);
 IF snapshot->>'status' IS DISTINCT FROM 'frozen' THEN RETURN jsonb_build_object('status',snapshot->>'status'); END IF;
 plans:=farm_v2_terrace_sealed_private.prepare_break_chest_v1(w);
 IF plans->>'status' IS DISTINCT FROM 'prepared_for_mail' THEN RETURN jsonb_build_object('status',plans->>'status'); END IF;
 FOR p IN SELECT r.payout_id FROM farm_v2_terrace_sealed_private.rank_receipt r
  WHERE r.week_key=w AND r.board='breaks' AND r.settlement_sha=plans->>'sha256'
  ORDER BY r.owner_id LOOP
  attempted:=attempted+1;
  IF farm_v2_terrace_sealed_private.queue_break_mail_v1(p.payout_id) IS NOT NULL THEN n:=n+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN n=attempted THEN 'ready' ELSE 'incomplete' END,'week',w,
    'attempted',attempted,'accepted',n);
END $tick$;
REVOKE ALL ON FUNCTION public.farm_v2_break_rank_mail_maintenance_v1() FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_break_rank_mail_maintenance_v1() TO farm_v2_runtime;
COMMIT;
