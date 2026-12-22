-- Reviewed QA-only port. Do not install in production. Requires all three original
-- Farm release candidates and the existing verified QA scope/capability/permit tables.
BEGIN;
DO $qa_install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR current_setting('farm_v2.friend_release_qa_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_friend_batch_release.record_verified_hold(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint,bigint)') IS NULL
 OR to_regprocedure('farm_v2_friend_batch_release.native_hold(uuid,uuid,uuid,uuid,text,text,bigint,text)') IS NULL
 OR to_regclass('farm_v2_friend_batch_release.pairs') IS NULL
 OR (SELECT count(*) FROM pg_roles r WHERE rolname IN('farm_v2_qa_friend_runtime','farm_v2_qa_friend_verifier') AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
 AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid))<>2
 THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_QA_WRONG_TARGET'; END IF;
END $qa_install$;

-- The original capability is the only actor selector. Both QA role logins must
-- still be independently restricted; no grants to any release schema/table.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.release_scope(
 p_digest text,p_expected_login text,p_target uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $qa$
DECLARE v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE; r pg_roles%ROWTYPE;
 rt pg_roles%ROWTYPE; ms bigint;
BEGIN
 IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
 OR session_user=current_user OR session_user<>p_expected_login
 OR p_expected_login NOT IN('farm_v2_qa_friend_runtime','farm_v2_qa_friend_verifier')
 OR p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' OR p_target IS NULL
 OR current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
 PERFORM 1 FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO STRICT r FROM pg_roles WHERE rolname=session_user;
 SELECT * INTO STRICT rt FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime';
 IF EXISTS(SELECT FROM pg_roles x WHERE x.oid IN(r.oid,rt.oid) AND
   (NOT x.rolcanlogin OR x.rolsuper OR x.rolbypassrls OR x.rolcreaterole OR x.rolcreatedb OR x.rolreplication
   OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=x.oid))) THEN RETURN NULL; END IF;
 SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
  WHERE c.digest=decode(p_digest,'hex') AND c.login_oid=rt.oid AND NOT c.revoked FOR SHARE;
 IF NOT FOUND OR p_target=v.actor OR v.kind NOT IN('ASSIST','BORROW') THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=v.marker AND enabled FOR SHARE;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF NOT FOUND OR ms<v.issued_at_ms OR ms>=least(v.expires_at_ms,s.valid_until_ms)
 OR s.valid_until_ms-ms>1800000
 OR v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
 OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 m
 WHERE (m.marker,m.actor_id,m.target_id)=(v.marker,v.actor,p_target) AND m.enabled)
 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('actorId',v.actor,'parentId',v.request_id,'kind',v.kind,'marker',v.marker,
  'expiresAt',least(v.expires_at_ms,s.valid_until_ms),
  'coreDeployment',s.core_deployment,'coreSource',s.core_source,
  'farmDeployment',s.farm_deployment,'farmSource',s.farm_source);
END $qa$;

