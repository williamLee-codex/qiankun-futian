-- Reviewed candidate. No grants, no automatic running migration.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.friend_batch_runtime_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_v2_friend_batch_release.verified_holds') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_RUNTIME_REVIEW_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_friend_batch_release.plans (
 actor uuid NOT NULL,parent uuid NOT NULL,kind text NOT NULL CHECK (kind IN('ASSIST','BORROW')),
 plan jsonb NOT NULL,progress jsonb,receipt jsonb, PRIMARY KEY(actor,parent)
);
CREATE TABLE farm_v2_friend_batch_release.pairs (
 actor uuid NOT NULL,parent uuid NOT NULL,target uuid NOT NULL,day_start bigint NOT NULL,
 child_request text NOT NULL,kind text NOT NULL CHECK (kind IN('ASSIST','BORROW')),
 operation uuid UNIQUE NOT NULL,target_operation uuid UNIQUE NOT NULL,PRIMARY KEY(actor,child_request),
 FOREIGN KEY(actor,parent) REFERENCES farm_v2_friend_batch_release.plans(actor,parent)
);
ALTER TABLE farm_v2_friend_batch_release.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_friend_batch_release.pairs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_friend_batch_release.plans,farm_v2_friend_batch_release.pairs FROM PUBLIC;

CREATE FUNCTION farm_v2_friend_batch_release.native_hold(
 p_left uuid,p_right uuid,p_actor uuid,p_target uuid,p_child text,p_kind text,p_day bigint,p_digest text
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t bigint:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
BEGIN
 PERFORM 1 FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM farm_v2_friend_batch_release.verified_holds h
 WHERE (h.operation,h.target_operation,h.actor,h.target,h.child_request,h.kind,h.day_start,h.held_digest)=
       (p_left,p_right,p_actor,p_target,p_child,p_kind,p_day,p_digest)
 AND t>=h.verified_at_ms AND t<h.expires_at_ms AND h.day_start=((t+10800000)/86400000)*86400000-10800000
 FOR SHARE;
 RETURN FOUND;
END $fn$;

CREATE FUNCTION farm_v2_friend_batch_release.journal(
 p_actor uuid,p_parent uuid,p_kind text,p_verb text,p_value jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v farm_v2_friend_batch_release.plans%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_parent IS NULL OR p_kind NOT IN('ASSIST','BORROW') OR p_verb NOT IN('read','open','checkpoint','seal')
 THEN RETURN NULL; END IF;
 PERFORM 1 FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_DISABLED'; END IF;
 IF p_verb='open' THEN
   IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR p_value->>'actorId' IS DISTINCT FROM p_actor::text
    OR p_value->>'requestId' IS DISTINCT FROM p_parent::text OR coalesce(p_value->>'kind','BORROW') IS DISTINCT FROM p_kind
    OR jsonb_typeof(p_value->'targets') IS DISTINCT FROM 'array' OR jsonb_array_length(p_value->'targets')>512
   THEN RETURN NULL; END IF;
   INSERT INTO farm_v2_friend_batch_release.plans VALUES(p_actor,p_parent,p_kind,p_value,NULL,NULL)
    ON CONFLICT DO NOTHING;
 ELSIF p_verb='checkpoint' THEN
   IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
   UPDATE farm_v2_friend_batch_release.plans SET progress=p_value
    WHERE actor=p_actor AND parent=p_parent AND kind=p_kind AND receipt IS NULL;
 ELSIF p_verb='seal' THEN
   IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR p_value->>'status' IS DISTINCT FROM 'complete'
    OR p_value->'pending' IS DISTINCT FROM '0'::jsonb THEN RETURN NULL; END IF;
   UPDATE farm_v2_friend_batch_release.plans SET receipt=p_value
    WHERE actor=p_actor AND parent=p_parent AND kind=p_kind AND receipt IS NULL;
 END IF;
 SELECT * INTO v FROM farm_v2_friend_batch_release.plans WHERE actor=p_actor AND parent=p_parent;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF v.kind<>p_kind THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_PLAN_KIND_MISMATCH'; END IF;
 RETURN jsonb_build_object('plan',v.plan,'receipt',v.receipt,'progress',v.progress);
END $fn$;

CREATE FUNCTION farm_v2_friend_batch_release.pair(
 p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,
 p_create boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE q farm_v2_friend_batch_release.pairs%ROWTYPE; m public.farm_v2_mutation%ROWTYPE;
        t int; created boolean:=false; settled boolean;
BEGIN
 PERFORM 1 FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_DISABLED'; END IF;
 IF p_create THEN
   PERFORM 1 FROM farm_v2_friend_batch_release.plans x WHERE x.actor=p_actor AND x.parent=p_parent AND x.kind=p_kind
   AND x.receipt IS NULL AND x.plan->>'dayStart'=p_day::text
   AND EXISTS(SELECT FROM jsonb_array_elements(x.plan->'targets') item
      WHERE item->>'targetId'=p_target::text AND p_child='farm-'||lower(p_kind)||'-all:'||p_day::text||':'||(item->>'requestId'))
   FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_INVALID_CHILD'; END IF;
   INSERT INTO farm_v2_friend_batch_release.pairs VALUES(
      p_actor,p_parent,p_target,p_day,p_child,p_kind,gen_random_uuid(),gen_random_uuid()) ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS t=ROW_COUNT;
   created:=t=1;
 END IF;
 SELECT * INTO q FROM farm_v2_friend_batch_release.pairs WHERE actor=p_actor AND child_request=p_child;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF (q.actor,q.target,q.parent,q.child_request,q.kind,q.day_start) IS DISTINCT FROM(p_actor,p_target,p_parent,p_child,p_kind,p_day)
 THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_INVALID_CHILD'; END IF;
 IF created THEN
  INSERT INTO public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) VALUES
    (q.operation,p_actor::text,p_child,'FRIEND:'||p_kind,'OPEN'),
    (q.target_operation,p_target::text,p_child,'FRIEND:'||p_kind,'OPEN');
 END IF;
 SELECT * INTO m FROM public.farm_v2_mutation WHERE user_id=p_actor::text AND request_id=p_child;
 settled := (SELECT count(*)=2 FROM public.farm_v2_authorization_attempt WHERE id IN(q.operation,q.target_operation)
   AND request_id=q.child_request AND action='FRIEND:'||q.kind AND state IN('FENCED','SETTLED') AND core_settled_at IS NOT NULL);
 RETURN jsonb_build_object('actorId',q.actor,'targetId',q.target,'parentId',q.parent,'requestId',q.child_request,
  'kind',q.kind,'dayStart',q.day_start,'operationId',q.operation,'targetOperationId',q.target_operation,'created',created,
  'state',CASE WHEN m.transaction_state='COMPLETED' AND m.action='FRIEND:'||q.kind||':'||q.target::text||':AUTO'
     THEN 'COMMITTED' ELSE 'OPEN' END,
  'coreSettled',settled,'durableFinalized',settled,'receipt',m.response);
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.native_hold(uuid,uuid,uuid,uuid,text,text,bigint,text),
 farm_v2_friend_batch_release.journal(uuid,uuid,text,text,jsonb),
 farm_v2_friend_batch_release.pair(uuid,uuid,uuid,text,text,bigint,boolean) FROM PUBLIC;
-- Separate operator-only path: the signed Core escrow is never a mutation hold.
CREATE TABLE farm_v2_friend_batch_release.begin_recovery (
 operation uuid PRIMARY KEY REFERENCES farm_v2_friend_batch_release.pairs(operation),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),expires bigint NOT NULL
);
ALTER TABLE farm_v2_friend_batch_release.begin_recovery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_friend_batch_release.begin_recovery FROM PUBLIC;
CREATE FUNCTION farm_v2_friend_batch_release.fence_lost_begin(
 p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,
 p_left uuid,p_right uuid,p_digest text,p_expires bigint
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE a record; n int:=0;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR p_digest IS NULL
  OR p_digest !~ '^[0-9a-f]{64}$' OR p_expires IS NULL OR p_expires<=p_day OR p_expires>p_day+86400000
 THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT FROM farm_v2_friend_batch_release.pairs p WHERE
    (p.actor,p.target,p.parent,p.child_request,p.kind,p.day_start,p.operation,p.target_operation)
     =(p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right))
 THEN RETURN false; END IF;
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt WHERE id IN(p_left,p_right) ORDER BY user_id FOR UPDATE
 LOOP
  IF a.user_id IS DISTINCT FROM (CASE WHEN a.id=p_left THEN p_actor ELSE p_target END)::text
    OR a.request_id IS DISTINCT FROM p_child OR a.action IS DISTINCT FROM 'FRIEND:'||p_kind OR a.state NOT IN('OPEN','FENCED')
    OR (a.state='OPEN' AND a.core_settled_at IS NOT NULL)
  THEN RETURN false; END IF;
  n:=n+1;
 END LOOP;
 IF n<>2 OR EXISTS(SELECT FROM farm_v2_friend_batch_release.verified_holds WHERE operation=p_left)
   OR EXISTS(SELECT FROM public.farm_v2_mutation WHERE user_id=p_actor::text AND request_id=p_child)
 THEN RETURN false; END IF;
 INSERT INTO farm_v2_friend_batch_release.begin_recovery VALUES(p_left,p_digest,p_expires) ON CONFLICT DO NOTHING;
 IF NOT EXISTS (SELECT FROM farm_v2_friend_batch_release.begin_recovery WHERE
    (operation,digest,expires)=(p_left,p_digest,p_expires)) THEN RETURN false; END IF;
 UPDATE public.farm_v2_authorization_attempt SET state='FENCED',settled_at=coalesce(settled_at,clock_timestamp())
 WHERE id IN(p_left,p_right) AND state='OPEN';
 RETURN true;
END $fn$;
CREATE FUNCTION farm_v2_friend_batch_release.record_lost_begin_end(p_left uuid,p_right uuid,p_digest text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE p farm_v2_friend_batch_release.pairs%ROWTYPE; n int;
BEGIN
 SELECT * INTO p FROM farm_v2_friend_batch_release.pairs WHERE operation=p_left AND target_operation=p_right;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM farm_v2_friend_batch_release.begin_recovery WHERE operation=p_left AND digest=p_digest)
 THEN RETURN false; END IF;
 WITH halves AS MATERIALIZED (
  SELECT id FROM public.farm_v2_authorization_attempt WHERE id IN(p_left,p_right)
   AND state='FENCED' AND settled_at IS NOT NULL AND request_id=p.child_request AND action='FRIEND:'||p.kind
   AND ((id=p_left AND user_id=p.actor::text) OR (id=p_right AND user_id=p.target::text))
  ORDER BY user_id FOR UPDATE
 )
 UPDATE public.farm_v2_authorization_attempt SET core_settled_at=coalesce(core_settled_at,clock_timestamp())
 WHERE id IN (SELECT id FROM halves) AND (SELECT count(*) FROM halves)=2;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=2;
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.fence_lost_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint),
 farm_v2_friend_batch_release.record_lost_begin_end(uuid,uuid,text) FROM PUBLIC;
COMMIT;
