-- Owner explicit transaction only. Payload is the exact approved UTF-8 file
-- text (including final LF); fetch from reviewed commit, never browser input.
-- No actor, team, reward, seat, HP, release-gate, or runtime permission writes.
DO $import$
DECLARE raw_manifest text:=current_setting('farm_v2.preview_terrain_manifest',true);
 build text:=current_setting('farm_v2.preview_terrain_build_sha',true);
 seal text; payload jsonb; l jsonb; t jsonb; layer_no int:=0; tile_no int;
 cols int; rows int; row_no int; col_no int; kind text; has_water boolean;
 counts constant int[]:=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120];
 sum_hp int:=0;
BEGIN
 IF current_database()<>'neondb' OR (SELECT count(*) FROM pg_catalog.pg_settings
  WHERE context='postmaster' AND source='configuration file' AND
   ((name='neon.project_id' AND setting='cool-heart-51218275') OR
    (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))<>2
 OR current_user IN ('anon','authenticated','farm_terrace_664_preview','farm_v2_runtime')
 OR current_setting('farm_v2.preview_terrain_console',true) IS DISTINCT FROM 'cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb'
 THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_TARGET_UNVERIFIED'; END IF;
 IF raw_manifest IS NULL OR octet_length(raw_manifest)>262144 OR build IS NULL OR build !~ '^[0-9a-f]{40}$'
 THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_MANIFEST_INPUT'; END IF;
 seal:=encode(sha256(convert_to(raw_manifest,'UTF8')),'hex');
 IF seal <> '7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a' THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_MANIFEST_NOT_APPROVED'; END IF;
 PERFORM FROM farm_v2_terrace_template_preview.manifest_approval WHERE manifest_sha256=seal AND build_sha=build AND published_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_MANIFEST_NOT_APPROVED'; END IF;
 payload:=raw_manifest::jsonb;
 IF payload->>'version' IS DISTINCT FROM 'terrace-664-v1' OR jsonb_typeof(payload->'layers') IS DISTINCT FROM 'array'
 OR jsonb_array_length(payload->'layers')<>12 THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_LAYER_SET_INVALID'; END IF;
 FOR l IN SELECT jsonb_array_elements(payload->'layers') LOOP
  layer_no:=layer_no+1;
  IF l->'layer' IS DISTINCT FROM to_jsonb(layer_no) OR jsonb_typeof(l->'tiles') IS DISTINCT FROM 'array'
  OR jsonb_array_length(l->'tiles')<>counts[layer_no] THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_LAYER_INVALID'; END IF;
  IF coalesce(l->>'columns','') !~ '^[0-9]{1,2}$' OR coalesce(l->>'rows','') !~ '^[0-9]{1,2}$'
  THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_GEOMETRY_INVALID'; END IF;
  cols:=(l->>'columns')::int; rows:=(l->>'rows')::int; tile_no:=0; has_water:=false;
  FOR t IN SELECT jsonb_array_elements(l->'tiles') LOOP
   IF t->'slot' IS DISTINCT FROM to_jsonb(tile_no)
   OR coalesce(t->>'row','') !~ '^[0-9]{1,2}$' OR coalesce(t->>'col','') !~ '^[0-9]{1,2}$'
   OR jsonb_typeof(t->'waterEdge') IS DISTINCT FROM 'boolean'
   OR coalesce(t->>'kind','') NOT IN ('soil','root','rock')
   THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_TILE_INVALID'; END IF;
   row_no:=(t->>'row')::int; col_no:=(t->>'col')::int; kind:=t->>'kind';
   IF row_no>=rows OR col_no>=cols THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_GEOMETRY_INVALID'; END IF;
   has_water:=has_water OR (t->>'waterEdge')::boolean;
   sum_hp:=sum_hp+CASE kind WHEN 'soil' THEN 120 WHEN 'root' THEN 250 ELSE 400 END;
   INSERT INTO farm_v2_terrace_template_preview.manifest_tile VALUES
    (seal,layer_no,tile_no,kind,row_no,col_no,(t->>'waterEdge')::boolean);
   tile_no:=tile_no+1;
  END LOOP;
  IF NOT has_water THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_WATER_EDGE_MISSING'; END IF;
 END LOOP;
 IF sum_hp<>142860 THEN RAISE EXCEPTION 'TERRAIN_PREVIEW_TOTAL_HP_MISMATCH'; END IF;
 UPDATE farm_v2_terrace_template_preview.manifest_approval SET published_at=clock_timestamp() WHERE manifest_sha256=seal;
 RAISE NOTICE 'TERRAIN_PREVIEW_TEMPLATE_IMPORTED digest=% tiles=664',seal;
END $import$;
