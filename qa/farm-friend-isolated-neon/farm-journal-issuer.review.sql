-- Deploy only inside the already provisioned synthetic Farm QA DB.
-- This is an issuer, not proof that a subject logged in. Its caller must
-- independently verify the dedicated fvs1 launch before issuance.
DO $qa_issuer_install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_verifier' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ISSUER_INSTALL_DENIED'; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.issue_bound_capability(
  p_digest bytea,p_marker uuid,p_actor uuid,p_request uuid,p_kind text
 ) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $issue$
 DECLARE s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
         login_role pg_roles%ROWTYPE; issuer pg_roles%ROWTYPE; now_ms bigint;
 BEGIN
  IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
   OR session_user<>'farm_v2_qa_friend_verifier' OR current_user=session_user
   OR current_setting('transaction_isolation')<>'read committed'
   OR p_digest IS NULL OR octet_length(p_digest)<>32 OR p_actor IS NULL OR p_request IS NULL
   OR p_kind IS NULL OR p_kind NOT IN ('ASSIST','BORROW') OR p_marker IS NULL
  THEN RETURN false; END IF;
  SELECT * INTO STRICT issuer FROM pg_roles WHERE rolname=session_user;
  SELECT * INTO STRICT login_role FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime';
  IF EXISTS(SELECT FROM pg_roles r WHERE r.oid IN (issuer.oid,login_role.oid)
      AND (NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
           OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid)))
  OR pg_has_role(session_user,current_user,'MEMBER') THEN RETURN false; END IF;
  SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1
   WHERE marker=p_marker AND enabled FOR SHARE;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1
      WHERE marker=p_marker AND actor_id=p_actor AND enabled)
  THEN RETURN false; END IF;
  now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  IF s.valid_until_ms <= now_ms THEN RETURN false; END IF;
  INSERT INTO farm_v2_friend_candidate_journal_v1.capabilities
    (digest,marker,actor,request_id,kind,login_oid,scope_digest,issued_at_ms,expires_at_ms)
  VALUES (p_digest,p_marker,p_actor,p_request,p_kind,login_role.oid,
    farm_v2_friend_candidate_journal_v1.scope_fingerprint(s),now_ms,least(s.valid_until_ms,now_ms+120000))
  ON CONFLICT DO NOTHING;
  RETURN FOUND;
 END $issue$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.issue_bound_capability(bytea,uuid,uuid,uuid,text) FROM PUBLIC;
 GRANT USAGE ON SCHEMA farm_v2_friend_candidate_journal_v1 TO farm_v2_qa_friend_verifier,farm_v2_qa_friend_runtime;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.issue_bound_capability(bytea,uuid,uuid,uuid,text)
  TO farm_v2_qa_friend_verifier;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.invoke_capability(text,text,jsonb) TO farm_v2_qa_friend_runtime;
 $ddl$;
END $qa_issuer_install$;
