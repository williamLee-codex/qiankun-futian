-- Reviewed candidate only. No runtime grant or automatic migration registration.
-- Rank amounts: user approval bbb21792-1ca2-4dbf-b850-7c1106936a98; original table
-- c77ed18e-4e61-4a4f-b8a6-58fc3560fa53; break handoff 5c0fe3e6-9ec2-47e0-a907-9aa8ab74ca4f.
-- Latest thresholds: terrace664Spec.ts BOARD_THRESHOLDS, not superseded proposal values.
-- Requires legacy original protected common inbox on the SAME DB and the original
-- immutable break snapshot/places. Never install against a split Core/Farm DB.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_rank_payout_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_v2_terrace.break_week_snapshot_v1') IS NULL
 OR to_regclass('farm_v2_terrace.break_week_places_v1') IS NULL
 OR to_regclass('farm_v2_terrace_sealed_private.break_chest_policy_v1') IS NULL
 OR to_regclass('farm_v2_terrace_sealed_private.break_chest_prepared_v1') IS NULL
 OR to_regclass('farm_v2_rank.reward_mail_intents') IS NULL
 OR to_regclass('farm_v2_rank.reward_mail_grants') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_grants') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace.freeze_break_week_v1(date)')
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='8ffa21e008f41951a9db19c5ef75bf39e1408c3c5fe669708d9a8959f5996b9f')
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('farm_v2_terrace_sealed_private.prepare_break_chest_v1(date)')
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='e942fc7d072549d6827c2659e8496e6772b99ae00150634f178f982471182023')
 OR to_regprocedure('farm_v2_terrace_sealed_private.queue_break_mail_v1(uuid)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('public.farm_v2_break_rank_mail_maintenance_v1()')
  AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='3d0be5d56ecd319bf94b5ec250312f0624d20d7276cdfc6256ecbb1bb532ab69')
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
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
 WHERE has_table_privilege(r.role_name,'farm_v2_rank.reward_mail_grants','INSERT,UPDATE,DELETE,TRUNCATE'))
 THEN RAISE EXCEPTION 'TERRACE_RANK_PAYOUT_ORIGINAL_COMMON_MAIL_REQUIRED'; END IF;
END $guard$;
-- A server private recipe; not a source of rank, eligibility, or authority.
CREATE FUNCTION farm_v2_terrace_sealed_private.approved_rank_award_v1(p_board text,p_place integer)
RETURNS TABLE(threshold int,zhu int,bodhi int,creation int,sand int,jade int,chest_tier text,chest_count int)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $recipe$
 SELECT v.threshold,v.zhu,v.bodhi,v.creation,v.sand,v.jade,v.chest_tier,v.chest_count
 FROM (VALUES
 ('harmony',1,1,111000,30,15,5,0,0,NULL::text,0),
 ('harmony',2,2,111000,25,12,4,0,0,NULL,0),
 ('harmony',3,5,110000,20,9,3,0,0,NULL,0),
 ('harmony',6,10,108000,15,6,2,0,0,NULL,0),
 ('craft',1,1,105,60,30,10,10,7,NULL,0),
 ('craft',2,2,100,50,25,8,9,6,NULL,0),
 ('craft',3,5,100,40,20,6,8,5,NULL,0),
 ('craft',6,10,100,30,15,5,7,4,NULL,0),
 ('craft',11,20,95,25,12,4,6,3,NULL,0),
 ('craft',21,50,95,20,10,3,5,2,NULL,0),
 ('craft',51,100,95,10,5,2,4,1,NULL,0),
 ('breach',1,1,2750,60,30,10,0,0,'X',2),
 ('breach',2,2,2750,50,25,8,0,0,'X',1),
 ('breach',3,5,2700,40,20,6,0,0,'L',2),
 ('breach',6,10,2700,30,15,5,0,0,'F',2),
 ('breach',11,20,2650,25,12,4,0,0,NULL,0),
 ('breach',21,50,2650,20,10,3,0,0,NULL,0),
 ('breach',51,100,2600,10,5,2,0,0,NULL,0)
 ) AS v(board,lo,hi,threshold,zhu,bodhi,creation,sand,jade,chest_tier,chest_count)
 WHERE v.board=p_board AND p_place BETWEEN v.lo AND v.hi
