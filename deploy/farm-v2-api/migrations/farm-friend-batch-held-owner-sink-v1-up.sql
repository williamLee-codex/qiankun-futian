-- Candidate-only exact verified transcript sink. Apply only after the
-- multi-target private lock migration. No hosted keys, rows, roles or grants.
BEGIN;
LOCK TABLE public.farm_v2_friend_batch_candidate_hold_v1 IN ACCESS EXCLUSIVE MODE;
DO $upgrade$ BEGIN
 IF EXISTS(SELECT 1 FROM public.farm_v2_friend_batch_candidate_hold_v1)
 THEN RAISE EXCEPTION 'CANDIDATE_PRE_SINK_HOLDS_REQUIRE_REVIEW'; END IF;
END $upgrade$;
CREATE TABLE public.farm_v2_friend_batch_candidate_verifier_v1 (
 marker uuid PRIMARY KEY REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 key_id text NOT NULL CHECK(key_id ~ '^[a-f0-9]{64}$'),
 UNIQUE(marker,key_id)
);
ALTER TABLE public.farm_v2_friend_batch_candidate_verifier_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_friend_batch_candidate_verifier_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
ALTER TABLE public.farm_v2_friend_batch_candidate_hold_v1
 ADD COLUMN signing_key_id text NOT NULL,
 ADD COLUMN signed_issued_at_ms bigint NOT NULL CHECK(signed_issued_at_ms>=0),
 ADD CONSTRAINT candidate_hold_verifier_fk FOREIGN KEY(marker,signing_key_id)
 REFERENCES public.farm_v2_friend_batch_candidate_verifier_v1(marker,key_id);

