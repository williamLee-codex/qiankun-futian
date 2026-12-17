-- Test-only write of settled-pair metadata. The existing trusted verifier
-- must validate the signed committed proof before calling; no assets/RLS grants.
DO $install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('farm_v2_qa_friend_runtime','farm_v2_qa_friend_verifier')
  AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))<>2
 THEN RAISE EXCEPTION 'FARM_QA_END_WRITER_INSTALL_DENIED'; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.mark_committed_child(
  p_digest text,p_target uuid,p_day bigint,p_left uuid,p_right uuid,p_hash text,p_deadline bigint
 ) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $mark$
 DECLARE
  v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
  s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
  r pg_roles%ROWTYPE; n bigint; child_hash text; child_key text; receipt_hash text;
  total integer; already_marked integer; changed integer; settled timestamptz;
 BEGIN
  IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
   OR session_user<>'farm_v2_qa_friend_verifier' OR session_user=current_user
   OR current_setting('transaction_isolation')<>'read committed'
   OR p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$' OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
   OR p_target IS NULL OR p_left IS NULL OR p_right IS NULL OR p_left=p_right OR p_deadline IS NULL
   OR p_day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())
  THEN RETURN false; END IF;
  SELECT * INTO STRICT r FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime';
  IF (SELECT count(*) FROM pg_roles x WHERE x.rolname IN ('farm_v2_qa_friend_verifier','farm_v2_qa_friend_runtime')
     AND x.rolcanlogin AND NOT(x.rolsuper OR x.rolbypassrls OR x.rolcreaterole OR x.rolcreatedb OR x.rolreplication)
     AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=x.oid))<>2
  THEN RETURN false; END IF;
  SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
  WHERE c.digest=decode(p_digest,'hex') AND c.login_oid=r.oid AND NOT c.revoked;
  IF NOT FOUND OR p_target=v.actor OR v.kind NOT IN ('ASSIST','BORROW') THEN RETURN false; END IF;
  SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=v.marker AND enabled FOR SHARE;
  IF NOT FOUND OR v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
  THEN RETURN false; END IF;
  PERFORM FROM public.farm_v2_friend_batch_candidate_member_v1 m
   WHERE m.marker=v.marker AND m.actor_id=v.actor AND m.target_id=p_target AND m.enabled FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM farm_v2_friend_candidate_journal_v1.capabilities c
   WHERE c.digest=v.digest AND c.login_oid=r.oid AND NOT c.revoked
    AND (c.marker,c.actor,c.request_id,c.kind,c.scope_digest,c.expires_at_ms)=
        (v.marker,v.actor,v.request_id,v.kind,v.scope_digest,v.expires_at_ms) FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  IF n<v.issued_at_ms OR n>=p_deadline OR p_deadline>least(s.valid_until_ms,v.expires_at_ms,n+12000)
  THEN RETURN false; END IF;
  child_hash:=encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',lower(v.kind),v.actor,v.request_id,p_target),'UTF8')),'hex');
  child_key:=format('farm-%s-all:%s:%s-%s-4%s-8%s-%s',lower(v.kind),p_day,
   substr(child_hash,1,8),substr(child_hash,9,4),substr(child_hash,14,3),substr(child_hash,18,3),substr(child_hash,21,12));
  PERFORM FROM public.farm_v2_friend_batch_pair_v1 p
   WHERE (p.actor_id,p.target_id,p.parent_id,p.request_id,p.kind,p.day_start,p.operation_id,p.target_operation_id)=
         (v.actor,p_target,v.request_id,child_key,v.kind,p_day,p_left,p_right) FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Same ordered row locks as the native paired recovery, before the receipt.
  WITH pair_rows AS MATERIALIZED (
   SELECT x.core_settled_at FROM public.farm_v2_authorization_attempt x
    WHERE ((x.id=p_left AND x.user_id=v.actor::text) OR (x.id=p_right AND x.user_id=p_target::text))
     AND x.request_id=child_key AND x.action='FRIEND:'||v.kind AND x.state='SETTLED'
    ORDER BY x.id FOR UPDATE
  ) SELECT count(*), count(core_settled_at) INTO total,already_marked FROM pair_rows;
  IF total<>2 OR already_marked NOT IN (0,2) THEN RETURN false; END IF;
  -- Fixed tuple layout matches the server's JSON.stringify. No unrelated
  -- receipt state is hashed or returned, and the exact DB pair is bound above.
  SELECT encode(sha256(convert_to(format('[true,%s,%s]',m.response->>'successful',
    replace((m.response->'landIds')::text,' ','')),'UTF8')),'hex') INTO receipt_hash
   FROM public.farm_v2_mutation m WHERE m.user_id=v.actor::text AND m.request_id=child_key
    AND m.action='FRIEND:'||v.kind||':'||p_target::text||':AUTO' AND m.transaction_state='COMPLETED'
    AND jsonb_typeof(m.response)='object' AND m.response->'oneClick'='true'::jsonb
    AND jsonb_typeof(m.response->'successful')='boolean'
    AND jsonb_typeof(m.response->'landIds')='array' FOR SHARE;
  settled:=clock_timestamp();
  IF receipt_hash IS DISTINCT FROM p_hash OR settled>=to_timestamp(p_deadline/1000.0)
   OR p_day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(settled)
  THEN RETURN false; END IF;
  IF already_marked=2 THEN RETURN true; END IF;
  UPDATE public.farm_v2_authorization_attempt SET core_settled_at=settled WHERE id IN(p_left,p_right);
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>2 THEN RAISE EXCEPTION 'FARM_QA_END_PAIR_NOT_ATOMIC'; END IF;
  RETURN true;
 END $mark$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.mark_committed_child(text,uuid,bigint,uuid,uuid,text,bigint) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.mark_committed_child(text,uuid,bigint,uuid,uuid,text,bigint)
  TO farm_v2_qa_friend_verifier;
 $ddl$;
END $install$;
