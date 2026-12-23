-- Isolated QA only. Closed operator read candidate: no role/table grants and
-- no player token, capability digest or signed envelope is returned.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.friend_operator_read_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR public.farm_v2_friend_batch_candidate_native_target_v1() IS DISTINCT FROM true
 OR to_regclass('farm_v2_friend_candidate_journal_v1.batches') IS NULL
 OR to_regclass('farm_v2_friend_batch_release.pairs') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles r WHERE rolname='farm_v2_friend_release_farm_operator'
   AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid))
 THEN RAISE EXCEPTION 'FARM_FRIEND_OPERATOR_READ_REVIEW_REQUIRED'; END IF;
END $guard$;
-- Owner explicitly pins ONE already persisted parent for one approval window.
-- No implicit access to other active QA parents or other actors on the marker.
CREATE TABLE farm_v2_friend_candidate_journal_v1.operator_read_pin_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),marker uuid NOT NULL,actor uuid NOT NULL,parent uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('ASSIST','BORROW')),scope_digest bytea NOT NULL CHECK(octet_length(scope_digest)=32),
 expires_at_ms bigint NOT NULL CHECK(expires_at_ms>0),
 FOREIGN KEY(marker,actor,parent) REFERENCES farm_v2_friend_candidate_journal_v1.batches(marker,actor,request_id)
);
ALTER TABLE farm_v2_friend_candidate_journal_v1.operator_read_pin_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_friend_candidate_journal_v1.operator_read_pin_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.read_operator_parent_child_v1(
 p_marker uuid,p_actor uuid,p_parent uuid,p_kind text,p_index integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
DECLARE r pg_roles%ROWTYPE;s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
 b farm_v2_friend_candidate_journal_v1.batches%ROWTYPE; pin farm_v2_friend_candidate_journal_v1.operator_read_pin_v1%ROWTYPE;
 p farm_v2_friend_batch_release.pairs%ROWTYPE; native public.farm_v2_friend_batch_pair_v1%ROWTYPE;
 a record; h farm_v2_friend_batch_release.verified_holds%ROWTYPE; m public.farm_v2_mutation%ROWTYPE;
 item jsonb; projected jsonb:='[]'::jsonb; target uuid; previous uuid; day bigint; child text; hsh text;
 ms bigint;n int:=0;ended int:=0;finalized int:=0;held boolean:=false;payload jsonb:=NULL;st text;
BEGIN
 IF session_user<>'farm_v2_friend_release_farm_operator' OR session_user=current_user
 OR farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() IS DISTINCT FROM true
 OR current_setting('transaction_isolation')<>'read committed' OR p_kind IS NULL OR p_kind NOT IN('ASSIST','BORROW')
 THEN RETURN NULL; END IF;
 SELECT * INTO r FROM pg_roles WHERE rolname=session_user;
 IF NOT FOUND OR NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
 OR EXISTS(SELECT FROM pg_auth_members x WHERE x.member=r.oid) THEN RETURN NULL; END IF;
 SELECT * INTO pin FROM farm_v2_friend_candidate_journal_v1.operator_read_pin_v1 q
 WHERE singleton AND (q.marker,q.actor,q.parent,q.kind)=(p_marker,p_actor,p_parent,p_kind);
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 q WHERE q.marker=p_marker AND q.enabled;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF NOT FOUND OR ms>=least(pin.expires_at_ms,s.valid_until_ms) OR pin.expires_at_ms>s.valid_until_ms
 OR s.valid_until_ms-ms>1800000 OR pin.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
 OR NOT EXISTS(SELECT FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled)
 THEN RETURN NULL; END IF;
 SELECT * INTO b FROM farm_v2_friend_candidate_journal_v1.batches q WHERE
 (q.marker,q.actor,q.request_id,q.kind)=(p_marker,p_actor,p_parent,p_kind);
 IF NOT FOUND OR b.plan->>'actorId' IS DISTINCT FROM p_actor::text OR b.plan->>'requestId' IS DISTINCT FROM p_parent::text
 OR coalesce(b.plan->>'kind','BORROW') IS DISTINCT FROM p_kind OR jsonb_typeof(b.plan->'targets') IS DISTINCT FROM 'array'
 OR coalesce(b.plan->>'dayStart','') !~ '^[0-9]{1,15}$' THEN RETURN NULL; END IF;
 day:=(b.plan->>'dayStart')::bigint;
 IF day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp()) THEN RETURN NULL;END IF;
 IF jsonb_array_length(b.plan->'targets') NOT BETWEEN (CASE WHEN p_kind='ASSIST' THEN 30 ELSE 50 END) AND 512 THEN RETURN NULL;END IF;
 -- The immutable/journal plan and current enabled marker membership authorize
 -- each exact child; never return an arbitrary player-selected target.
 FOR item IN SELECT value FROM jsonb_array_elements(b.plan->'targets') LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR coalesce(item->>'targetId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   OR coalesce(item->>'requestId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
   target:=(item->>'targetId')::uuid;
   IF target=p_actor OR (previous IS NOT NULL AND target<=previous)
   OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 q
     WHERE(q.marker,q.actor_id,q.target_id)=(p_marker,p_actor,target) AND q.enabled) THEN RETURN NULL; END IF;
   hsh:=encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',lower(p_kind),p_actor,p_parent,target),'UTF8')),'hex');
   child:=format('%s-%s-4%s-8%s-%s',substr(hsh,1,8),substr(hsh,9,4),substr(hsh,14,3),substr(hsh,18,3),substr(hsh,21,12));
   IF item->>'requestId' IS DISTINCT FROM child THEN RETURN NULL; END IF;
   projected:=projected||jsonb_build_array(jsonb_build_object('targetId',target,'requestId',child));previous:=target;
 END LOOP;
 IF p_index IS NULL THEN
   RETURN jsonb_build_object('plan',jsonb_build_object('actorId',p_actor,'requestId',p_parent,'kind',p_kind,'dayStart',day,'targets',projected),
    'progress',b.progress,'receipt',b.receipt);
 END IF;
 IF p_index<0 OR p_index>=jsonb_array_length(projected) THEN RETURN NULL; END IF;
 item:=projected->p_index;target:=(item->>'targetId')::uuid;child:='farm-'||lower(p_kind)||'-all:'||day::text||':'||(item->>'requestId');
 SELECT * INTO p FROM farm_v2_friend_batch_release.pairs q WHERE (q.actor,q.child_request)=(p_actor,child);
 IF (SELECT count(*) FROM public.farm_v2_friend_batch_pair_v1 q WHERE(q.actor_id,q.request_id)=(p_actor,child))>1 THEN RETURN NULL; END IF;
 SELECT * INTO native FROM public.farm_v2_friend_batch_pair_v1 q WHERE(q.actor_id,q.request_id)=(p_actor,child);
 IF p.operation IS NULL AND native.operation_id IS NULL THEN RETURN jsonb_build_object('status','NOT_REGISTERED','index',p_index);END IF;
 IF p.operation IS NULL OR native.operation_id IS NULL OR
 (p.actor,p.target,p.parent,p.child_request,p.kind,p.day_start,p.operation,p.target_operation)
 IS DISTINCT FROM (p_actor,target,p_parent,child,p_kind,day,native.operation_id,native.target_operation_id)
 OR (native.actor_id,native.target_id,native.parent_id,native.request_id,native.kind,native.day_start)
 IS DISTINCT FROM (p_actor,target,p_parent,child,p_kind,day) THEN RETURN NULL; END IF;
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt WHERE id IN(p.operation,p.target_operation) LOOP
   IF a.user_id IS DISTINCT FROM (CASE WHEN a.id=p.operation THEN p_actor ELSE target END)::text
   OR a.request_id IS DISTINCT FROM child OR a.action IS DISTINCT FROM 'FRIEND:'||p_kind
   OR a.state NOT IN('OPEN','FENCED','SETTLED') OR (a.state='OPEN' AND (a.settled_at IS NOT NULL OR a.core_settled_at IS NOT NULL))
   THEN RETURN NULL; END IF;
   n:=n+1;IF a.state IN('SETTLED','FENCED') THEN finalized:=finalized+1;END IF;IF a.core_settled_at IS NOT NULL THEN ended:=ended+1;END IF;
 END LOOP;
 IF n<>2 OR ended NOT IN(0,2) THEN RETURN NULL; END IF;
 SELECT * INTO h FROM farm_v2_friend_batch_release.verified_holds q WHERE q.operation=p.operation;
 IF FOUND THEN
   IF (h.actor,h.target,h.parent,h.child_request,h.kind,h.day_start,h.operation,h.target_operation)
      IS DISTINCT FROM (p_actor,target,p_parent,child,p_kind,day,p.operation,p.target_operation) THEN RETURN NULL; END IF;
   held:=true;
 END IF;
 SELECT * INTO m FROM public.farm_v2_mutation q WHERE q.user_id=p_actor::text AND q.request_id=child;
 IF FOUND THEN
   IF NOT held OR finalized<>2 OR m.action IS DISTINCT FROM 'FRIEND:'||p_kind||':'||target::text||':AUTO' OR m.transaction_state IS DISTINCT FROM 'COMPLETED'
   OR jsonb_typeof(m.response) IS DISTINCT FROM 'object' OR m.response->'oneClick' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_typeof(m.response->'successful') IS DISTINCT FROM 'boolean' OR jsonb_typeof(m.response->'landIds') IS DISTINCT FROM 'array'
   THEN RETURN NULL; END IF;
   IF jsonb_array_length(m.response->'landIds')>(CASE WHEN p_kind='ASSIST' THEN 5 ELSE 2 END)
   OR m.response->'successful' IS DISTINCT FROM to_jsonb(jsonb_array_length(m.response->'landIds')>0)
   OR EXISTS(SELECT FROM jsonb_array_elements(m.response->'landIds') e(v) WHERE jsonb_typeof(e.v)<>'number'
       OR e.v::text !~ (CASE WHEN p_kind='ASSIST' THEN '^[1-5]$' ELSE '^[2-5]$' END))
   OR (SELECT count(DISTINCT e.v) FROM jsonb_array_elements(m.response->'landIds') e(v))<>jsonb_array_length(m.response->'landIds')
   THEN RETURN NULL; END IF;
   payload:=jsonb_build_object('oneClick',true,'successful',m.response->'successful','landIds',m.response->'landIds');
 END IF;
 st:=CASE WHEN payload IS NOT NULL THEN 'COMMITTED' WHEN ended=2 THEN 'FENCED_NO_WRITE' ELSE 'REGISTERED' END;
 RETURN jsonb_build_object('status',st,'index',p_index,'actorId',p_actor,'targetId',target,'parentId',p_parent,
 'requestId',child,'kind',p_kind,'dayStart',day,'operationId',p.operation,'targetOperationId',p.target_operation,
 'held',held,'coreSettled',ended=2,'receipt',payload);
END $read$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.read_operator_parent_child_v1(uuid,uuid,uuid,text,integer)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_friend_release_farm_operator;
COMMIT;
