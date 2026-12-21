CREATE FUNCTION farm_v2_terrace_template_preview.keep_preview_fields_v1(source jsonb, allowed text[])
RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $safe$
 SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
 FROM jsonb_each(source) WHERE key=ANY(allowed)
 AND jsonb_typeof(value) IN ('string','number','boolean','null')
$safe$;
REVOKE ALL ON FUNCTION farm_v2_terrace_template_preview.keep_preview_fields_v1(jsonb,text[])
 FROM PUBLIC,anon,authenticated,farm_terrace_664_preview,farm_v2_runtime;
-- Stable owner-only Preview projection. No dashboard/role activation.
-- Requires existing trustworthy non-terrain state from read_grid_from_seat_at_v1;
-- missing snapshot, seats, complete HP, or exact sealed geometry is unavailable.
CREATE FUNCTION farm_v2_terrace_template_preview.read_direct_grid_v1(
 p_actor uuid,p_build text
) RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $proj$
DECLARE seal constant text:='7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a';
 atime timestamptz:=statement_timestamp(); snapshot jsonb; projected jsonb; selected record;
 match_count int; live_count int; live_layer int; summaries jsonb;
BEGIN
 IF current_database()<>'neondb' OR (SELECT count(*) FROM pg_catalog.pg_settings
  WHERE context='postmaster' AND source='configuration file' AND
   ((name='neon.project_id' AND setting='cool-heart-51218275') OR
    (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))<>2
 OR NOT EXISTS(SELECT FROM farm_v2_terrace_template_preview.manifest_approval WHERE manifest_sha256=seal
 AND build_sha=p_build AND published_at IS NOT NULL)
 THEN RETURN jsonb_build_object('status','preview_unavailable'); END IF;
 snapshot:=farm_v2_terrace.read_grid_from_seat_at_v1(p_actor,atime);
 IF snapshot->>'status' IS DISTINCT FROM 'ok' THEN
  RETURN jsonb_build_object('status',coalesce(snapshot->>'status','not_published')); END IF;
 SELECT * INTO STRICT selected FROM farm_v2_terrace.first_team_seat_v1(p_actor,atime);
 -- Verify every actual row, not only the visible layer. Also reject any
 -- ignored extra canonical tile so verified progress covers the entire 664.
 SELECT count(*) INTO live_count FROM farm_v2_terrace.live_tiles_v1
 WHERE week=selected.week AND team_id=selected.team_id;
 WITH exact AS (
  SELECT m.layer,l.barrier
  FROM farm_v2_terrace_template_preview.manifest_tile m
  JOIN farm_v2_terrace.live_tiles_v1 l ON (l.layer_no,l.slot,l.material)=(m.layer,m.slot,m.material)
  JOIN farm_v2_terrace.live_tile_geometry_v1 g ON (g.week,g.team_id,g.layer_no,g.slot)=(l.week,l.team_id,l.layer_no,l.slot)
  WHERE m.manifest_sha256=seal AND l.week=selected.week AND l.team_id=selected.team_id
  AND (g.grid_row,g.grid_col,g.has_water_edge)=(m.grid_row,m.grid_col,m.water_edge)
 ), counts AS (
  SELECT layer,count(*) AS total,sum(barrier) AS remaining FROM exact GROUP BY layer
 )
 SELECT coalesce(sum(total),0),coalesce(min(layer) FILTER(WHERE remaining>0),13),
  jsonb_agg(jsonb_build_object('layer',layer,'remaining',remaining,'cleared',remaining=0) ORDER BY layer)
 INTO match_count,live_layer,summaries FROM counts;
 IF match_count<>664 OR live_count<>664 OR snapshot->'layer' IS DISTINCT FROM to_jsonb(live_layer)
 THEN RETURN jsonb_build_object('status','layout_unavailable'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',t.slot,'row',g.grid_row,'col',g.grid_col,
  'material',t.material,'barrier',t.barrier,'cleared',t.barrier=0) ORDER BY t.slot),'[]'::jsonb)
 INTO projected FROM farm_v2_terrace.live_tiles_v1 t JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
 WHERE t.week=selected.week AND t.team_id=selected.team_id AND t.layer_no=live_layer;
 -- Preserve approved server-owned quota, scores, items and events. This
 -- adapter has neither defaults for them nor a switch for UI writes.
 RETURN jsonb_build_object(
  'status','ok','teamId',snapshot->'teamId','week',snapshot->'week','layer',snapshot->'layer',
  'cleared_layers',snapshot->'cleared_layers','buzhou_open',snapshot->'buzhou_open',
  'slots',projected,'layers',summaries,
  'quota',farm_v2_terrace_template_preview.keep_preview_fields_v1(snapshot->'quota',ARRAY['stamp_remaining','assist_remaining','remaining']),

  'gonggong',farm_v2_terrace_template_preview.keep_preview_fields_v1(snapshot->'gonggong',ARRAY['barrier','marks']),
  'effects',(SELECT coalesce(jsonb_agg(farm_v2_terrace_template_preview.keep_preview_fields_v1(e,ARRAY['id','name','remaining']) ORDER BY n),'[]') FROM jsonb_array_elements(snapshot->'effects') WITH ORDINALITY t(e,n)),
  'bag',farm_v2_terrace_template_preview.keep_preview_fields_v1(snapshot->'bag',ARRAY['T01','T02','T03','T04','T05','T06','T07','T08','T09','T10','T11','T12']),
  'seats',(SELECT coalesce(jsonb_agg(farm_v2_terrace_template_preview.keep_preview_fields_v1(e,ARRAY['seat','occupant','role','power','active']) ORDER BY n),'[]')
    FROM jsonb_array_elements(snapshot->'seats') WITH ORDINALITY t(e,n) WHERE e->>'occupant' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  'events',(SELECT coalesce(jsonb_agg(farm_v2_terrace_template_preview.keep_preview_fields_v1(e,ARRAY['at','tier','label','sprite_code','code','event_code','event_id']) ORDER BY n),'[]')
    FROM jsonb_array_elements(snapshot->'events') WITH ORDINALITY t(e,n))
 ) || farm_v2_terrace_template_preview.keep_preview_fields_v1(snapshot,ARRAY['marks','breaks','harmony']);
END $proj$;
REVOKE ALL ON FUNCTION farm_v2_terrace_template_preview.read_direct_grid_v1(uuid,text)
 FROM PUBLIC,anon,authenticated,farm_terrace_664_preview,farm_v2_runtime;
