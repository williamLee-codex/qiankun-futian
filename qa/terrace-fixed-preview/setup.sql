-- Preview-only owner bootstrap. Never place in formal migration chain.
DO $guard$ BEGIN
 IF current_database()<>'neondb' OR (SELECT count(*) FROM pg_catalog.pg_settings
  WHERE context='postmaster' AND source='configuration file' AND
   ((name='neon.project_id' AND setting='cool-heart-51218275') OR
    (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))<>2
 OR current_user IN ('anon','authenticated','farm_terrace_664_preview','farm_v2_runtime')
 THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_TARGET_UNVERIFIED'; END IF;
END $guard$;
CREATE SCHEMA farm_v2_terrace_template_preview;
REVOKE ALL ON SCHEMA farm_v2_terrace_template_preview FROM PUBLIC,anon,authenticated,farm_terrace_664_preview,farm_v2_runtime;
-- Independent owner approval; this setup deliberately leaves it empty.
CREATE TABLE farm_v2_terrace_template_preview.manifest_approval (
 manifest_sha256 text PRIMARY KEY CHECK(manifest_sha256 ~ '^[0-9a-f]{64}$'),
 build_sha text NOT NULL CHECK(build_sha ~ '^[0-9a-f]{40}$' AND build_sha<>'37973daf6ea43e505b72725ee5b2613dad0ce805'),
 published_at timestamptz
);
CREATE TABLE farm_v2_terrace_template_preview.manifest_tile (
 manifest_sha256 text REFERENCES farm_v2_terrace_template_preview.manifest_approval,
 layer smallint NOT NULL, slot smallint NOT NULL, material text NOT NULL CHECK(material IN ('soil','root','rock')),
 grid_row smallint NOT NULL, grid_col smallint NOT NULL, water_edge boolean NOT NULL,
 PRIMARY KEY(manifest_sha256,layer,slot),
 UNIQUE(manifest_sha256,layer,grid_row,grid_col)
);
ALTER TABLE farm_v2_terrace_template_preview.manifest_approval ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_template_preview.manifest_tile ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_terrace_template_preview FROM PUBLIC,anon,authenticated,farm_terrace_664_preview,farm_v2_runtime;
