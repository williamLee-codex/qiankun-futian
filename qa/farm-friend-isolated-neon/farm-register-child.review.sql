-- QA only: reserve the exact two OPEN permits using the existing batch capability.
-- No table privilege, held-grant authority or asset access is granted.
DO $install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime'
   AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_REGISTRATION_INSTALL_DENIED'; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.register_child(
   p_cap text,p_target uuid,p_day bigint,p_left uuid,p_right uuid
 ) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $reserve$
 DECLARE v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
         s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
         r pg_roles%ROWTYPE; h text; k text; ms bigint;
 BEGIN
   IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
      OR session_user<>'farm_v2_qa_friend_runtime' OR session_user=current_user
      OR current_setting('transaction_isolation')<>'read committed'
      OR p_cap IS NULL OR p_cap !~ '^[A-Za-z0-9_-]{43}$' OR p_target IS NULL
      OR p_left IS NULL OR p_right IS NULL OR p_left=p_right
      OR p_day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())
   THEN RETURN FALSE; END IF;
   SELECT * INTO STRICT r FROM pg_roles WHERE rolname=session_user;
   IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
      OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid) THEN RETURN FALSE; END IF;
   SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
   WHERE c.digest=sha256(convert_to(p_cap,'UTF8')) AND c.login_oid=r.oid AND NOT c.revoked FOR SHARE;
   IF NOT FOUND OR p_target=v.actor OR v.kind NOT IN ('ASSIST','BORROW') THEN RETURN FALSE; END IF;
   SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=v.marker AND enabled FOR SHARE;
   IF NOT FOUND OR v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
   THEN RETURN FALSE; END IF;
   PERFORM 1 FROM public.farm_v2_friend_batch_candidate_member_v1 m
   WHERE m.marker=v.marker AND m.actor_id=v.actor AND m.target_id=p_target AND m.enabled FOR SHARE;
   IF NOT FOUND THEN RETURN FALSE; END IF;
   h:=encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',lower(v.kind),v.actor,v.request_id,p_target),'UTF8')),'hex');
   k:=format('farm-%s-all:%s:%s-%s-4%s-8%s-%s',lower(v.kind),p_day,
     substr(h,1,8),substr(h,9,4),substr(h,14,3),substr(h,18,3),substr(h,21,12));
   PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-qa-register-child:'||v.actor::text||':'||k,0));
   ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
   IF ms<v.issued_at_ms OR ms>=least(s.valid_until_ms,v.expires_at_ms)
      OR p_day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())
      OR EXISTS(SELECT FROM public.farm_v2_friend_batch_pair_v1 WHERE actor_id=v.actor AND request_id=k)
      OR EXISTS(SELECT FROM public.farm_v2_mutation WHERE user_id=v.actor::text AND request_id=k)
   THEN RETURN FALSE; END IF;
   INSERT INTO public.farm_v2_authorization_attempt(id,user_id,request_id,action,state)
   VALUES (p_left,v.actor::text,k,'FRIEND:'||v.kind,'OPEN'),(p_right,p_target::text,k,'FRIEND:'||v.kind,'OPEN');
   INSERT INTO public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start)
   VALUES(p_left,p_right,v.actor,p_target,v.request_id,k,v.kind,p_day);
   RETURN TRUE;
 END $reserve$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.register_child(text,uuid,bigint,uuid,uuid) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.register_child(text,uuid,bigint,uuid,uuid) TO farm_v2_qa_friend_runtime;
 $ddl$;
END $install$;