-- Privileged ingress from the dedicated owner verifier, AFTER signature
-- verification. The SQL does not accept a claim to have verified a signature
-- from an untrusted role and never receives the compact grant or private key.
CREATE FUNCTION public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(
 p_binding jsonb,p_digest text,p_farm_source text,p_core_source text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $bind$
<<hold_binding>>
DECLARE
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
 old public.farm_v2_friend_batch_candidate_hold_v1%ROWTYPE;
 a public.farm_v2_authorization_attempt%ROWTYPE;
 m uuid; actor uuid; peer uuid; parent uuid; first_op uuid; second_op uuid;
 child text; kind text; key_id text; required int; day_start bigint; issued bigint; until_ms bigint;
 h text; child_expected text; sampled timestamptz;
BEGIN
 IF NOT public.farm_v2_friend_batch_candidate_native_target_v1() OR current_user<>session_user
 OR current_user::regrole::oid<>(SELECT relowner FROM pg_class WHERE oid='public.farm_v2_friend_batch_candidate_hold_v1'::regclass)
 OR current_setting('transaction_isolation')<>'read committed'
 OR coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' OR coalesce(p_farm_source,'') !~ '^[a-f0-9]{40}$'
 OR coalesce(p_core_source,'') !~ '^[a-f0-9]{40}$' OR jsonb_typeof(p_binding) IS DISTINCT FROM 'object'
 OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_binding) k) IS DISTINCT FROM
 ARRAY['actorId','audience','coreDeployment','dayStart','farmDeployment','issuedAtMs','issuerOrigin','keyId','kind','marker',
 'operationId','parentId','requestId','required','targetId','targetOperationId','validUntilMs']
 THEN RETURN NULL; END IF;
 BEGIN
  m:=(p_binding->>'marker')::uuid; actor:=(p_binding->>'actorId')::uuid; peer:=(p_binding->>'targetId')::uuid;
  parent:=(p_binding->>'parentId')::uuid; first_op:=(p_binding->>'operationId')::uuid;
  second_op:=(p_binding->>'targetOperationId')::uuid; child:=p_binding->>'requestId';
  kind:=p_binding->>'kind'; key_id:=p_binding->>'keyId'; required:=(p_binding->>'required')::int;
  day_start:=(p_binding->>'dayStart')::bigint; issued:=(p_binding->>'issuedAtMs')::bigint;
  until_ms:=(p_binding->>'validUntilMs')::bigint;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
 END;
 IF m IS NULL OR actor IS NULL OR peer IS NULL OR parent IS NULL OR first_op IS NULL OR second_op IS NULL
 OR actor=peer OR first_op=second_op OR child IS NULL OR kind IS NULL OR kind NOT IN ('ASSIST','BORROW')
 OR key_id IS NULL OR key_id !~ '^[a-f0-9]{64}$'
 OR required IS DISTINCT FROM (CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END)
 OR day_start IS NULL OR day_start<0 OR issued IS NULL OR until_ms IS NULL
 OR issued<day_start OR until_ms<=issued OR until_ms::numeric-issued>60000
 OR until_ms::numeric-day_start>86400000 THEN RETURN NULL; END IF;
 h:=encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',lower(kind),actor,parent,peer),'UTF8')),'hex');
 child_expected:=format('farm-%s-all:%s:%s-%s-4%s-8%s-%s',lower(kind),day_start,substr(h,1,8),substr(h,9,4),
 substr(h,14,3),substr(h,18,3),substr(h,21,12));
 IF child<>child_expected THEN RETURN NULL; END IF;

 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=m FOR SHARE;
 IF NOT FOUND OR NOT s.enabled OR p_binding->>'issuerOrigin' IS DISTINCT FROM 'https://'||s.core_host
 OR p_binding->>'farmDeployment' IS DISTINCT FROM s.farm_deployment OR p_binding->>'audience' IS DISTINCT FROM s.farm_deployment
 OR p_binding->>'coreDeployment' IS DISTINCT FROM s.core_deployment
 OR (s.farm_source,s.core_source) IS DISTINCT FROM (p_farm_source,p_core_source)
 THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.farm_v2_friend_batch_candidate_verifier_v1 v WHERE v.marker=m AND v.key_id=hold_binding.key_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.farm_v2_friend_batch_candidate_member_v1
 WHERE (marker,actor_id,target_id)=(m,actor,peer) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Serialize signed grants for a child, never another target and never
 -- either of the original cross-service session authorization locks.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-friend-candidate-hold-v1:'||actor::text||':'||child,0));
 PERFORM 1 FROM public.farm_v2_friend_batch_pair_v1
 WHERE (operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,public.farm_v2_friend_batch_pair_v1.kind,public.farm_v2_friend_batch_pair_v1.day_start)=
 (first_op,second_op,actor,peer,parent,child,hold_binding.kind,
  hold_binding.day_start) FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt WHERE id IN(first_op,second_op) ORDER BY user_id,id FOR SHARE LOOP
  IF a.state<>'OPEN' OR a.settled_at IS NOT NULL OR a.core_settled_at IS NOT NULL OR a.request_id<>child
  OR a.action<>'FRIEND:'||kind OR a.user_id<>(CASE WHEN a.id=first_op THEN actor::text ELSE peer::text END)
  THEN RETURN NULL; END IF;
 END LOOP;
 sampled:=clock_timestamp();
 IF (extract(epoch FROM sampled)*1000)<issued OR (extract(epoch FROM sampled)*1000)>=least(until_ms,s.valid_until_ms)
 OR public.farm_v2_friend_batch_candidate_day_v1(sampled)<>day_start THEN RETURN NULL; END IF;
 SELECT * INTO old FROM public.farm_v2_friend_batch_candidate_hold_v1 WHERE operation_id=first_op FOR UPDATE;
 IF FOUND THEN
  IF NOT old.held OR (old.signed_grant_digest,old.target_operation_id,old.marker,old.actor_id,old.target_id,
   old.parent_id,old.child_key,old.kind,old.day_start,old.farm_deployment,old.core_deployment,old.farm_source,old.core_source,
   old.required_members,old.valid_until_ms,old.signing_key_id,old.signed_issued_at_ms) IS DISTINCT FROM
   (p_digest,second_op,m,actor,peer,parent,child,kind,day_start,s.farm_deployment,s.core_deployment,p_farm_source,p_core_source,
   required,until_ms,key_id,issued) THEN RETURN NULL; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM public.farm_v2_friend_batch_candidate_hold_v1 x
    JOIN public.farm_v2_authorization_attempt aa ON aa.id=x.operation_id
    JOIN public.farm_v2_authorization_attempt bb ON bb.id=x.target_operation_id
    WHERE x.actor_id=actor AND x.child_key=child
    AND (aa.core_settled_at IS NULL OR bb.core_settled_at IS NULL))
  OR EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=actor::text AND request_id=child
            AND transaction_state='COMPLETED') THEN RETURN NULL; END IF;
  INSERT INTO public.farm_v2_friend_batch_candidate_hold_v1(operation_id,target_operation_id,marker,actor_id,
   target_id,parent_id,child_key,kind,day_start,farm_deployment,core_deployment,farm_source,core_source,required_members,
   signed_grant_digest,valid_until_ms,held,signing_key_id,signed_issued_at_ms)
  VALUES(first_op,second_op,m,actor,peer,parent,child,kind,day_start,s.farm_deployment,s.core_deployment,
   p_farm_source,p_core_source,required,p_digest,until_ms,true,key_id,issued) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 -- This return is provisional until the dedicated connection acknowledges
 -- COMMIT. Only then may the adapter expose a committed receipt internally.
 RETURN jsonb_build_object('digest',p_digest,'operationId',first_op,'validUntilMs',until_ms);
END $bind$;
REVOKE ALL ON FUNCTION public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
