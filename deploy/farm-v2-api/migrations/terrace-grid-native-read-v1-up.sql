-- Read-only candidate projection. No fixture response, mutation, or grant.
BEGIN;
CREATE FUNCTION farm_v2_terrace.read_native_grid_at_v1(p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $snapshot$
DECLARE c record; s farm_v2_terrace.team_seats_v1%ROWTYPE; phase smallint; tiles jsonb; progress jsonb;
 panel_bag jsonb; effects jsonb; events jsonb; mark_state jsonb; marks_ bigint; breaks_ bigint; harmony_ bigint;
 stone_marks bigint; stamps integer; assists integer;
BEGIN
 IF NOT isfinite(p_at) THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.weekly_closed THEN RETURN '{"status":"weekly_closed"}'::jsonb; END IF;
 SELECT * INTO s FROM farm_v2_terrace.first_team_seat_v1(p_actor,p_at);
 IF NOT FOUND THEN
  RETURN jsonb_build_object('status',CASE WHEN EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
    WHERE (week,occupant_id)=(c.week,p_actor) AND seated_at<=p_at)
    THEN 'team_selection_required' ELSE 'not_member' END);
 END IF;
 -- Compatibility only before any native state is seeded. A partial or
 -- inconsistent native grid must not silently return old progress.
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(s.week,s.team_id))
 THEN RETURN farm_v2_terrace.read_grid_from_seat_at_v1(p_actor,p_at); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 t
     JOIN farm_v2_terrace.sealed_terrain_v1 g ON (g.layer,g.slot,g.kind)=(t.layer_no,t.slot,t.material)
     JOIN farm_v2_terrace.live_tile_geometry_v1 l ON (l.week,l.team_id,l.layer_no,l.slot)=(t.week,t.team_id,t.layer_no,t.slot)
     WHERE (t.week,t.team_id)=(s.week,s.team_id) AND (l.grid_row,l.grid_col,l.has_water_edge)=(g.grid_row,g.grid_col,g.water_edge)
   )<>664 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 SELECT coalesce(min(layer_no) FILTER(WHERE remaining>0),13),jsonb_agg(jsonb_build_object(
   'layer',layer_no,'cleared',remaining=0,'remaining',remaining) ORDER BY layer_no)
 INTO phase,progress FROM (
  SELECT layer_no,sum(barrier) AS remaining FROM farm_v2_terrace.live_tiles_v1
  WHERE (week,team_id)=(s.week,s.team_id) GROUP BY layer_no
 ) p;
 -- Require each already-cleared layer's real settlement; a manual zero
 -- can neither publish inventory nor open the stone on its own.
 IF (SELECT count(*) FROM farm_v2_terrace.native_layer_clear_v1 WHERE (week,team_id)=(s.week,s.team_id) AND layer_no<phase)<>phase-1
 OR EXISTS(SELECT FROM farm_v2_terrace.live_tiles_v1
  WHERE (week,team_id)=(s.week,s.team_id) AND layer_no>phase GROUP BY layer_no HAVING sum(barrier)=0)
 OR ((phase=13) IS DISTINCT FROM EXISTS(SELECT FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(s.week,s.team_id) AND is_open))
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',t.slot,'row',g.grid_row,'col',g.grid_col,'material',t.material,
  'barrier',t.barrier,'cleared',t.barrier=0) ORDER BY t.slot),'[]')
 INTO tiles FROM farm_v2_terrace.live_tiles_v1 t JOIN farm_v2_terrace.sealed_terrain_v1 g ON (g.layer,g.slot)=(t.layer_no,t.slot)
 WHERE (t.week,t.team_id,t.layer_no)=(s.week,s.team_id,phase);
 SELECT 3-coalesce((SELECT mark_taps FROM farm_v2_terrace.live_seat_day_v1
   WHERE (week,team_id,seat_no,day)=(s.week,s.team_id,s.seat_no,c.day)),0),
  CASE WHEN phase=13 THEN 0 ELSE greatest(0,
   (CASE s.role WHEN 'captain' THEN 3 WHEN 'vice_captain' THEN 2 WHEN 'supervisor' THEN 1 ELSE 0 END)-
   coalesce((SELECT assist_taps FROM farm_v2_terrace.live_seat_day_v1
    WHERE (week,team_id,seat_no,day)=(s.week,s.team_id,s.seat_no,c.day)),0)) END
 INTO stamps,assists;
 SELECT coalesce(jsonb_object_agg(upper(right(item_id,3)),quantity),'{}') INTO panel_bag
 FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text AND item_id~'^farm_tian_gong_t(0[1-9]|1[0-2])$' AND quantity>0;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'name',label.name,'remaining',sp.remaining) ORDER BY sp.id),'[]')
 INTO effects FROM (
   SELECT talisman AS id,remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE (actor_id,week,team_id,joined_at)=(p_actor,s.week,s.team_id,s.seated_at)
    AND remaining>0 AND activated_at<=p_at AND NOT (phase=13 AND talisman='T05')
   UNION ALL
   SELECT spell,1 FROM farm_v2_terrace.native_fruit_talisman_v1 WHERE
    (actor_id,week,team_id,joined_at,layer_no)=(p_actor,s.week,s.team_id,s.seated_at,phase) AND activated_at<=p_at
 ) sp JOIN (VALUES('T01','天工保底符'),('T02','天工增擊符'),('T03','天工滿印符'),('T05','天工裂地符'),
   ('T07','天工豐收符'),('T08','朱果賜福符'),('T09','菩提賜福符'),('T10','造化賜福符'),
   ('T11','天工感應符'),('T12','天工問道符')) label(id,name) ON label.id=sp.id;
 SELECT marks,effective_base_breaks INTO marks_,breaks_ FROM farm_v2_terrace.live_actor_team_scores_v1
 WHERE (week,team_id,actor_id)=(s.week,s.team_id,p_actor);
 IF to_regprocedure('farm_v2_terrace.read_native_seat_marks_at_v1(uuid,date,uuid,timestamp with time zone)') IS NOT NULL THEN
  SELECT farm_v2_terrace.read_native_seat_marks_at_v1(p_actor,s.week,s.team_id,p_at) INTO mark_state;
  IF mark_state->>'status' IS DISTINCT FROM 'ok' THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
  marks_:=(mark_state->>'total')::bigint;
 END IF;
 SELECT harmony INTO harmony_ FROM farm_v2_terrace.live_team_scores_v1 WHERE (week,team_id)=(s.week,s.team_id);
 SELECT coalesce(sum((receipt->>'marks')::int),0) INTO stone_marks FROM farm_v2_terrace.mutation_receipts_v1
  WHERE (week,team_id,actor_id)=(s.week,s.team_id,p_actor) AND operation='gonggong' AND receipt->>'status'='ok';
 SELECT coalesce(jsonb_agg(event ORDER BY at_ms DESC,occurrence),'[]') INTO events FROM (
  SELECT occurrence,(applied#>>'{event,at}')::bigint AS at_ms,applied->'event' AS event
  FROM farm_v2_terrace.native_obstacle_event_v1 WHERE (week,team_id)=(s.week,s.team_id)
  ORDER BY at_ms DESC,occurrence LIMIT 12
 ) recent;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',to_char(s.week,'YYYY-MM-DD'),'layer',phase,
  'cleared_layers',phase-1,'buzhou_open',phase=13,'slots',tiles,'layers',progress,
  'quota',jsonb_build_object('stamp_remaining',stamps,'assist_remaining',assists,'remaining',stamps+assists),
  'marks',coalesce(marks_,0),'breaks',coalesce(breaks_,0),'harmony',coalesce(harmony_,0),
  'gonggong',jsonb_build_object('barrier',0,'marks',stone_marks),'effects',effects,'bag',panel_bag,
  'events',events,'seats','[]'::jsonb);
 -- Deliberately not inventing roster display names or a power value.
END $snapshot$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_grid_at_v1(uuid,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE OR REPLACE FUNCTION farm_v2_terrace.read_grid_v1(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
 SELECT coalesce(farm_v2_terrace.read_native_grid_at_v1(p_actor_id,current_timestamp),'{"status":"not_member"}'::jsonb)
$read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_v1(uuid) TO farm_v2_runtime;
COMMIT;
