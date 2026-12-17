-- Read-only bootstrap for the exact restricted runtime. Never returns keys or an owner connection.
DO $install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime' AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_SCOPE_WRONG_TARGET'; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.read_candidate_scope(
   p_host text,p_deployment text,p_source text
 ) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $scope$
 DECLARE r pg_roles%ROWTYPE; s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
   ids jsonb; pin text; ms bigint;
 BEGIN
   IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
      OR session_user<>'farm_v2_qa_friend_runtime' OR session_user=current_user
      OR p_host IS NULL OR p_deployment IS NULL OR p_source IS NULL THEN RETURN NULL; END IF;
   SELECT * INTO STRICT r FROM pg_roles WHERE rolname=session_user;
   IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
      OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid) THEN RETURN NULL; END IF;
   ms:=floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
   SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1
     WHERE enabled AND (farm_host,farm_deployment,farm_source)=(p_host,p_deployment,p_source)
      AND valid_until_ms>ms AND valid_until_ms-ms<=7200000;
   IF NOT FOUND OR (SELECT count(*) FROM public.farm_v2_friend_batch_candidate_scope_v1
      WHERE enabled AND (farm_host,farm_deployment,farm_source)=(p_host,p_deployment,p_source)
       AND valid_until_ms>ms AND valid_until_ms-ms<=7200000)<>1 THEN RETURN NULL; END IF;
   SELECT key_id INTO pin FROM public.farm_v2_friend_batch_candidate_verifier_v1 WHERE marker=s.marker;
   IF NOT FOUND OR pin !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
   SELECT jsonb_agg(u ORDER BY u) INTO ids FROM (
     SELECT actor_id u FROM public.farm_v2_friend_batch_candidate_member_v1 WHERE marker=s.marker AND enabled
     UNION SELECT target_id u FROM public.farm_v2_friend_batch_candidate_member_v1 WHERE marker=s.marker AND enabled
   ) a;
   IF ids IS NULL OR jsonb_array_length(ids)>64 THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('profile','fixed664-qa','marker',s.marker,'farmHost',s.farm_host,'coreHost',s.core_host,
      'farmDeployment',s.farm_deployment,'coreDeployment',s.core_deployment,'farmSource',s.farm_source,'coreSource',s.core_source,
      'expiresAt',s.valid_until_ms,'qaActors',ids,'keyId',pin);
 END $scope$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.read_candidate_scope(text,text,text) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.read_candidate_scope(text,text,text) TO farm_v2_qa_friend_runtime;
 $ddl$;
END $install$;
