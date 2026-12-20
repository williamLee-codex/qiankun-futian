-- Narrow forward change to reviewed 0025; keeps both old policy and Peak disabled
-- where disabled before. Peak-only policy is optional and never enabled here.
DO $peak_mail_scope$
DECLARE p oid; source text;
BEGIN
 IF current_user IN ('farm_v2_runtime','anon','authenticated','service_role')
 OR current_user<>session_user THEN RAISE EXCEPTION 'PEAK_MAIL_MIGRATION_WRONG_ROLE'; END IF;
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 PERFORM set_config('lock_timeout','2500ms',true);
 ALTER TABLE farm_v2_rank.reward_mail_control
   ADD COLUMN peak_send_enabled boolean NOT NULL DEFAULT false,
   ADD COLUMN peak_claim_enabled boolean NOT NULL DEFAULT false,
   ADD CONSTRAINT peak_mail_send_requires_claim CHECK(NOT peak_send_enabled OR peak_claim_enabled);

 p:=to_regprocedure('public.farm_v2_rank_mail_maintenance()');
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND proowner=current_user::regrole
     AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='e84e990925d0f43d244f7486bde34206096647c0d40165b3239b38cb6ac3717f')
 THEN RAISE EXCEPTION 'PEAK_MAIL_0025_DRIFT: %',p; END IF;
 source:=replace(pg_get_functiondef(p),E'\r\n',E'\n');
 source:=replace(source,$old$ IF NOT EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled)
    AND NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 THEN RETURN jsonb_build_object('status','paused'); END IF;$old$,$new$ SELECT send_enabled AND claim_enabled, peak_send_enabled AND peak_claim_enabled
 INTO STRICT shared_mail, peak_mail FROM farm_v2_rank.reward_mail_control;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled)
    AND NOT shared_mail AND NOT peak_mail
 THEN RETURN jsonb_build_object('status','paused'); END IF;$new$);
 source:=replace(source,$old$n_failed int:=0;n_rank_imported int:=0;n_rank_deferred int:=0;$old$,$new$n_failed int:=0;n_rank_imported int:=0;n_rank_deferred int:=0; shared_mail boolean; shared_awards boolean; peak_mail boolean;$new$);
 source:=replace(source,$old$ IF EXISTS(SELECT FROM farm_v2_rank.earnings_import_control WHERE enabled)$old$,$new$ IF (shared_mail OR EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled))
    AND EXISTS(SELECT FROM farm_v2_rank.earnings_import_control WHERE enabled)$new$);
 source:=replace(source,$old$ FOR status IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(clock_timestamp()) LOOP$old$,$new$ IF shared_mail OR EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled) THEN
 FOR status IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(clock_timestamp()) LOOP$new$);
 source:=replace(source,$old$ END LOOP;
 IF EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 AND EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled) THEN$old$,$new$ END LOOP;
 END IF;
 shared_awards:=shared_mail AND EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled);
 IF peak_mail OR shared_awards THEN$new$);
 source:=replace(source,$old$WHERE p.finalized_at IS NOT NULL AND s.member_id IS NOT NULL$old$,$new$WHERE shared_awards AND p.finalized_at IS NOT NULL AND s.member_id IS NOT NULL$new$);
 source:=replace(source,$old$AS t FROM farm_v2_rank.achievements a$old$,$new$AS t FROM farm_v2_rank.achievements a WHERE peak_mail$new$);
 source:=replace(source,$old$SELECT m.delivery_key,m.earned_at FROM farm_v2_rank.merit_pending_realms m$old$,$new$SELECT m.delivery_key,m.earned_at FROM farm_v2_rank.merit_pending_realms m WHERE shared_awards$new$);
 EXECUTE source;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=
   'e54b01d63d13861cf0f3ba416f06c50fd1aff5cf9ab7850ae815641136562036')
 THEN RAISE EXCEPTION 'PEAK_MAIL_PATCH_MISMATCH: %',p; END IF;

 p:=to_regprocedure('farm_v2_rank.queue_frozen_reward_mail(text)');
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND proowner=current_user::regrole
     AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='5d01a2055501189a8a9e0b9bd52aeabca09e97c2aef4ad9bcc19d3c1c43ec813')
 THEN RAISE EXCEPTION 'PEAK_MAIL_0025_DRIFT: %',p; END IF;
 source:=replace(pg_get_functiondef(p),E'\r\n',E'\n');
 source:=replace(source,$old$ IF NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 THEN RETURN NULL; END IF;$old$,$new$ IF NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control
   WHERE (send_enabled AND claim_enabled AND NOT starts_with(p_delivery_key,'farm_v2.peak:') AND EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled))
      OR (peak_send_enabled AND peak_claim_enabled AND starts_with(p_delivery_key,'farm_v2.peak:')))
 THEN RETURN NULL; END IF;$new$);
 EXECUTE source;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=
   '1aa352b3943e6acd819277a44027ea45f20d2649d9dea9666cebc7c5d586fc62')
 THEN RAISE EXCEPTION 'PEAK_MAIL_PATCH_MISMATCH: %',p; END IF;

 p:=to_regprocedure('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)');
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND proowner=current_user::regrole
     AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='4995ed00fc7361af69b7c09220bfd4ccfa1c459d42b48c9995bc8a6c53c5ca87')
 THEN RAISE EXCEPTION 'PEAK_MAIL_0025_DRIFT: %',p; END IF;
 source:=replace(pg_get_functiondef(p),E'\r\n',E'\n');
 source:=replace(source,$old$WHERE c.send_enabled AND c.claim_enabled AND i.recipient=p_user AND i.delivery_key=p_key$old$,$new$WHERE ((c.send_enabled AND c.claim_enabled AND NOT starts_with(p_key,'farm_v2.peak:'))
      OR (c.peak_send_enabled AND c.peak_claim_enabled AND i.bundle->>'source'='peak' AND starts_with(i.delivery_key,'farm_v2.peak:')))
    AND i.recipient=p_user AND i.delivery_key=p_key$new$);
 EXECUTE source;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=
   '9ba9ee5fbf3f23fcd086ccfcc4e8bd0976222fe021ba17fc87b471575385a511')
 THEN RAISE EXCEPTION 'PEAK_MAIL_PATCH_MISMATCH: %',p; END IF;

 p:=to_regprocedure('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)');
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND proowner=current_user::regrole
     AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='d699a1033c3b122f18d1ba87831598dc285bf4619e98873c8e33ede513988262')
 THEN RAISE EXCEPTION 'PEAK_MAIL_0025_DRIFT: %',p; END IF;
 source:=replace(pg_get_functiondef(p),E'\r\n',E'\n');
 source:=replace(source,$old$WHERE claim_enabled)$old$,$new$WHERE claim_enabled OR peak_claim_enabled)$new$);
 source:=replace(source,$old$ IF NOT FOUND THEN RAISE EXCEPTION 'FARM_RANK_MAIL_NOT_OWNED' USING ERRCODE='42501'; END IF;$old$,$new$ IF NOT FOUND THEN RAISE EXCEPTION 'FARM_RANK_MAIL_NOT_OWNED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE (claim_enabled AND NOT starts_with(intent.delivery_key,'farm_v2.peak:'))
   OR (peak_claim_enabled AND intent.bundle->>'source'='peak' AND starts_with(intent.delivery_key,'farm_v2.peak:')))
 THEN RAISE EXCEPTION 'FARM_RANK_MAIL_UNAUTHORIZED' USING ERRCODE='42501'; END IF;$new$);
 EXECUTE source;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=p AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=
   '4a6d2785375cba213ae12e3d2c3547d013c257c8636a3652d5ab815dd2678140')
 THEN RAISE EXCEPTION 'PEAK_MAIL_PATCH_MISMATCH: %',p; END IF;
END $peak_mail_scope$;
