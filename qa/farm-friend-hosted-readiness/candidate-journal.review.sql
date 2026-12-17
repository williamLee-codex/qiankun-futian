-- Unmounted exact acceptance DB review migration; no roles, grants or seeds.
BEGIN;
DO $boundary$
BEGIN
 IF current_database()<>'farm_v2_acceptance_20261217' OR current_user<>'neondb_owner'
 OR session_user<>current_user OR to_regprocedure('public.farm_v2_friend_batch_candidate_native_target_v1()') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_INSTALL_DENIED'; END IF;
 IF public.farm_v2_friend_batch_candidate_native_target_v1() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_INSTALL_DENIED'; END IF;
END $boundary$;
CREATE SCHEMA farm_v2_friend_candidate_journal_v1;
CREATE TABLE farm_v2_friend_candidate_journal_v1.batches(
 marker uuid NOT NULL REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 actor uuid NOT NULL, request_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
 plan jsonb NOT NULL, receipt jsonb, work_xid xid8, progress jsonb NOT NULL DEFAULT '{"successful":0,"skipped":0}',
 PRIMARY KEY(marker,actor,request_id),
 CHECK ((plan->>'actorId'=actor::text AND plan->>'requestId'=request_id::text AND
    coalesce(plan->>'kind','BORROW')=kind AND jsonb_typeof(plan->'targets')='array' AND
    jsonb_array_length(plan->'targets') BETWEEN CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END AND 512) IS TRUE),
 CHECK ((jsonb_typeof(progress->'successful')='number' AND jsonb_typeof(progress->'skipped')='number' AND
    (progress->>'successful') ~ '^[0-9]{1,3}$' AND (progress->>'skipped') ~ '^[0-9]{1,3}$' AND
    (progress->>'successful')::int+(progress->>'skipped')::int <= jsonb_array_length(plan->'targets')) IS TRUE),
 CHECK (receipt IS NULL OR ((receipt->>'status'='complete' AND receipt->'pending'='0'::jsonb AND
    jsonb_typeof(receipt->'successful')='number' AND jsonb_typeof(receipt->'skipped')='number' AND
    (receipt->>'successful') ~ '^[0-9]{1,3}$' AND (receipt->>'skipped') ~ '^[0-9]{1,3}$' AND
    (receipt->>'successful')::int+(receipt->>'skipped')::int=jsonb_array_length(plan->'targets')) IS TRUE))
);
ALTER TABLE farm_v2_friend_candidate_journal_v1.batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA farm_v2_friend_candidate_journal_v1 FROM PUBLIC;
REVOKE ALL ON TABLE farm_v2_friend_candidate_journal_v1.batches FROM PUBLIC;


-- Identical physical boundary after switching to SECURITY DEFINER. The entry
-- wrapper below authenticates session_user separately; the owner helper and
-- data are never granted to that login.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.target_is_owner_fixture()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $catalog$
 SELECT current_database()='farm_v2_acceptance_20261217' AND current_user='neondb_owner'
 AND current_setting('server_version_num')::int/10000=18
 AND EXISTS(SELECT FROM pg_database WHERE datname='neondb' AND datallowconn)
 AND EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=current_user)
 AND NOT EXISTS(SELECT FROM pg_database d CROSS JOIN LATERAL
   aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 AND (SELECT count(*) FROM pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='cool-heart-51218275') OR
        (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))=2
$catalog$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() FROM PUBLIC;

