-- Production-shaped candidate, only the attested operator may eventually call it.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.friend_batch_end_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_v2_friend_batch_release.verified_holds') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_END_REVIEW_REQUIRED'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_friend_batch_release.fence_for_exact_end(p_left uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE h farm_v2_friend_batch_release.verified_holds%ROWTYPE; a record; m public.farm_v2_mutation%ROWTYPE;
        count_halves int:=0; outcome text; receipt jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
 SELECT * INTO h FROM farm_v2_friend_batch_release.verified_holds WHERE operation=p_left;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Serialize against native transaction changes using both original permit rows.
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt
   WHERE id IN (h.operation,h.target_operation) ORDER BY user_id FOR UPDATE
 LOOP
   IF a.user_id IS DISTINCT FROM (CASE WHEN a.id=h.operation THEN h.actor ELSE h.target END)::text
   OR a.request_id IS DISTINCT FROM h.child_request OR a.action IS DISTINCT FROM 'FRIEND:'||h.kind
   OR a.state NOT IN ('OPEN','SETTLED','FENCED') OR (a.state='OPEN' AND a.core_settled_at IS NOT NULL)
   THEN RETURN NULL; END IF;
   count_halves:=count_halves+1;
 END LOOP;
 IF count_halves<>2 THEN RETURN NULL; END IF;
 SELECT * INTO m FROM public.farm_v2_mutation
    WHERE user_id=h.actor::text AND request_id=h.child_request;
 IF NOT FOUND THEN outcome:='NO_WRITE'; receipt:=NULL;
 ELSIF m.action='FRIEND:'||h.kind||':'||h.target::text||':AUTO'
   AND m.transaction_state='COMPLETED' AND m.response->'oneClick'='true'::jsonb
   AND jsonb_typeof(m.response->'successful')='boolean' AND jsonb_typeof(m.response->'landIds')='array'
 THEN outcome:='COMMITTED'; receipt:=m.response;
 ELSE RETURN NULL;
 END IF;
 UPDATE public.farm_v2_authorization_attempt SET state='FENCED', settled_at=coalesce(settled_at,clock_timestamp())
 WHERE id IN (h.operation,h.target_operation) AND state='OPEN';
 RETURN jsonb_build_object('actorId',h.actor,'targetId',h.target,'parentId',h.parent,
  'requestId',h.child_request,'kind',h.kind,'dayStart',h.day_start,'operationId',h.operation,
  'targetOperationId',h.target_operation,'heldDigest',h.held_digest,'outcome',outcome,'receipt',receipt);
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.fence_for_exact_end(uuid) FROM PUBLIC;
CREATE FUNCTION farm_v2_friend_batch_release.record_exact_end(
 p_left uuid,p_right uuid,p_held_digest text
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE h farm_v2_friend_batch_release.verified_holds%ROWTYPE; n integer;
BEGIN
 SELECT * INTO h FROM farm_v2_friend_batch_release.verified_holds
  WHERE operation=p_left AND target_operation=p_right AND held_digest=p_held_digest;
 IF NOT FOUND THEN RETURN false; END IF;
 WITH halves AS MATERIALIZED (
  SELECT id FROM public.farm_v2_authorization_attempt
   WHERE request_id=h.child_request AND action='FRIEND:'||h.kind AND state IN('FENCED','SETTLED')
     AND settled_at IS NOT NULL AND ((id=p_left AND user_id=h.actor::text) OR (id=p_right AND user_id=h.target::text))
   ORDER BY user_id FOR UPDATE
 )
 UPDATE public.farm_v2_authorization_attempt SET core_settled_at=coalesce(core_settled_at,clock_timestamp())
 WHERE id IN (SELECT id FROM halves) AND (SELECT count(*) FROM halves)=2;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=2;
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.record_exact_end(uuid,uuid,text) FROM PUBLIC;
COMMIT;
