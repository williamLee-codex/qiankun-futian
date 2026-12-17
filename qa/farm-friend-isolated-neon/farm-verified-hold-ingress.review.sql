-- Isolated Farm QA only. Extends the private, existing hold sink to the
-- verifier when entered through a capability-scoped definer. No direct grant.
DO $install$
DECLARE proc_body text;
 old_gate constant text:='IF NOT public.farm_v2_friend_batch_candidate_native_target_v1() OR current_user<>session_user';
 new_gate constant text:='IF NOT ((current_user=session_user AND public.farm_v2_friend_batch_candidate_native_target_v1())
 OR (session_user=''farm_v2_qa_friend_verifier'' AND current_user<>session_user
 AND farm_v2_friend_candidate_journal_v1.target_is_owner_fixture()))';
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_verifier'
   AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_HOLD_INSTALL_DENIED'; END IF;
 proc_body:=pg_get_functiondef('public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)'::regprocedure);
 IF length(proc_body)-length(replace(proc_body,old_gate,''))<>length(old_gate)
 OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL
    aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE p.oid='public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)'::regprocedure
      AND (p.prosecdef OR acl.grantee<>p.proowner))
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_HOLD_BASE_MISMATCH'; END IF;
 EXECUTE replace(proc_body,old_gate,new_gate);
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.bind_candidate_hold(
   p_cap_digest text,p_binding jsonb,p_signed_digest text
 ) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $bind$
 DECLARE v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
         s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
         r pg_roles%ROWTYPE; login_role pg_roles%ROWTYPE; ms bigint;
 BEGIN
   IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
    OR session_user<>'farm_v2_qa_friend_verifier' OR session_user=current_user
    OR p_cap_digest IS NULL OR p_cap_digest!~'^[a-f0-9]{64}$'
    OR jsonb_typeof(p_binding) IS DISTINCT FROM 'object' OR length(p_binding::text)>8192
   THEN RETURN NULL; END IF;
   SELECT * INTO STRICT r FROM pg_roles WHERE rolname=session_user;
   SELECT * INTO STRICT login_role FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime';
   IF (SELECT count(*) FROM pg_roles x WHERE x.oid IN(r.oid,login_role.oid) AND x.rolcanlogin
      AND NOT(x.rolsuper OR x.rolbypassrls OR x.rolcreaterole OR x.rolcreatedb OR x.rolreplication)
      AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=x.oid))<>2 THEN RETURN NULL; END IF;
   SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
     WHERE c.digest=decode(p_cap_digest,'hex') AND c.login_oid=login_role.oid AND NOT c.revoked FOR SHARE;
   IF NOT FOUND OR (p_binding->>'marker',p_binding->>'actorId',p_binding->>'parentId',p_binding->>'kind')
     IS DISTINCT FROM (v.marker::text,v.actor::text,v.request_id::text,v.kind) THEN RETURN NULL; END IF;
   SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=v.marker AND enabled FOR SHARE;
   ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
   IF NOT FOUND OR ms<v.issued_at_ms OR ms>=least(v.expires_at_ms,s.valid_until_ms)
     OR v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s) THEN RETURN NULL; END IF;
   RETURN public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(p_binding,p_signed_digest,s.farm_source,s.core_source);
 END $bind$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.bind_candidate_hold(text,jsonb,text) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.bind_candidate_hold(text,jsonb,text) TO farm_v2_qa_friend_verifier;
 $ddl$;
END $install$;
