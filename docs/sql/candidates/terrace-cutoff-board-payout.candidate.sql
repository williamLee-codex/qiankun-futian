-- Reviewed same-database candidate only. No new grants, scheduler or activation.
-- Reuse the approved recipe, immutable cutoff outputs and protected rank inbox.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_board_payout_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_terrace_sealed_private.approved_rank_award_v1(text,integer)') IS NULL
 OR to_regprocedure('farm_v2_terrace.freeze_craft_week_v1(date)') IS NULL
 OR to_regprocedure('farm_v2_terrace.freeze_harmony_membership_v1(date)') IS NULL
 OR (SELECT count(*) FROM (VALUES
  ('craft_week_snapshot_v1','craft_week_snapshot_immutable_v1'),
  ('harmony_membership_frozen_v1','harmony_membership_frozen_immutable_v1'),
  ('harmony_week_frozen_v1','harmony_week_frozen_immutable_v1'),
  ('break_week_snapshot_v1','break_snapshot_immutable')
 ) v(r,t) JOIN pg_trigger t ON t.tgrelid=to_regclass('farm_v2_terrace.'||v.r) AND t.tgname=v.t
 WHERE t.tgenabled IN('O','A') AND (t.tgtype::int&58)=58
 AND t.tgfoid=to_regprocedure('farm_v2_terrace.break_snapshot_no_edit_v1()'))<>4
 -- Accept only complete exact old 0025 or approved cffd100e Peak tuple.
 OR ((SELECT count(*) FROM (VALUES
  ('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '4bf112589130591f51e3e685129ade3fabb8ba30c381aecf3af3f4f7b6752961'),
  ('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '8f91189c3842f583c15c9632bc8f04acda7c9bc428cc5ae6cf275a3e60a6a0db'),
  ('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)',
   'f52963346db65480732431dedfbf3fe13e5f06cd9df6a85d6dd6be8cefe15b8d'),
  ('public.inbox_action(text,uuid)',
   '63b95ccedea5435dd6f9242610a724b4811e53b488c91ed22de5527f325439cb')
 ) v(signature,sha) JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=v.sha)<>4
 AND (SELECT count(*) FROM (VALUES
  ('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '4bf112589130591f51e3e685129ade3fabb8ba30c381aecf3af3f4f7b6752961'),
  ('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '93e06f18960f1a23c84220237a8783dbbc15da71db7163ec0616a265c6a3ba46'),
  ('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)',
   'ff730e24dbbad6e13a9fae5759758b48c85e47666f8882f4eaa48acfdd8cf078'),
  ('public.inbox_action(text,uuid)',
   '63b95ccedea5435dd6f9242610a724b4811e53b488c91ed22de5527f325439cb')
 ) v(signature,sha) JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=v.sha)<>4)
 OR EXISTS(SELECT FROM (VALUES ('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
 CROSS JOIN (VALUES ('farm_v2_rank.reward_mail_grants'),('farm_v2_rank.reward_mail_intents'),
 ('farm_v2_terrace.craft_week_snapshot_v1'),('farm_v2_terrace.harmony_membership_frozen_v1'),
 ('farm_v2_terrace.harmony_week_frozen_v1'),('farm_v2_terrace.break_week_snapshot_v1')) t(rel)
 WHERE has_table_privilege(r.role_name,t.rel,'INSERT,UPDATE,DELETE,TRUNCATE'))

 THEN RAISE EXCEPTION 'TERRACE_BOARD_PAYOUT_NATIVE_CUTOFF_AND_COMMON_MAIL_REQUIRED'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_terrace_sealed_private.cutoff_board_bundle_v1(p_board text,p_week date,p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $bundle$
 WITH source AS (
  SELECT c.cutoff,c.source_sha256 source_sha,NULL::text rank_sha,NULL::text break_sha,r
   FROM farm_v2_terrace.craft_week_snapshot_v1 c CROSS JOIN LATERAL jsonb_array_elements(c.places) r
   WHERE p_board='craft' AND c.week=p_week AND (r->>'actorId')::uuid=p_actor
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(c.places) a WHERE a->>'exactTie'='true')
   AND r->>'exactTie'='false'
  UNION ALL
  SELECT m.cutoff,m.source_sha,m.harmony_sha,m.break_sha,r
   FROM farm_v2_terrace.harmony_membership_frozen_v1 m
   JOIN farm_v2_terrace.harmony_week_frozen_v1 h ON (h.week,h.cutoff,h.sha256)=(m.week,m.cutoff,m.harmony_sha)
   JOIN farm_v2_terrace.break_week_snapshot_v1 b ON (b.week,b.cutoff,b.snapshot_sha256)=(m.week,m.cutoff,m.break_sha)
   CROSS JOIN LATERAL jsonb_array_elements(m.members) r
   WHERE p_board='harmony' AND m.week=p_week AND (r->>'actorId')::uuid=p_actor
   AND r->>'membershipEligible'='true' AND r->>'tenureMet'='true' AND r->>'markHitsMet'='true'
   AND (r->>'markHits')::int>=10 AND (r->>'joinedAt')::timestamptz<=m.cutoff-interval '72 hours'
   AND EXISTS(SELECT FROM jsonb_array_elements(h.ranking) q WHERE
    (q->>'teamId',q->>'place',q->>'value')=(r->>'teamId',r->>'place',r->>'score'))
 )
 SELECT jsonb_build_object('source','terrace-cutoff-board-v1','board',p_board,'week',p_week,'owner',p_actor,
  'teamId',r->>'teamId','place',(r->>'place')::int,'score',(r->>'score')::bigint,
  'settlementSHA256',source_sha,'rankSHA256',rank_sha,'breakSHA256',break_sha,
  'fruit',jsonb_build_object('zhu',a.zhu,'bodhi',a.bodhi,'creation',a.creation),
  'award',jsonb_build_object('resources',CASE WHEN p_board='craft' THEN
   jsonb_build_object('spiritSand',a.sand,'jade',a.jade) ELSE '{}'::jsonb END))
 FROM source CROSS JOIN LATERAL farm_v2_terrace_sealed_private.approved_rank_award_v1(p_board,(r->>'place')::int) a
 WHERE cutoff=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei' AND cutoff<=statement_timestamp()
  AND (r->>'score')::bigint>=a.threshold AND a.chest_count=0
$bundle$;
CREATE FUNCTION farm_v2_terrace_sealed_private.queue_cutoff_board_mail_v1(p_board text,p_week date,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $queue$
DECLARE b jsonb; q farm_v2_rank.reward_mail_intents%ROWTYPE;
 key_ text; subject_ text; body_ text; atime timestamptz;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=p_actor)
 OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor THEN RETURN NULL; END IF;
 b:=farm_v2_terrace_sealed_private.cutoff_board_bundle_v1(p_board,p_week,p_actor);
 IF b IS NULL THEN RETURN NULL; END IF;
 atime:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 subject_:=CASE p_board WHEN 'craft' THEN '仙緣梯田天工榜獎勵' WHEN 'harmony' THEN '仙緣梯田同心榜獎勵' END;
 key_:='farm_v2.terrace.cutoff:'||p_board||':'||p_week::text||':'||p_actor::text;
 body_:=format('週期：%s，第 %s 名。領取後，朱果 %s、菩提果 %s、造化果 %s 一次入庫。',
  p_week,b->>'place',b#>>'{fruit,zhu}',b#>>'{fruit,bodhi}',b#>>'{fruit,creation}');
 IF p_board='craft' THEN body_:=body_||format(' 蘊靈砂 %s、九霄玉髓 %s。',b#>>'{award,resources,spiritSand}',b#>>'{award,resources,jade}'); END IF;
 INSERT INTO farm_v2_rank.reward_mail_intents(delivery_key,recipient,mail_kind,subject,body,bundle,available_at)
 VALUES(key_,p_actor,'ranking_reward',subject_,body_,b,atime) ON CONFLICT(delivery_key) DO NOTHING;
 SELECT * INTO STRICT q FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=key_;
 IF (q.recipient,q.mail_kind,q.subject,q.body,q.bundle,q.available_at) IS DISTINCT FROM
 (p_actor,'ranking_reward'::text,subject_,body_,b,atime)
 THEN RAISE EXCEPTION 'TERRACE_CUTOFF_BOARD_MAIL_INTENT_MISMATCH'; END IF;
 RETURN core.inbox_enqueue(q.recipient,'farm_v2',q.delivery_key,q.mail_kind,q.subject,q.body,
  '[{"assetKey":"farm_v2.rank_reward_bundle_v1","quantity":1}]'::jsonb,'transaction',q.available_at,NULL);
END $queue$;
CREATE FUNCTION farm_v2_terrace_sealed_private.finish_cutoff_board_mail_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $claim$
DECLARE w date; b jsonb; user_ uuid;
BEGIN
 user_:=NEW.recipient;
 IF auth.uid() IS DISTINCT FROM user_ OR NEW.bundle->>'owner' IS DISTINCT FROM user_::text
 THEN RAISE EXCEPTION 'TERRACE_CUTOFF_BOARD_VERIFIED_GRANT_REQUIRED'; END IF;
 w:=(NEW.bundle->>'week')::date;
 b:=farm_v2_terrace_sealed_private.cutoff_board_bundle_v1(NEW.bundle->>'board',w,user_);
 IF b IS NULL OR NEW.bundle IS DISTINCT FROM b
 OR NEW.delivery_key IS DISTINCT FROM ('farm_v2.terrace.cutoff:'||(NEW.bundle->>'board')||':'||w::text||':'||user_::text)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE claim_enabled)
 OR NOT EXISTS(SELECT FROM core.mail_attachments a JOIN core.mail_messages m ON m.notification_id=a.message_id
   JOIN core.users u ON u.id=m.recipient_core_id
   WHERE a.id=NEW.attachment_id AND a.claimed_at IS NULL AND a.quantity=1 AND a.asset_key='farm_v2.rank_reward_bundle_v1'
    AND m.source='farm_v2' AND m.source_key=NEW.delivery_key AND m.kind='ranking_reward'
    AND m.retention='transaction' AND u.auth_user_id=user_ AND u.status='active')
 THEN RAISE EXCEPTION 'TERRACE_CUTOFF_BOARD_MAIL_AWARD_MISMATCH'; END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=user_::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_CUTOFF_BOARD_PLAYER_UNVERIFIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||user_::text));
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
 VALUES(user_,(b#>>'{fruit,zhu}')::int,(b#>>'{fruit,bodhi}')::int,(b#>>'{fruit,creation}')::int,
  'terrace_cutoff_board_mail:'||(NEW.bundle->>'board')||':'||w::text||':'||user_::text);
 RETURN NEW;
END $claim$;
CREATE UNIQUE INDEX terrace_cutoff_board_mail_fruit_once_v1 ON public.farm_v2_terrace_fruit_grants(source)
 WHERE source LIKE 'terrace_cutoff_board_mail:%';
CREATE TRIGGER terrace_cutoff_board_mail_claim_v1 AFTER INSERT ON farm_v2_rank.reward_mail_grants
 FOR EACH ROW WHEN (NEW.bundle->>'source'='terrace-cutoff-board-v1')
 EXECUTE FUNCTION farm_v2_terrace_sealed_private.finish_cutoff_board_mail_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.cutoff_board_bundle_v1(text,date,uuid),
 farm_v2_terrace_sealed_private.queue_cutoff_board_mail_v1(text,date,uuid),
 farm_v2_terrace_sealed_private.finish_cutoff_board_mail_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