-- Same old journal and exact native permits. The release recovery index mirrors
-- the already-registered pair and plan; it never creates new permit IDs.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.register_release_child(
 p_cap text,p_target uuid,p_day bigint,p_left uuid,p_right uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $qa$
DECLARE x jsonb; p public.farm_v2_friend_batch_pair_v1%ROWTYPE; pl jsonb;
BEGIN
 IF p_cap IS NULL OR p_cap!~'^[A-Za-z0-9_-]{43}$' OR p_day IS NULL
 OR p_left IS NULL OR p_right IS NULL OR p_left=p_right THEN RETURN false; END IF;
 x:=farm_v2_friend_candidate_journal_v1.release_scope(encode(sha256(convert_to(p_cap,'UTF8')),'hex'),'farm_v2_qa_friend_runtime',p_target);
 IF x IS NULL THEN RETURN false; END IF;
 SELECT b.plan INTO pl FROM farm_v2_friend_candidate_journal_v1.batches b
 WHERE (b.marker,b.actor,b.request_id,b.kind)=( (x->>'marker')::uuid,(x->>'actorId')::uuid,(x->>'parentId')::uuid,x->>'kind')
 AND b.receipt IS NULL AND b.plan->>'dayStart'=p_day::text AND EXISTS(
 SELECT FROM jsonb_array_elements(b.plan->'targets') e WHERE e->>'targetId'=p_target::text);
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT farm_v2_friend_candidate_journal_v1.register_child(p_cap,p_target,p_day,p_left,p_right) THEN RETURN false; END IF;
 SELECT * INTO STRICT p FROM public.farm_v2_friend_batch_pair_v1
 WHERE (operation_id,target_operation_id,actor_id,target_id,parent_id,kind,day_start)=
 (p_left,p_right,(x->>'actorId')::uuid,p_target,(x->>'parentId')::uuid,x->>'kind',p_day);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(pl->'targets') e WHERE e->>'targetId'=p_target::text
 AND p.request_id='farm-'||lower(p.kind)||'-all:'||p.day_start::text||':'||(e->>'requestId'))
 THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_QA_PLAN_MISMATCH'; END IF;
 INSERT INTO farm_v2_friend_batch_release.plans(actor,parent,kind,plan)
 VALUES(p.actor_id,p.parent_id,p.kind,pl) ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT FROM farm_v2_friend_batch_release.plans q WHERE
 (q.actor,q.parent,q.kind,q.plan)=(p.actor_id,p.parent_id,p.kind,pl) AND q.receipt IS NULL)
 THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_QA_PLAN_MISMATCH'; END IF;
 INSERT INTO farm_v2_friend_batch_release.pairs(actor,parent,target,day_start,child_request,kind,operation,target_operation)
 VALUES(p.actor_id,p.parent_id,p.target_id,p.day_start,p.request_id,p.kind,p.operation_id,p.target_operation_id);
 RETURN true;
END $qa$;

-- Only the existing independent QA verifier receives this exact signed digest,
-- after the JS verifier has checked the original Ed25519 dual release-domain signature.
-- The native release sink itself is never exposed to the QA runtime.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.record_release_hold(
 p_cap_digest text,p_binding jsonb,p_digest text,p_verified bigint,p_expires bigint
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $qa$
DECLARE x jsonb; p farm_v2_friend_batch_release.pairs%ROWTYPE;
BEGIN
 IF jsonb_typeof(p_binding) IS DISTINCT FROM 'object' OR length(p_binding::text)>8192
 OR p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' THEN RETURN false; END IF;
 x:=farm_v2_friend_candidate_journal_v1.release_scope(p_cap_digest,'farm_v2_qa_friend_verifier',(p_binding->>'targetId')::uuid);
 IF x IS NULL OR (p_binding->>'actorId',p_binding->>'parentId',p_binding->>'kind') IS DISTINCT FROM
 (x->>'actorId',x->>'parentId',x->>'kind') OR p_expires>(x->>'expiresAt')::bigint THEN RETURN false; END IF;
 SELECT * INTO p FROM farm_v2_friend_batch_release.pairs q WHERE
 (q.actor,q.target,q.parent,q.child_request,q.kind,q.day_start,q.operation,q.target_operation)=
 ((p_binding->>'actorId')::uuid,(p_binding->>'targetId')::uuid,(p_binding->>'parentId')::uuid,p_binding->>'requestId',
 p_binding->>'kind',(p_binding->>'dayStart')::bigint,(p_binding->>'operationId')::uuid,(p_binding->>'targetOperationId')::uuid);
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN farm_v2_friend_batch_release.record_verified_hold(p.actor,p.target,p.parent,p.child_request,p.kind,p.day_start,
 p.operation,p.target_operation,p_digest,p_verified,p_expires);
END $qa$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.release_scope(text,text,uuid),
 farm_v2_friend_candidate_journal_v1.register_release_child(text,uuid,bigint,uuid,uuid),
 farm_v2_friend_candidate_journal_v1.record_release_hold(text,jsonb,text,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.register_release_child(text,uuid,bigint,uuid,uuid) TO farm_v2_qa_friend_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.record_release_hold(text,jsonb,text,bigint,bigint) TO farm_v2_qa_friend_verifier;
COMMIT;
