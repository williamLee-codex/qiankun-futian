-- Test-only minimal receipt and paired End read. No economic writes or raw grants.
DO $install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime'
    AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_CHILD_GATEWAY_INSTALL_DENIED'; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.read_committed_child(
   p_cap text,p_target uuid,p_day bigint
 ) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $receive$
 DECLARE v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
         s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
         r pg_roles%ROWTYPE; h record; child_hash text; child_key text; n bigint;
 BEGIN
   IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
      OR session_user<>'farm_v2_qa_friend_runtime' OR session_user=current_user
      OR p_cap IS NULL OR p_cap !~ '^[A-Za-z0-9_-]{43}$' OR p_target IS NULL
      OR p_day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())
   THEN RETURN NULL; END IF;
   SELECT * INTO STRICT r FROM pg_roles WHERE rolname=session_user;
   IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
      OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid) THEN RETURN NULL; END IF;
   SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
   WHERE c.digest=sha256(convert_to(p_cap,'UTF8')) AND c.login_oid=r.oid AND NOT c.revoked;
   IF NOT FOUND OR p_target=v.actor OR v.kind NOT IN ('ASSIST','BORROW') THEN RETURN NULL; END IF;
   SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=v.marker AND enabled;
   n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
   IF NOT FOUND OR n<v.issued_at_ms OR n>=least(s.valid_until_ms,v.expires_at_ms)
      OR v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
      OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 m
                    WHERE m.marker=v.marker AND m.actor_id=v.actor AND m.target_id=p_target AND m.enabled)
   THEN RETURN NULL; END IF;
   child_hash:=encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',lower(v.kind),v.actor,v.request_id,p_target),'UTF8')),'hex');
   child_key:=format('farm-%s-all:%s:%s-%s-4%s-8%s-%s',lower(v.kind),p_day,
     substr(child_hash,1,8),substr(child_hash,9,4),substr(child_hash,14,3),substr(child_hash,18,3),substr(child_hash,21,12));
   SELECT p.operation_id,p.target_operation_id,x.core_settled_at IS NOT NULL AS done,m.response INTO h
   FROM public.farm_v2_friend_batch_pair_v1 p
   JOIN public.farm_v2_authorization_attempt x ON x.id=p.operation_id AND x.user_id=p.actor_id::text
     AND x.request_id=p.request_id AND x.action='FRIEND:'||p.kind
   JOIN public.farm_v2_authorization_attempt y ON y.id=p.target_operation_id AND y.user_id=p.target_id::text
     AND y.request_id=p.request_id AND y.action=x.action
   JOIN public.farm_v2_mutation m ON m.user_id=p.actor_id::text AND m.request_id=p.request_id
     AND m.action='FRIEND:'||p.kind||':'||p.target_id::text||':AUTO' AND m.transaction_state='COMPLETED'
   WHERE (p.actor_id,p.target_id,p.parent_id,p.request_id,p.kind,p.day_start)=
         (v.actor,p_target,v.request_id,child_key,v.kind,p_day)
     AND x.state IN ('SETTLED','FENCED') AND y.state IN ('SETTLED','FENCED')
     AND (x.core_settled_at IS NULL)=(y.core_settled_at IS NULL);
   IF NOT FOUND OR jsonb_typeof(h.response) IS DISTINCT FROM 'object'
     OR h.response->'oneClick' IS DISTINCT FROM 'true'::jsonb
     OR jsonb_typeof(h.response->'successful') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(h.response->'landIds') IS DISTINCT FROM 'array'
   THEN RETURN NULL; END IF;
   IF jsonb_array_length(h.response->'landIds') > (CASE WHEN v.kind='ASSIST' THEN 5 ELSE 2 END)
     OR h.response->'successful' IS DISTINCT FROM to_jsonb(jsonb_array_length(h.response->'landIds')>0)
     OR EXISTS(SELECT FROM jsonb_array_elements(h.response->'landIds') AS e(i)
       WHERE jsonb_typeof(e.i)<>'number' OR e.i::text !~ (CASE WHEN v.kind='ASSIST' THEN '^[1-5]$' ELSE '^[2-5]$' END))
     OR (SELECT count(DISTINCT e.i) FROM jsonb_array_elements(h.response->'landIds') AS e(i)) <> jsonb_array_length(h.response->'landIds')
   THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('operationId',h.operation_id,'targetOperationId',h.target_operation_id,'coreSettled',h.done,
     'receipt',jsonb_build_object('oneClick',true,'successful',h.response->'successful','landIds',h.response->'landIds'));
 END $receive$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.read_committed_child(text,uuid,bigint) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.read_committed_child(text,uuid,bigint) TO farm_v2_qa_friend_runtime;
 $ddl$;
END $install$;
