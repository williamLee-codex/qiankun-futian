-- Reviewed operator candidate only; separate instalment with no role grant.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.friend_batch_end_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_core_friend_fence_release.claims') IS NULL
 OR to_regclass('public.farm_v2_paid_operations') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_END_REVIEW_REQUIRED'; END IF;
END $guard$;
-- Called exclusively by the operator bridge AFTER it has verified a signed,
-- durable Farm disposition. No player or service-role access is granted.
CREATE FUNCTION public.farm_v2_end_friend_batch_release_child(
 p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,
 p_left uuid,p_right uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE f public.farm_v2_friend_operations%ROWTYPE; c farm_core_friend_fence_release.claims%ROWTYPE;
BEGIN
 SELECT * INTO f FROM public.farm_v2_friend_operations WHERE id=p_left;
 IF NOT FOUND OR (f.actor_id,f.target_id,f.id,f.target_operation_id,f.request_id,f.kind)
    IS DISTINCT FROM (p_actor,p_target,p_left,p_right,p_child,p_kind)
 THEN RETURN NULL; END IF;
 SELECT * INTO c FROM farm_core_friend_fence_release.claims WHERE operation_id=p_left;
 IF NOT FOUND OR (c.parent_id,c.day_start,c.member_threshold) IS DISTINCT FROM
   (p_parent,p_day,CASE WHEN p_kind='ASSIST' THEN 30 WHEN p_kind='BORROW' THEN 50 END)
 THEN RETURN NULL; END IF;
 -- The existing two-party End takes the exact paid locks in participant order.
 PERFORM public.farm_v2_end_friend_operation(p_actor,p_target,p_left,p_right);
 IF (SELECT count(*) FROM public.farm_v2_paid_operations
      WHERE id IN(p_left,p_right) AND state='SETTLED')<>2
 OR NOT EXISTS(SELECT FROM public.farm_v2_friend_operations WHERE id=p_left AND state='SETTLED')
 THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_END_UNCONFIRMED'; END IF;
 RETURN jsonb_build_object('actorId',p_actor,'targetId',p_target,'parentId',p_parent,
  'requestId',p_child,'kind',p_kind,'dayStart',p_day,'operationId',p_left,
  'targetOperationId',p_right,'settled',true);
END $fn$;
REVOKE ALL ON FUNCTION public.farm_v2_end_friend_batch_release_child(uuid,uuid,uuid,text,text,bigint,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.farm_v2_read_exact_friend_batch_begin_recovery(p_left uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('actorId',f.actor_id,'targetId',f.target_id,'parentId',c.parent_id,
   'requestId',f.request_id,'kind',f.kind,'dayStart',c.day_start,'operationId',f.id,
   'targetOperationId',f.target_operation_id,'payload',c.recovery_payload,
   'signature',c.recovery_signature,'expiresAt',c.recovery_expires)
 FROM farm_core_friend_fence_release.claims c JOIN public.farm_v2_friend_operations f ON f.id=c.operation_id
 WHERE c.operation_id=p_left AND c.recovery_payload IS NOT NULL AND c.recovery_signature IS NOT NULL
 AND c.recovery_expires IS NOT NULL
 AND EXISTS(SELECT FROM public.farm_v2_paid_operations x WHERE x.id=f.id AND x.user_id=f.actor_id)
 AND EXISTS(SELECT FROM public.farm_v2_paid_operations x WHERE x.id=f.target_operation_id AND x.user_id=f.target_id)
$fn$;
REVOKE ALL ON FUNCTION public.farm_v2_read_exact_friend_batch_begin_recovery(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
