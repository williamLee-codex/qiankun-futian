-- Owner-side co-located native Core permit proof. Call inside the same transaction
-- as one canonical tap begin, after receipt replay, before any game write.
BEGIN;
CREATE FUNCTION farm_v2_terrace.lock_primary_core_paid_permit_v1(
 p_actor uuid,p_key text,p_operation uuid
) RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
DECLARE q bigint;
BEGIN
 IF p_actor IS NULL OR p_operation IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 THEN RAISE EXCEPTION 'TERRACE_CORE_PAID_PERMIT_UNVERIFIED'; END IF;
 -- Both durable rows bind the same Core-issued id and native caller's request.
 -- The existing Core END cannot revoke the permit concurrently with settlement.
 SELECT p.qualification INTO q
 FROM public.farm_v2_authorization_attempt a
 JOIN public.farm_v2_paid_operations p ON p.id=a.id
 WHERE a.id=p_operation AND a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/tap' AND a.state='OPEN'
 AND p.user_id=p_actor AND p.request_id=p_key AND p.action='POST:/farm/v2/terrace/grid/tap' AND p.state='OPEN'
 FOR SHARE OF a,p;
 IF NOT FOUND OR q IS NULL OR q NOT BETWEEN 0 AND 2147483647
 THEN RAISE EXCEPTION 'TERRACE_CORE_PAID_PERMIT_UNVERIFIED'; END IF;
 RETURN q;
END $proof$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_primary_core_paid_permit_v1(uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