$recipe$;
-- Fruit-only ranks use the existing protected immutable mail intent + attachment
-- grant. No new lottery, balance tables, grants, payout records or separate inbox.
CREATE FUNCTION farm_v2_terrace_sealed_private.break_lower_bundle_v1(p_week date,p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $bundle$
 SELECT jsonb_build_object('source','terrace-break-lower-v1','week',s.week,'owner',p.actor_id,
  'place',p.place,'score',p.score,'settlementSHA256',s.snapshot_sha256,'policyId',prep.policy_id,
  'fruit',jsonb_build_object('zhu',r.zhu,'bodhi',r.bodhi,'creation',r.creation),
  'award',jsonb_build_object('resources','{}'::jsonb))
 FROM farm_v2_terrace.break_week_snapshot_v1 s
 JOIN farm_v2_terrace.break_week_places_v1 p USING(week)
 JOIN farm_v2_terrace_sealed_private.break_chest_prepared_v1 prep ON (prep.week,prep.settlement_sha)=(s.week,s.snapshot_sha256)
 CROSS JOIN farm_v2_terrace_sealed_private.break_chest_policy_v1 c
 CROSS JOIN LATERAL farm_v2_terrace_sealed_private.approved_rank_award_v1('breach',p.place) r
 WHERE (s.week,p.actor_id)=(p_week,p_actor) AND p.place BETWEEN 11 AND 100 AND p.score>=r.threshold
  AND NOT p.exact_tie AND r.chest_count=0 AND c.singleton AND c.enabled
  AND s.cutoff<=statement_timestamp()
  -- The existing freeze owns ranks; unresolved exact ties fail closed, not arbitrary UUID order.
  AND NOT EXISTS(
   SELECT FROM farm_v2_terrace.break_week_places_v1 a
   CROSS JOIN LATERAL farm_v2_terrace_sealed_private.approved_rank_award_v1('breach',a.place) ar
   WHERE a.week=s.week AND a.exact_tie AND a.score>=ar.threshold)
$bundle$;
CREATE FUNCTION farm_v2_terrace_sealed_private.queue_break_lower_mail_v1(p_week date,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $queue$
DECLARE b jsonb; q farm_v2_rank.reward_mail_intents%ROWTYPE;
 key_ text; subject_ text:='仙緣梯田破障榜獎勵'; body_ text; atime timestamptz;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=p_actor)
 OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor THEN RETURN NULL; END IF;
 b:=farm_v2_terrace_sealed_private.break_lower_bundle_v1(p_week,p_actor);
 IF b IS NULL THEN RETURN NULL; END IF;
 SELECT cutoff INTO STRICT atime FROM farm_v2_terrace.break_week_snapshot_v1 WHERE week=p_week;
 key_:='farm_v2.terrace.break.lower:'||p_week::text||':'||p_actor::text;
 body_:=format('週期：%s，第 %s 名。領取後，朱果 %s、菩提果 %s、造化果 %s 一次入庫。',
  p_week,b->>'place',b#>>'{fruit,zhu}',b#>>'{fruit,bodhi}',b#>>'{fruit,creation}');
 INSERT INTO farm_v2_rank.reward_mail_intents(delivery_key,recipient,mail_kind,subject,body,bundle,available_at)
 VALUES(key_,p_actor,'ranking_reward',subject_,body_,b,atime) ON CONFLICT(delivery_key) DO NOTHING;
 SELECT * INTO STRICT q FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=key_;
 IF (q.recipient,q.mail_kind,q.subject,q.body,q.bundle,q.available_at) IS DISTINCT FROM
 (p_actor,'ranking_reward'::text,subject_,body_,b,atime)
 THEN RAISE EXCEPTION 'TERRACE_BREAK_LOWER_MAIL_INTENT_MISMATCH'; END IF;
 RETURN core.inbox_enqueue(q.recipient,'farm_v2',q.delivery_key,q.mail_kind,q.subject,q.body,
  '[{"assetKey":"farm_v2.rank_reward_bundle_v1","quantity":1}]'::jsonb,'transaction',q.available_at,NULL);
END $queue$;
CREATE FUNCTION farm_v2_terrace_sealed_private.finish_break_lower_mail_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $claim$
DECLARE w date; b jsonb; user_ uuid;
BEGIN
 user_:=NEW.recipient;
 IF auth.uid() IS DISTINCT FROM user_ OR NEW.bundle->>'owner' IS DISTINCT FROM user_::text
 THEN RAISE EXCEPTION 'TERRACE_BREAK_LOWER_VERIFIED_GRANT_REQUIRED'; END IF;
 w:=(NEW.bundle->>'week')::date;
 b:=farm_v2_terrace_sealed_private.break_lower_bundle_v1(w,user_);
 IF b IS NULL OR NEW.bundle IS DISTINCT FROM b
 OR NEW.delivery_key IS DISTINCT FROM ('farm_v2.terrace.break.lower:'||w::text||':'||user_::text)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE claim_enabled)
 OR NOT EXISTS(SELECT FROM core.mail_attachments a JOIN core.mail_messages m ON m.notification_id=a.message_id
   JOIN core.users u ON u.id=m.recipient_core_id
   WHERE a.id=NEW.attachment_id AND a.claimed_at IS NULL AND a.quantity=1 AND a.asset_key='farm_v2.rank_reward_bundle_v1'
    AND m.source='farm_v2' AND m.source_key=NEW.delivery_key AND m.kind='ranking_reward'
    AND m.retention='transaction' AND u.auth_user_id=user_ AND u.status='active')
 THEN RAISE EXCEPTION 'TERRACE_BREAK_LOWER_MAIL_AWARD_MISMATCH'; END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=user_::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_BREAK_LOWER_PLAYER_UNVERIFIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||user_::text));
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
 VALUES(user_,(b#>>'{fruit,zhu}')::int,(b#>>'{fruit,bodhi}')::int,(b#>>'{fruit,creation}')::int,
  'terrace_break_lower_mail:'||w::text||':'||user_::text);
 RETURN NEW;
END $claim$;
CREATE UNIQUE INDEX terrace_break_lower_mail_fruit_once_v1 ON public.farm_v2_terrace_fruit_grants(source)
 WHERE source LIKE 'terrace_break_lower_mail:%';
CREATE TRIGGER terrace_break_lower_mail_claim_v1 AFTER INSERT ON farm_v2_rank.reward_mail_grants
 FOR EACH ROW WHEN (NEW.bundle->>'source'='terrace-break-lower-v1')
 EXECUTE FUNCTION farm_v2_terrace_sealed_private.finish_break_lower_mail_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.approved_rank_award_v1(text,integer),
 farm_v2_terrace_sealed_private.break_lower_bundle_v1(date,uuid),
 farm_v2_terrace_sealed_private.queue_break_lower_mail_v1(date,uuid),
 farm_v2_terrace_sealed_private.finish_break_lower_mail_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Extend the exact existing worker; its signature, grants, policy and cron remain unchanged.
CREATE OR REPLACE FUNCTION public.farm_v2_break_rank_mail_maintenance_v1()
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
 -- Original worker and top-ten receipt path above are unchanged. Fruit-only
 -- places follow the same frozen cutoff, gate, shared mail and counters.
 FOR p IN SELECT r.actor_id FROM farm_v2_terrace.break_week_places_v1 r
  CROSS JOIN LATERAL farm_v2_terrace_sealed_private.approved_rank_award_v1('breach',r.place) a
  WHERE r.week=w AND r.place BETWEEN 11 AND 100 AND r.score>=a.threshold ORDER BY r.actor_id LOOP
  attempted:=attempted+1;
  IF farm_v2_terrace_sealed_private.queue_break_lower_mail_v1(w,p.actor_id) IS NOT NULL THEN n:=n+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN n=attempted THEN 'ready' ELSE 'incomplete' END,'week',w,
    'attempted',attempted,'accepted',n);
END $tick$;
COMMIT;
