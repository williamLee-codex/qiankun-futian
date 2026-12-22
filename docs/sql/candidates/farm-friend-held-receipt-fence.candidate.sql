-- Reviewed candidate only. Not registered as a production migration. No grants.
BEGIN;
DO $install$
BEGIN
  IF current_setting('farm_v2.friend_asset_fence_install',true) IS DISTINCT FROM 'reviewed-candidate'
    OR to_regclass('public.farm_v2_mutation') IS NULL
    OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
  THEN RAISE EXCEPTION 'FARM_FRIEND_ASSET_FENCE_REVIEW_REQUIRED'; END IF;
END $install$;

CREATE SCHEMA farm_v2_friend_batch_release;
REVOKE ALL ON SCHEMA farm_v2_friend_batch_release FROM PUBLIC;
CREATE TABLE farm_v2_friend_batch_release.activation (
  singleton boolean PRIMARY KEY CHECK (singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_friend_batch_release.activation(singleton) VALUES(true);
-- Owner-bound ingress only: this table is not an HTTP/RPC signature verifier.
CREATE TABLE farm_v2_friend_batch_release.verified_holds (
  actor uuid NOT NULL, target uuid NOT NULL CHECK(actor<>target), parent uuid NOT NULL,
  child_request text NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
  day_start bigint NOT NULL, operation uuid NOT NULL UNIQUE, target_operation uuid NOT NULL UNIQUE CHECK(operation<>target_operation),
  held_digest text NOT NULL CHECK(held_digest ~ '^[0-9a-f]{64}$'),
  verified_at_ms bigint NOT NULL, expires_at_ms bigint NOT NULL CHECK(expires_at_ms>verified_at_ms),
  PRIMARY KEY(actor,child_request),
  CHECK(child_request ~ ('^farm-'||lower(kind)||'-all:'||day_start::text||':[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
);
ALTER TABLE farm_v2_friend_batch_release.activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_friend_batch_release.verified_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_friend_batch_release FROM PUBLIC;
-- Trust the independently registered production signature verifier only.
-- The function makes the first exact hold immutable and grants nothing.
CREATE FUNCTION farm_v2_friend_batch_release.record_verified_hold(
  p_actor uuid,p_target uuid,p_parent uuid,p_child text,p_kind text,p_day bigint,
  p_left uuid,p_right uuid,p_digest text,p_verified bigint,p_expires bigint
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE n int; now_ms bigint:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed'
     OR p_verified IS NULL OR p_expires IS NULL OR p_verified>now_ms OR p_expires<=now_ms
     OR p_expires-p_verified>15000 OR p_day<>((now_ms+10800000)/86400000)*86400000-10800000
  THEN RETURN false; END IF;
  PERFORM 1 FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT count(*) INTO n FROM (
    SELECT id FROM public.farm_v2_authorization_attempt WHERE request_id=p_child AND action='FRIEND:'||p_kind
      AND state='OPEN' AND settled_at IS NULL AND core_settled_at IS NULL
      AND ((id=p_left AND user_id=p_actor::text) OR (id=p_right AND user_id=p_target::text))
    ORDER BY user_id FOR SHARE
  ) checked;
  IF n<>2 THEN RETURN false; END IF;
  INSERT INTO farm_v2_friend_batch_release.verified_holds VALUES(
    p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right,p_digest,p_verified,p_expires)
  ON CONFLICT (actor,child_request) DO NOTHING;
  RETURN EXISTS (SELECT FROM farm_v2_friend_batch_release.verified_holds h
    WHERE (h.actor,h.target,h.parent,h.child_request,h.kind,h.day_start,h.operation,h.target_operation,h.held_digest,h.expires_at_ms)=
      (p_actor,p_target,p_parent,p_child,p_kind,p_day,p_left,p_right,p_digest,p_expires));
END $body$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.record_verified_hold(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint,bigint) FROM PUBLIC;

CREATE FUNCTION farm_v2_friend_batch_release.assert_native_receipt() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  h farm_v2_friend_batch_release.verified_holds%ROWTYPE;
  p record;
  pairs integer:=0;
  ms bigint:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  current_day bigint:=((ms+10800000)/86400000)*86400000-10800000;
BEGIN
  -- Existing pending journals, old receipts and single-friend transactions keep their existing behavior.
  IF NEW.transaction_state IS DISTINCT FROM 'COMPLETED' OR
     (TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED') OR
     NEW.request_id !~ '^farm-(assist|borrow)-all:'
  THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation')<>'read committed'
  THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_RECEIPT_REFUSED'; END IF;
  PERFORM 1 FROM farm_v2_friend_batch_release.activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_RECEIPT_REFUSED'; END IF;
  SELECT * INTO h FROM farm_v2_friend_batch_release.verified_holds
   WHERE actor::text=NEW.user_id AND child_request=NEW.request_id FOR SHARE;
  IF NOT FOUND OR NEW.action IS DISTINCT FROM 'FRIEND:'||h.kind||':'||h.target::text||':AUTO'
      OR h.day_start<>current_day OR ms<h.verified_at_ms OR ms>=h.expires_at_ms
      OR jsonb_typeof(NEW.response) IS DISTINCT FROM 'object'
      OR NEW.response->'oneClick' IS DISTINCT FROM 'true'::jsonb
      OR jsonb_typeof(NEW.response->'successful') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(NEW.response->'landIds') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_RECEIPT_REFUSED'; END IF;
  FOR p IN SELECT id,user_id,state,settled_at,core_settled_at
   FROM public.farm_v2_authorization_attempt WHERE id IN(h.operation,h.target_operation)
   AND request_id=h.child_request AND action='FRIEND:'||h.kind ORDER BY user_id FOR SHARE
  LOOP
    IF p.user_id IS DISTINCT FROM (CASE WHEN p.id=h.operation THEN h.actor ELSE h.target END)::text
       OR p.core_settled_at IS NOT NULL
       OR NOT (p.state='OPEN' AND p.settled_at IS NULL OR p.state='SETTLED' AND p.settled_at IS NOT NULL AND
           EXISTS (SELECT FROM public.farm_v2_authorization_attempt a WHERE a.id=p.id
                   AND a.xmin::text=(pg_current_xact_id()::text::numeric%4294967296)::text))
    THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_RECEIPT_REFUSED'; END IF;
    pairs:=pairs+1;
  END LOOP;
  IF pairs<>2 THEN RAISE EXCEPTION 'FARM_FRIEND_RELEASE_RECEIPT_REFUSED'; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_batch_release.assert_native_receipt() FROM PUBLIC;
-- Native game assets and COMPLETED wallet receipt are written in one transaction
-- by the existing mutation; rejecting this deferred commit rolls both back.
CREATE CONSTRAINT TRIGGER farm_v2_friend_release_receipt_fence
AFTER INSERT OR UPDATE ON public.farm_v2_mutation DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION farm_v2_friend_batch_release.assert_native_receipt();
COMMIT;
