import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const repo = new URL("../../", import.meta.url);
const src = new URL("artifacts/qiankun-farm/src/game/v2/terrace664/terrain-664-v1.json", repo);
const dest = new URL("lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql", repo);
const sha = "7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a";
const bytes = readFileSync(src);
if (createHash("sha256").update(bytes).digest("hex") !== sha) throw new Error("SEALED_TERRAIN_CHANGED");
const { layers } = JSON.parse(bytes);
const geometry = layers.map(l => l.tiles.map(t => 
  `(${l.layer},${t.slot},${t.row},${t.col},'${t.kind}',${t.waterEdge})`).join(",")).join(",\n");
const sql = `-- Generated from the sealed terrace-664-v1 manifest (no player data or writes).
-- Source SHA-256: ${sha}
BEGIN;
CREATE SCHEMA IF NOT EXISTS farm_v2_terrace;
CREATE TABLE farm_v2_terrace.sealed_terrain_v1 (
 layer smallint NOT NULL CHECK (layer BETWEEN 1 AND 12),
 slot smallint NOT NULL CHECK (slot>=0),
 grid_row smallint NOT NULL CHECK (grid_row>=0),
 grid_col smallint NOT NULL CHECK (grid_col>=0),
 kind text NOT NULL CHECK (kind IN ('soil','root','rock')),
 water_edge boolean NOT NULL CHECK (water_edge=(grid_row=0)),
 initial_barrier smallint GENERATED ALWAYS AS (CASE kind WHEN 'soil' THEN 120 WHEN 'root' THEN 250 ELSE 400 END) STORED,
 PRIMARY KEY(layer,slot),
 UNIQUE(layer,grid_row,grid_col)
);
ALTER TABLE farm_v2_terrace.sealed_terrain_v1 ENABLE ROW LEVEL SECURITY;
INSERT INTO farm_v2_terrace.sealed_terrain_v1(layer,slot,grid_row,grid_col,kind,water_edge) VALUES
${geometry};

DO $geometry$
DECLARE sizes constant int[]:=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120];
 barriers constant int[]:=ARRAY[2440,3080,3700,4320,6440,8480,10610,13040,16680,20040,23960,30070];
 columns_ constant int[]:=ARRAY[${layers.map(x=>x.columns).join(",")}];
BEGIN
 IF (SELECT count(*) FROM farm_v2_terrace.sealed_terrain_v1)<>664
 OR (SELECT sum(initial_barrier) FROM farm_v2_terrace.sealed_terrain_v1)<>142860
 OR EXISTS(SELECT FROM generate_series(1,12) l LEFT JOIN LATERAL
   (SELECT count(*) n,sum(initial_barrier) hp,min(slot) first,max(slot) last
    FROM farm_v2_terrace.sealed_terrain_v1 WHERE layer=l) s ON true
   WHERE s.n<>sizes[l] OR s.hp<>barriers[l] OR s.first<>0 OR s.last<>sizes[l]-1)
 OR EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 t
   WHERE t.grid_row<>t.slot/columns_[t.layer] OR t.grid_col<>t.slot%columns_[t.layer])
 OR (WITH RECURSIVE reached(layer,grid_row,grid_col) AS (
  SELECT layer,grid_row,grid_col FROM farm_v2_terrace.sealed_terrain_v1 WHERE water_edge
  UNION
  SELECT t.layer,t.grid_row,t.grid_col FROM reached r
  JOIN farm_v2_terrace.sealed_terrain_v1 t ON t.layer=r.layer
   AND abs(t.grid_row-r.grid_row)+abs(t.grid_col-r.grid_col)=1
  ) SELECT count(*) FROM reached)<>664
 THEN RAISE EXCEPTION 'FARM_TERRACE_SEALED_GEOMETRY_MISMATCH'; END IF;
END $geometry$;

-- Only native authority may pass its own committed array of water slots.
-- This helper does not approve a player, team, quota, or transaction.
CREATE FUNCTION farm_v2_terrace.sealed_neighbors_allow_v1(
 p_layer integer,p_slot integer,p_cleared smallint[]
) RETURNS boolean LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $terrain$
 SELECT coalesce((SELECT NOT target.slot=ANY(p_cleared)
  AND NOT EXISTS(SELECT FROM unnest(p_cleared) AS u(slot)
   WHERE u.slot IS NULL OR NOT EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 s
    WHERE s.layer=p_layer AND s.slot=u.slot))
  AND (target.water_edge OR EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 wet
   WHERE wet.layer=target.layer AND wet.slot=ANY(p_cleared)
    AND abs(wet.grid_row-target.grid_row)+abs(wet.grid_col-target.grid_col)=1))
 FROM farm_v2_terrace.sealed_terrain_v1 target WHERE target.layer=p_layer AND target.slot=p_slot),false);
$terrain$;

REVOKE ALL ON farm_v2_terrace.sealed_terrain_v1 FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_terrace.sealed_neighbors_allow_v1(integer,integer,smallint[]) FROM PUBLIC;
DO $acl$
DECLARE name_ text;
BEGIN
 FOREACH name_ IN ARRAY ARRAY['anon','authenticated','service_role','farm_v2_runtime'] LOOP
  IF EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=name_) THEN
   EXECUTE format('REVOKE ALL ON farm_v2_terrace.sealed_terrain_v1 FROM %I',name_);
   EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_terrace.sealed_neighbors_allow_v1(integer,integer,smallint[]) FROM %I',name_);
  END IF;
 END LOOP;
END $acl$;
COMMIT;
`;
if (process.argv.includes("--write")) writeFileSync(dest, sql);
else if (readFileSync(dest, "utf8").replace(/\r\n/g,"\n") !== sql) throw new Error("NATIVE_GEOMETRY_SOURCE_DRIFT");
console.log("GRID_664_MANIFEST_SQL_MATCH", sha);
