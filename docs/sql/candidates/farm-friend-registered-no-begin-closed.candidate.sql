-- Closed candidate only, no runtime grants. An independently attested operator
-- fences the precise registered pair BEFORE Core attempts existing tombstones.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.friend_no_begin_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_v2_friend_batch_release.pairs') IS NULL
 OR to_regclass('farm_v2_friend_batch_release.verified_holds') IS NULL
 OR to_regclass('farm_v2_friend_batch_release.begin_recovery') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_NO_BEGIN_REVIEW_REQUIRED'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_friend_batch_release.fence_registered_no_begin(
 p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,p_left uuid,p_right uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE a record;n int:=0; ended int:=0;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR p_left IS NULL OR p_right IS NULL OR p_left=p_right THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_friend_batch_release.pairs p WHERE
 (p.actor,p.target,p.parent,p.child_request,p.kind,p.day_start,p.operation,p.target_operation)=
 (p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right)) THEN RETURN NULL; END IF;
 -- Identical row-lock ordering to existing native receipt and exact End.
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt WHERE id IN(p_left,p_right) ORDER BY user_id FOR UPDATE LOOP
  IF a.user_id IS DISTINCT FROM (CASE WHEN a.id=p_left THEN p_actor ELSE p_target END)::text
   OR a.request_id IS DISTINCT FROM p_child OR a.action IS DISTINCT FROM 'FRIEND:'||p_kind
   OR a.state NOT IN('OPEN','FENCED') OR (a.state='OPEN' AND (a.settled_at IS NOT NULL OR a.core_settled_at IS NOT NULL))
   OR (a.state='FENCED' AND a.settled_at IS NULL) THEN RETURN NULL; END IF;
  n:=n+1; IF a.core_settled_at IS NOT NULL THEN ended:=ended+1; END IF;
 END LOOP;
 IF n<>2 OR ended NOT IN(0,2)
 OR EXISTS(SELECT FROM farm_v2_friend_batch_release.verified_holds h WHERE h.operation IN(p_left,p_right) OR h.target_operation IN(p_left,p_right))
 OR EXISTS(SELECT FROM farm_v2_friend_batch_release.begin_recovery WHERE operation IN(p_left,p_right))
 OR EXISTS(SELECT FROM public.farm_v2_mutation WHERE user_id=p_actor::text AND request_id=p_child)
 THEN RETURN NULL; END IF;
 UPDATE public.farm_v2_authorization_attempt SET state='FENCED',settled_at=coalesce(settled_at,clock_timestamp())
 WHERE id IN(p_left,p_right) AND state='OPEN';
 RETURN jsonb_build_object('actorId',p_actor,'targetId',p_target,'parentId',p_parent,'requestId',p_child,
 'kind',p_kind,'dayStart',p_day,'operationId',p_left,'targetOperationId',p_right,'outcome','FENCED_NO_WRITE_NO_HOLD');
END $fn$;
-- Called only by the independent operator after its separately attested Core
-- EXECUTE-only connection returns the authentic immutable eight-field ACK.
-- This parameter is not a signature or browser-provided receipt.
CREATE FUNCTION farm_v2_friend_batch_release.record_registered_no_begin(
 p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,p_left uuid,p_right uuid,p_core_ack jsonb
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE n int; binding jsonb;
BEGIN
 binding:=jsonb_build_object('actorId',p_actor,'targetId',p_target,'parentId',p_parent,'requestId',p_child,
 'kind',p_kind,'dayStart',p_day,'operationId',p_left,'targetOperationId',p_right);
 IF p_core_ack IS DISTINCT FROM binding||jsonb_build_object('outcome','NO_BEGIN_TOMBSTONED','settled',true)
 THEN RETURN false; END IF;
 IF (SELECT count(*) FROM public.farm_v2_authorization_attempt WHERE id IN(p_left,p_right) AND state='FENCED' AND settled_at IS NOT NULL)<>2
 OR farm_v2_friend_batch_release.fence_registered_no_begin(p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right)
 IS DISTINCT FROM binding||jsonb_build_object('outcome','FENCED_NO_WRITE_NO_HOLD') THEN RETURN false; END IF;
 UPDATE public.farm_v2_authorization_attempt SET core_settled_at=coalesce(core_settled_at,clock_timestamp())
 WHERE id IN(p_left,p_right) AND state='FENCED' AND request_id=p_child AND action='FRIEND:'||p_kind
 AND ((id=p_left AND user_id=p_actor::text) OR (id=p_right AND user_id=p_target::text));
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=2;
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.fence_registered_no_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid),
 farm_v2_friend_batch_release.record_registered_no_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