CREATE FUNCTION farm_v2_friend_candidate_journal_v1.apply(
 p_action text,p_marker uuid,p_farm_deployment text,p_core_deployment text,
 p_farm_source text,p_core_source text,p_farm_host text,p_core_host text,
 p_actor uuid,p_request uuid,p_kind text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE
 b farm_v2_friend_candidate_journal_v1.batches%ROWTYPE;
 day_ms bigint; success_count int; skip_count int; prev_success int; prev_skip int;
 locked boolean;
BEGIN
 IF farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() IS DISTINCT FROM true
 OR current_setting('transaction_isolation')<>'read committed'
 OR p_action IS NULL OR p_action NOT IN ('read','put','checkpoint','seal','lock','check-lock')
 OR p_marker IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('ASSIST','BORROW')
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_CLOSED'; END IF;
 IF NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_scope_v1 s
   WHERE (s.marker,s.farm_deployment,s.core_deployment,s.farm_source,s.core_source,s.farm_host,s.core_host)=
   (p_marker,p_farm_deployment,p_core_deployment,p_farm_source,p_core_source,p_farm_host,p_core_host)
   AND s.enabled AND floor(extract(epoch FROM clock_timestamp())*1000)<s.valid_until_ms)
 OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 m
   WHERE m.marker=p_marker AND m.actor_id=p_actor AND (p_action='read' OR m.enabled))
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_SCOPE'; END IF;
 day_ms:=public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp());
 SELECT * INTO b FROM farm_v2_friend_candidate_journal_v1.batches
 WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request);
 IF b.actor IS NOT NULL AND b.kind<>p_kind THEN RAISE EXCEPTION 'REQUEST_ID_ACTION_MISMATCH'; END IF;
 IF p_action IN ('lock','check-lock','checkpoint','seal') THEN
  IF b.actor IS NULL THEN RAISE EXCEPTION 'INVALID_BORROW_ALL_JOURNAL'; END IF;
  IF p_action='lock' THEN
   BEGIN
    PERFORM 1 FROM farm_v2_friend_candidate_journal_v1.batches
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN 'false'::jsonb; END IF;
    UPDATE farm_v2_friend_candidate_journal_v1.batches SET work_xid=pg_current_xact_id()
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request);
    RETURN 'true'::jsonb;
   EXCEPTION WHEN lock_not_available THEN
    RETURN 'false'::jsonb;
   END;
  END IF;
  -- The transaction's 64-bit XID stamps only via the row lock above; a
  -- later connection or transaction cannot reuse a prior stamp.
  locked:=coalesce(b.work_xid=pg_current_xact_id_if_assigned(),false);
  IF p_action='check-lock' THEN RETURN to_jsonb(locked); END IF;
  IF locked IS DISTINCT FROM true THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_LOCK_REQUIRED'; END IF;
  SELECT * INTO STRICT b FROM farm_v2_friend_candidate_journal_v1.batches
   WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) FOR UPDATE;
 END IF;
 IF p_action='put' AND b.actor IS NULL THEN
  IF p_payload->'dayStart' IS DISTINCT FROM to_jsonb(day_ms) THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
  IF jsonb_typeof(p_payload->'targets') IS DISTINCT FROM 'array' OR EXISTS(
   SELECT FROM jsonb_array_elements(p_payload->'targets') x
    CROSS JOIN LATERAL (SELECT encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',
       lower(p_kind),p_actor,p_request,x->>'targetId'),'UTF8')),'hex') AS child_hash) h
    WHERE NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 m
     WHERE m.marker=p_marker AND m.actor_id=p_actor AND m.target_id::text=x->>'targetId' AND m.enabled)
      OR x->>'requestId' IS DISTINCT FROM format('%s-%s-4%s-8%s-%s',
       substr(h.child_hash,1,8),substr(h.child_hash,9,4),substr(h.child_hash,14,3),substr(h.child_hash,18,3),substr(h.child_hash,21,12))
  ) OR (SELECT count(DISTINCT x->>'targetId') FROM jsonb_array_elements(p_payload->'targets') x)
     <>jsonb_array_length(p_payload->'targets')
  THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_SCOPE'; END IF;
  INSERT INTO farm_v2_friend_candidate_journal_v1.batches(marker,actor,request_id,kind,plan)
    VALUES(p_marker,p_actor,p_request,p_kind,p_payload) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT b FROM farm_v2_friend_candidate_journal_v1.batches
    WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request);
  IF b.kind<>p_kind THEN RAISE EXCEPTION 'REQUEST_ID_ACTION_MISMATCH'; END IF;
 ELSIF p_action IN ('checkpoint','seal') THEN
  IF b.receipt IS NULL THEN
   success_count:=(p_payload->>'successful')::int; skip_count:=(p_payload->>'skipped')::int;
   prev_success:=(b.progress->>'successful')::int; prev_skip:=(b.progress->>'skipped')::int;
   IF p_action='checkpoint' THEN
    IF b.plan->'dayStart' IS DISTINCT FROM to_jsonb(day_ms) THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
    IF NOT ((success_count=prev_success+1 AND skip_count=prev_skip) OR
            (success_count=prev_success AND skip_count=prev_skip+1)) IS TRUE
    THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT'; END IF;
    UPDATE farm_v2_friend_candidate_journal_v1.batches SET progress=p_payload
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) RETURNING * INTO b;
   ELSE
    IF NOT (success_count>=prev_success AND skip_count>=prev_skip) IS TRUE THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT'; END IF;
    UPDATE farm_v2_friend_candidate_journal_v1.batches SET receipt=p_payload
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) RETURNING * INTO b;
   END IF;
  ELSIF p_action='checkpoint' THEN
   RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT';
  END IF;
 END IF;
 IF b.actor IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('plan',b.plan,'progress',b.progress,'receipt',b.receipt);
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.apply(text,uuid,text,text,text,text,text,text,uuid,uuid,text,jsonb) FROM PUBLIC;

