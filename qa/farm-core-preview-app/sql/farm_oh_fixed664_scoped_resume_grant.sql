
CREATE SCHEMA IF NOT EXISTS farm_oh_fixed664_private;
REVOKE ALL ON SCHEMA farm_oh_fixed664_private FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS farm_oh_fixed664_private.resume_grant (
  audience text NOT NULL CHECK (audience='oh-fixed664-acceptance-20261217'),
  scope_hash text NOT NULL CHECK (scope_hash ~ '^[a-f0-9]{64}$'),
  actor uuid NOT NULL CHECK (actor='27c600af-0d47-402f-bcb8-ad34679a2acc'::uuid),
  expires_at timestamptz NOT NULL, last_used_at timestamptz, revoked_at timestamptz,
  PRIMARY KEY (audience,scope_hash)
);
ALTER TABLE farm_oh_fixed664_private.resume_grant ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_oh_fixed664_private.resume_grant FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.farm_oh_fixed664_resume_grant(p_action text,p_audience text,p_digest text,p_actor uuid,p_expires timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=pg_catalog.clock_timestamp(); k integer;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role'
 OR p_audience IS DISTINCT FROM 'oh-fixed664-acceptance-20261217'
 OR p_actor IS DISTINCT FROM '27c600af-0d47-402f-bcb8-ad34679a2acc'::uuid
 OR p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$' OR p_expires IS NULL
 OR p_expires<=n OR p_expires>n+interval '110 minutes'
 THEN RETURN false; END IF;
 IF p_action='issue' THEN
   INSERT INTO farm_oh_fixed664_private.resume_grant(audience,scope_hash,actor,expires_at)
   VALUES(p_audience,p_digest,p_actor,p_expires) ON CONFLICT DO NOTHING;
 ELSIF p_action='renew' THEN
   UPDATE farm_oh_fixed664_private.resume_grant SET last_used_at=n
   WHERE audience=p_audience AND scope_hash=p_digest AND actor=p_actor
     AND expires_at=p_expires AND revoked_at IS NULL AND expires_at>n
     AND (last_used_at IS NULL OR last_used_at<n-interval '15 seconds');
 ELSIF p_action='revoke' THEN
   UPDATE farm_oh_fixed664_private.resume_grant SET revoked_at=n
   WHERE audience=p_audience AND scope_hash=p_digest AND actor=p_actor
     AND expires_at=p_expires AND revoked_at IS NULL AND expires_at>n;
 ELSE RETURN false; END IF;
 GET DIAGNOSTICS k=ROW_COUNT; RETURN k=1;
END; $$;
REVOKE ALL ON FUNCTION public.farm_oh_fixed664_resume_grant(text,text,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_oh_fixed664_resume_grant(text,text,text,uuid,timestamptz) TO service_role;