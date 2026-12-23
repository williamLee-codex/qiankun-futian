-- Closed Harmony settlement using existing immutable recipient cutoff and exact
-- approved recipe. Reuses common protected inbox, existing warehouse resources
-- and fruit ledger; no new reward values, balance store, schedule or history.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_harmony_mail_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_v2_terrace.harmony_week_recipients_v1') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace.freeze_harmony_recipients_v1(date)')
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=current_setting('farm_v2.terrace_harmony_recipients_sha256',true))
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace.freeze_harmony_name_deed_week_v1(date)')
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=current_setting('farm_v2.terrace_harmony_freeze_sha256',true))
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace_sealed_private.approved_rank_award_v1(text,integer)')
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=current_setting('farm_v2.terrace_rank_award_sha256',true))
 OR to_regclass('farm_v2_rank.reward_mail_grants') IS NULL
 OR EXISTS(SELECT FROM (VALUES ('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
 WHERE has_table_privilege(r.role_name,'farm_v2_rank.reward_mail_grants','INSERT,UPDATE,DELETE,TRUNCATE'))
 OR (SELECT count(*) FROM (VALUES
  ('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)','4bf112589130591f51e3e685129ade3fabb8ba30c381aecf3af3f4f7b6752961'),
  ('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)','93e06f18960f1a23c84220237a8783dbbc15da71db7163ec0616a265c6a3ba46'),
  ('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)','ff730e24dbbad6e13a9fae5759758b48c85e47666f8882f4eaa48acfdd8cf078'),
  ('public.inbox_action(text,uuid)','63b95ccedea5435dd6f9242610a724b4811e53b488c91ed22de5527f325439cb')
 ) v(signature,sha) JOIN pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=v.sha)<>4
 THEN RAISE EXCEPTION 'TERRACE_HARMONY_MAIL_OFFICIAL_BASELINE_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace_sealed_private.harmony_mail_policy_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,
 first_week date CHECK(first_week IS NULL OR (isfinite(first_week) AND extract(isodow FROM first_week)=1)),
 CHECK(NOT enabled OR first_week IS NOT NULL));
INSERT INTO farm_v2_terrace_sealed_private.harmony_mail_policy_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace_sealed_private.harmony_mail_policy_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_sealed_private.harmony_mail_policy_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_terrace_sealed_private.harmony_mail_bundle_v1(p_week date,p_team uuid,p_actor uuid)
 RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $bundle$
 SELECT jsonb_build_object('source','terrace-harmony-v1','week',s.week,'owner',p_actor,'team',p_team,'place',p.place,'score',p.score,
  'settlementSHA256',s.ranking_sha,'recipientSHA256',s.source_sha,'fruit',jsonb_build_object('zhu',r.zhu,'bodhi',r.bodhi,'creation',r.creation),
  'award',jsonb_build_object('resources','{}'::jsonb))
 FROM farm_v2_terrace.harmony_week_recipients_v1 s
 CROSS JOIN LATERAL jsonb_to_recordset(s.recipients) p("actorId" uuid,"teamId" uuid,place int,score bigint,"markTaps" int,"seatedAt" timestamptz)
 CROSS JOIN LATERAL farm_v2_terrace_sealed_private.approved_rank_award_v1('harmony',p.place) r
 CROSS JOIN farm_v2_terrace_sealed_private.harmony_mail_policy_v1 c
 WHERE s.week=p_week AND p."actorId"=p_actor AND p."teamId"=p_team AND c.singleton AND c.enabled AND p_week>=c.first_week
  AND s.cutoff<=statement_timestamp() AND p."markTaps" BETWEEN 10 AND 21 AND p."seatedAt"<=s.cutoff-interval '72 hours' AND p.score>=r.threshold AND r.chest_count=0
$bundle$;
CREATE FUNCTION farm_v2_terrace_sealed_private.queue_harmony_mail_v1(p_week date,p_team uuid,p_actor uuid)
 RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $queue$
DECLARE b jsonb; q farm_v2_rank.reward_mail_intents%ROWTYPE; key_ text; subject_ text:='仙緣梯田同心榜獎勵'; body_ text; atime timestamptz;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=p_actor)
 OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor THEN RETURN NULL; END IF;
 b:=farm_v2_terrace_sealed_private.harmony_mail_bundle_v1(p_week,p_team,p_actor); IF b IS NULL THEN RETURN NULL; END IF;
 SELECT cutoff INTO STRICT atime FROM farm_v2_terrace.harmony_week_recipients_v1 WHERE week=p_week;
 key_:='farm_v2.terrace.harmony:'||p_week::text||':'||p_team::text||':'||p_actor::text;
 body_:=format('榜期 %s，第 %s 名。朱果 %s、菩提果 %s、造化果 %s，領取後一次入庫。',p_week,b->>'place',b#>>'{fruit,zhu}',b#>>'{fruit,bodhi}',b#>>'{fruit,creation}');
 INSERT INTO farm_v2_rank.reward_mail_intents(delivery_key,recipient,mail_kind,subject,body,bundle,available_at)
 VALUES(key_,p_actor,'ranking_reward',subject_,body_,b,atime) ON CONFLICT(delivery_key) DO NOTHING;
 SELECT * INTO STRICT q FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=key_;
 IF (q.recipient,q.mail_kind,q.subject,q.body,q.bundle,q.available_at) IS DISTINCT FROM (p_actor,'ranking_reward'::text,subject_,body_,b,atime)
 THEN RAISE EXCEPTION 'TERRACE_HARMONY_MAIL_INTENT_MISMATCH'; END IF;
 RETURN core.inbox_enqueue(q.recipient,'farm_v2',q.delivery_key,q.mail_kind,q.subject,q.body,
 '[{"assetKey":"farm_v2.rank_reward_bundle_v1","quantity":1}]'::jsonb,'transaction',q.available_at,NULL);
END $queue$;
CREATE FUNCTION farm_v2_terrace_sealed_private.finish_harmony_mail_v1() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $claim$
DECLARE w date; team_ uuid; b jsonb; user_ uuid:=NEW.recipient;
BEGIN
 IF auth.uid() IS DISTINCT FROM user_ OR NEW.bundle->>'owner' IS DISTINCT FROM user_::text THEN RAISE EXCEPTION 'TERRACE_HARMONY_VERIFIED_GRANT_REQUIRED'; END IF;
 w:=(NEW.bundle->>'week')::date;team_:=(NEW.bundle->>'team')::uuid;b:=farm_v2_terrace_sealed_private.harmony_mail_bundle_v1(w,team_,user_);
 IF b IS NULL OR NEW.bundle IS DISTINCT FROM b OR NEW.delivery_key IS DISTINCT FROM ('farm_v2.terrace.harmony:'||w::text||':'||team_::text||':'||user_::text)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE claim_enabled)
 OR NOT EXISTS(SELECT FROM core.mail_attachments a JOIN core.mail_messages m ON m.notification_id=a.message_id
 JOIN core.users u ON u.id=m.recipient_core_id WHERE a.id=NEW.attachment_id AND a.claimed_at IS NULL AND a.quantity=1 AND a.asset_key='farm_v2.rank_reward_bundle_v1'
 AND m.source='farm_v2' AND m.source_key=NEW.delivery_key AND m.kind='ranking_reward' AND m.retention='transaction' AND u.auth_user_id=user_ AND u.status='active')
 THEN RAISE EXCEPTION 'TERRACE_HARMONY_MAIL_AWARD_MISMATCH'; END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=user_::text FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_HARMONY_PLAYER_UNVERIFIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||user_::text));
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
 VALUES(user_,(b#>>'{fruit,zhu}')::int,(b#>>'{fruit,bodhi}')::int,(b#>>'{fruit,creation}')::int,'terrace_harmony_mail:'||w::text||':'||team_::text||':'||user_::text);
 RETURN NEW;
END $claim$;
CREATE UNIQUE INDEX terrace_harmony_mail_fruit_once_v1 ON public.farm_v2_terrace_fruit_grants(source) WHERE source LIKE 'terrace_harmony_mail:%';
CREATE TRIGGER terrace_harmony_mail_claim_v1 AFTER INSERT ON farm_v2_rank.reward_mail_grants FOR EACH ROW WHEN(NEW.bundle->>'source'='terrace-harmony-v1') EXECUTE FUNCTION farm_v2_terrace_sealed_private.finish_harmony_mail_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.harmony_mail_bundle_v1(date,uuid,uuid),farm_v2_terrace_sealed_private.queue_harmony_mail_v1(date,uuid,uuid),farm_v2_terrace_sealed_private.finish_harmony_mail_v1() FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION public.farm_v2_harmony_rank_mail_maintenance_v1() RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $tick$
DECLARE w date; snapshot jsonb; p record;n int:=0; attempted int:=0;
BEGIN
 IF session_user<>'farm_v2_runtime' THEN RAISE EXCEPTION 'TERRACE_HARMONY_WORKER_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT week-7 INTO w FROM farm_v2_terrace.live_clock_v1(clock_timestamp());
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.harmony_mail_policy_v1 WHERE singleton AND enabled AND w>=first_week)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled) THEN RETURN jsonb_build_object('status','paused'); END IF;
 -- Same order as authority writers: team-week rows then shared freeze key.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE week=w ORDER BY team_id FOR UPDATE;
 snapshot:=farm_v2_terrace.freeze_harmony_name_deed_week_v1(w);
 IF snapshot->>'status' IS DISTINCT FROM 'frozen' THEN RETURN jsonb_build_object('status',snapshot->>'status'); END IF;
 snapshot:=farm_v2_terrace.freeze_harmony_recipients_v1(w);
 IF snapshot->>'status' IS DISTINCT FROM 'frozen' THEN RETURN jsonb_build_object('status',snapshot->>'status');END IF;
 FOR p IN SELECT a."actorId",a."teamId" FROM jsonb_to_recordset(snapshot->'recipients') a("actorId" uuid,"teamId" uuid) ORDER BY a."teamId",a."actorId" LOOP
 attempted:=attempted+1;IF farm_v2_terrace_sealed_private.queue_harmony_mail_v1(w,p."teamId",p."actorId") IS NOT NULL THEN n:=n+1;END IF;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN n=attempted THEN 'ready' ELSE 'incomplete' END,'week',w,'attempted',attempted,'accepted',n);
END $tick$;
REVOKE ALL ON FUNCTION public.farm_v2_harmony_rank_mail_maintenance_v1() FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION public.farm_v2_harmony_rank_mail_maintenance_v1() TO farm_v2_runtime;
COMMIT;
