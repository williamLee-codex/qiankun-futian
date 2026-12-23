-- Closed candidate only. This is an independently attested operator ABI,
-- not a player RPC. No grants or activation. The operator must already have
-- verified the exact durable Farm no-write/no-hold fence before calling it.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.friend_no_begin_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_core_friend_fence_release.claims') IS NULL
 OR to_regprocedure('public.farm_v2_end_friend_operation(uuid,uuid,uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_NO_BEGIN_REVIEW_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_core_friend_fence_release.no_begin_dispositions(
 actor uuid NOT NULL,target uuid NOT NULL,parent uuid NOT NULL,child_request text NOT NULL,
 kind text NOT NULL CHECK(kind IN('ASSIST','BORROW')),day_start bigint NOT NULL,
 operation uuid PRIMARY KEY REFERENCES public.farm_v2_paid_operations(id),
 target_operation uuid UNIQUE NOT NULL REFERENCES public.farm_v2_paid_operations(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(actor<>target),CHECK(operation<>target_operation)
);
ALTER TABLE farm_core_friend_fence_release.no_begin_dispositions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_core_friend_fence_release.no_begin_dispositions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION farm_core_friend_fence_release.no_begin_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $immutable$ BEGIN
 RAISE EXCEPTION 'FARM_FRIEND_NO_BEGIN_IMMUTABLE';
END $immutable$;
CREATE TRIGGER no_begin_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON farm_core_friend_fence_release.no_begin_dispositions FOR EACH STATEMENT EXECUTE FUNCTION farm_core_friend_fence_release.no_begin_immutable();
REVOKE ALL ON FUNCTION farm_core_friend_fence_release.no_begin_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION farm_core_friend_fence_release.tombstone_registered_no_begin(
 p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,p_left uuid,p_right uuid,p_farm_fenced jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE x uuid; n int; binding jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed'
 OR p_actor IS NULL OR p_target IS NULL OR p_actor=p_target OR p_parent IS NULL OR p_left IS NULL OR p_right IS NULL OR p_left=p_right
 OR p_kind IS NULL OR p_kind NOT IN('ASSIST','BORROW') OR p_day IS NULL OR p_day<0 OR p_child IS NULL
 OR p_child !~ ('^farm-'||lower(p_kind)||'-all:'||p_day::text||':[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
 THEN RETURN NULL; END IF;
 binding:=jsonb_build_object('actorId',p_actor,'targetId',p_target,'parentId',p_parent,'requestId',p_child,
  'kind',p_kind,'dayStart',p_day,'operationId',p_left,'targetOperationId',p_right);
 IF p_farm_fenced IS DISTINCT FROM binding||jsonb_build_object('outcome','FENCED_NO_WRITE_NO_HOLD') THEN RETURN NULL;END IF;
 -- Serialize against the real release Begin first, then the existing paid
 -- locks in the same sorted order. No eligibility or finance rule is bypassed.
 PERFORM farm_core_friend_fence_release.lock_if_free('farm-v2-batch-actor:'||p_actor::text);
 FOR x IN SELECT u FROM unnest(ARRAY[p_actor,p_target]) u ORDER BY u LOOP
  PERFORM farm_core_friend_fence_release.lock_if_free('farm-v2-paid:'||x::text);
 END LOOP;
 -- Native Begin and signed escrow must not exist for either original permit.
 IF EXISTS(SELECT FROM public.farm_v2_friend_operations f WHERE f.id IN(p_left,p_right) OR f.target_operation_id IN(p_left,p_right))
 OR EXISTS(SELECT FROM farm_core_friend_fence_release.claims c WHERE c.operation_id IN(p_left,p_right))
 THEN RETURN NULL; END IF;
 -- Refuse overlapping reused operation IDs regardless of actor or field.
 IF EXISTS(SELECT FROM farm_core_friend_fence_release.no_begin_dispositions d
    WHERE (d.operation IN(p_left,p_right) OR d.target_operation IN(p_left,p_right))
    AND (d.actor,d.target,d.parent,d.child_request,d.kind,d.day_start,d.operation,d.target_operation)
       IS DISTINCT FROM (p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right))
 THEN RETURN NULL; END IF;
 SELECT count(*) INTO n FROM public.farm_v2_paid_operations WHERE id IN(p_left,p_right);
 IF n=0 THEN
   PERFORM public.farm_v2_end_friend_operation(p_actor,p_target,p_left,p_right);
 ELSIF n<>2 THEN RETURN NULL; END IF;
 -- Only absent permits newly tombstoned by existing End, or both exact
 -- already-canceled tombstones; never settle an actual or partially existing Begin.
 IF (SELECT count(*) FROM public.farm_v2_paid_operations a WHERE
   ((a.id=p_left AND a.user_id=p_actor) OR (a.id=p_right AND a.user_id=p_target))
   AND a.request_id='canceled' AND a.action='canceled' AND a.qualification=0 AND a.state='SETTLED' AND a.settled_at IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'FARM_FRIEND_NO_BEGIN_TOMBSTONE_UNCONFIRMED'; END IF;
 INSERT INTO farm_core_friend_fence_release.no_begin_dispositions(actor,target,parent,child_request,kind,day_start,operation,target_operation)
 VALUES(p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right) ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT FROM farm_core_friend_fence_release.no_begin_dispositions d WHERE
 (d.actor,d.target,d.parent,d.child_request,d.kind,d.day_start,d.operation,d.target_operation)=
 (p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right))
 THEN RAISE EXCEPTION 'FARM_FRIEND_NO_BEGIN_BINDING_UNCONFIRMED'; END IF;
 RETURN binding||jsonb_build_object('outcome','NO_BEGIN_TOMBSTONED','settled',true);
END $fn$;
REVOKE ALL ON FUNCTION farm_core_friend_fence_release.tombstone_registered_no_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
