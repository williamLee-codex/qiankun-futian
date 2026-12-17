-- Optional separately reviewed Preview-only role gateway. No production route
-- or privilege; after setup owner must publish exact Vercel audience/build,
-- then the verified Preview transport (never browser) supplies them.
BEGIN;
DO $roles$
BEGIN
 IF current_database()<>'neondb' OR (SELECT count(*) FROM pg_catalog.pg_settings
  WHERE context='postmaster' AND source='configuration file' AND
   ((name='neon.project_id' AND setting='cool-heart-51218275') OR
    (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))<>2
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='farm_terrace_664_preview' AND rolcanlogin
  AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
 OR pg_has_role('farm_terrace_664_preview',current_user,'MEMBER')
 OR pg_has_role('farm_terrace_664_preview','farm_v2_runtime','MEMBER')
 OR pg_has_role('farm_v2_runtime','farm_terrace_664_preview','MEMBER')
 THEN RAISE EXCEPTION 'TERRACE_PREVIEW_GATEWAY_UNVERIFIED'; END IF;
END $roles$;
CREATE TABLE farm_v2_terrace_template_preview.gateway_binding_v1(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 audience text NOT NULL CHECK(length(audience) BETWEEN 1 AND 180),
 build_sha text NOT NULL CHECK(build_sha ~ '^[0-9a-f]{40}$'),
 actor_id uuid NOT NULL CHECK(actor_id='27c600af-0d47-402f-bcb8-ad34679a2acc')
);
ALTER TABLE farm_v2_terrace_template_preview.gateway_binding_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_template_preview.gateway_binding_v1
 FROM PUBLIC,anon,authenticated,farm_v2_runtime,farm_terrace_664_preview;
CREATE FUNCTION farm_v2_terrace_template_preview.read_bound_direct_grid_v1(p_actor uuid,p_audience text,p_build text)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $gw$
BEGIN
 IF session_user<>'farm_terrace_664_preview' OR p_actor<>'27c600af-0d47-402f-bcb8-ad34679a2acc'::uuid
 OR NOT EXISTS(SELECT FROM farm_v2_terrace_template_preview.gateway_binding_v1
 WHERE singleton AND enabled AND actor_id=p_actor AND audience=p_audience AND build_sha=p_build)
 THEN RETURN jsonb_build_object('status','preview_unavailable'); END IF;
 RETURN farm_v2_terrace_template_preview.read_direct_grid_v1(p_actor,p_build);
END $gw$;
REVOKE ALL ON FUNCTION farm_v2_terrace_template_preview.read_bound_direct_grid_v1(uuid,text,text)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime,farm_terrace_664_preview;
GRANT USAGE ON SCHEMA farm_v2_terrace_template_preview TO farm_terrace_664_preview;
GRANT EXECUTE ON FUNCTION farm_v2_terrace_template_preview.read_bound_direct_grid_v1(uuid,text,text)
 TO farm_terrace_664_preview;
COMMIT;