-- Owner-issued, temporary capability; never feed a Core token/session here.
-- No role, seed or permission changes are part of this review migration.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.scope_fingerprint(
 p public.farm_v2_friend_batch_candidate_scope_v1
) RETURNS bytea LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $pins$
 SELECT sha256(convert_to(jsonb_build_array('qiankun-futian','fixed664-qa',p.marker,
  p.farm_project,p.core_project,p.farm_environment,p.core_environment,p.farm_host,p.core_host,
  p.farm_deployment,p.core_deployment,p.farm_source,p.core_source)::text,'UTF8'))
$pins$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.scope_fingerprint(
 public.farm_v2_friend_batch_candidate_scope_v1) FROM PUBLIC;


CREATE TABLE farm_v2_friend_candidate_journal_v1.capabilities(
 digest bytea PRIMARY KEY CHECK(octet_length(digest)=32),
 marker uuid NOT NULL REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 actor uuid NOT NULL, request_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
 login_oid oid NOT NULL,
 scope_digest bytea NOT NULL CHECK(octet_length(scope_digest)=32),
 issued_at_ms bigint NOT NULL,
 expires_at_ms bigint NOT NULL CHECK(expires_at_ms>issued_at_ms AND expires_at_ms::numeric-issued_at_ms<=120000),
 revoked boolean NOT NULL DEFAULT false
);
ALTER TABLE farm_v2_friend_candidate_journal_v1.capabilities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_friend_candidate_journal_v1.capabilities FROM PUBLIC;

CREATE FUNCTION farm_v2_friend_candidate_journal_v1.invoke_capability(
 opaque text,p_action text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $cap$
DECLARE actor_role pg_roles%ROWTYPE; v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE; ms bigint;
BEGIN
 IF farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() IS DISTINCT FROM true
 OR current_setting('transaction_isolation')<>'read committed'
 OR session_user=current_user OR session_user::text !~ '^farm_v2_qa_[a-z0-9_]{2,36}$'
 OR opaque IS NULL OR opaque !~ '^[A-Za-z0-9_-]{43}$'
 OR p_action IS NULL OR p_action NOT IN ('read','put','lock','check-lock','checkpoint','seal')
 OR (p_action IN ('read','lock','check-lock') AND p_payload IS NOT NULL)
 OR (p_action IN ('put','checkpoint','seal') AND (jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
     OR octet_length(p_payload::text)>98304))
 THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 SELECT * INTO actor_role FROM pg_roles WHERE rolname=session_user;
 IF NOT FOUND OR NOT actor_role.rolcanlogin OR actor_role.rolsuper OR actor_role.rolbypassrls
 OR actor_role.rolcreaterole OR actor_role.rolcreatedb OR actor_role.rolreplication
 OR pg_has_role(session_user,current_user,'MEMBER')
 OR pg_has_role(session_user,'pg_read_all_data','MEMBER')
 OR pg_has_role(session_user,'pg_write_all_data','MEMBER')
 OR pg_has_role(session_user,'pg_execute_server_program','MEMBER')
 THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
  WHERE c.digest=sha256(convert_to(opaque,'UTF8')) AND c.login_oid=actor_role.oid AND NOT c.revoked FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 r WHERE r.marker=v.marker AND r.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
 OR ms<v.issued_at_ms OR ms>=least(s.valid_until_ms,v.expires_at_ms)
 OR (p_action='put' AND (p_payload->>'actorId',p_payload->>'requestId',coalesce(p_payload->>'kind','BORROW'))
   IS DISTINCT FROM (v.actor::text,v.request_id::text,v.kind))
 THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 -- No marker, actor, kind, request, origin or deployment accepted from the app.
 RETURN farm_v2_friend_candidate_journal_v1.apply(p_action,v.marker,s.farm_deployment,s.core_deployment,
   s.farm_source,s.core_source,s.farm_host,s.core_host,v.actor,v.request_id,v.kind,p_payload);
END $cap$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.invoke_capability(text,text,jsonb) FROM PUBLIC;

COMMIT;
