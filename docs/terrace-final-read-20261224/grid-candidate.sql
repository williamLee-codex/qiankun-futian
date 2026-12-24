-- Private read-only preview. The normal transaction still uses the original
-- locked, current Core authorization and independently samples its wave.
CREATE OR REPLACE FUNCTION farm_v2_terrace.read_native_seat_power_preview_v1(p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SET search_path TO 'pg_catalog' AS $power$
DECLARE a jsonb; pets jsonb; q bigint; effective_ integer; synced timestamptz; friends integer; response_ jsonb;
BEGIN
 IF NOT isfinite(p_at) OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT p.access_state,p.pet_state,p.effective_paid_crystals,m.response,m.updated_at
 INTO a,pets,effective_,response_,synced
 FROM public.farm_v2_player_state p JOIN public.farm_v2_mutation m ON m.user_id=p.user_id
 WHERE p.user_id=p_actor::text AND p.first_farm_entered_at IS NOT NULL
 AND m.request_id='farm-v2:core-paid-refresh:v1' AND m.action='paid-access:core-authoritative'
 AND m.transaction_state='COMPLETED' AND m.response IS NOT NULL
 AND m.updated_at<=p_at;
 IF NOT FOUND OR synced IS NULL OR jsonb_typeof(response_->'effectivePaidCrystals') IS DISTINCT FROM 'number'
 OR (response_->>'effectivePaidCrystals') !~ '^[0-9]{1,10}$' THEN RETURN NULL; END IF;
 q:=(response_->>'effectivePaidCrystals')::bigint;
 IF q NOT BETWEEN 0 AND 2147483647 OR effective_ IS DISTINCT FROM q THEN RETURN NULL; END IF;
 SELECT count(*)::int INTO friends FROM (SELECT 1 FROM public.platform_friendships f
  WHERE p_actor IN(f.user_a_id,f.user_b_id) AND f.status='active' AND f.blocked_by_user_id IS NULL
  ORDER BY f.user_a_id,f.user_b_id LIMIT 80) active_friends;
 RETURN jsonb_build_object('min',farm_v2_terrace.compute_native_base_power_v1(a,pets,q,friends,0),
  'max',farm_v2_terrace.compute_native_base_power_v1(a,pets,q,friends,1),
  'qualification_as_of',to_char(synced AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'fresh',synced>=p_at-interval '6 hours');
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $power$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_seat_power_preview_v1(uuid,timestamptz) FROM PUBLIC;
DO $acl$ DECLARE role_ text; BEGIN
 FOR role_ IN SELECT rolname FROM pg_roles WHERE rolname IN ('farm_v2_runtime','anon','authenticated','service_role') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_seat_power_preview_v1(uuid,timestamptz) FROM %I',role_);
 END LOOP;
END $acl$;

CREATE OR REPLACE FUNCTION farm_v2_terrace.read_native_grid_base_at_v1(p_actor uuid, p_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE c record; s farm_v2_terrace.team_seats_v1%ROWTYPE; layer_ integer;
 summaries jsonb; cells jsonb; marks_ jsonb; breaks_ bigint; harmony_ bigint;
 stamp_ integer; assist_ integer; seats_ jsonb; team_name_ text;
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.weekly_closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
   WHERE week=c.week AND occupant_id=p_actor AND seated_at<=p_at)
 THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT * INTO s FROM farm_v2_terrace.first_team_seat_v1(p_actor,p_at);
 IF NOT FOUND THEN RETURN jsonb_build_object('status','team_selection_required'); END IF;
 -- No snapshot dependency: require the exact immutable terrain and 664 current rows.
 IF (SELECT count(*) FROM farm_v2_terrace.sealed_terrain_v1)<>664
 OR (SELECT count(*) FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(s.week,s.team_id))<>12
 OR (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(s.week,s.team_id))<>664
 OR (SELECT count(*) FROM farm_v2_terrace.live_tile_geometry_v1 WHERE (week,team_id)=(s.week,s.team_id))<>664
 OR EXISTS(SELECT FROM farm_v2_terrace.sealed_terrain_v1 a
   LEFT JOIN farm_v2_terrace.live_tiles_v1 t ON (t.week,t.team_id,t.layer_no,t.slot)=(s.week,s.team_id,a.layer,a.slot)
   LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g ON (g.week,g.team_id,g.layer_no,g.slot)=(s.week,s.team_id,a.layer,a.slot)
   WHERE (t.material,g.grid_row,g.grid_col,g.has_water_edge) IS DISTINCT FROM
     (a.kind,a.grid_row,a.grid_col,a.water_edge))
 THEN RETURN jsonb_build_object('status','layout_unavailable'); END IF;
 WITH progress AS (
   SELECT layer_no,sum(barrier)::integer AS remaining
   FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(s.week,s.team_id)
   GROUP BY layer_no
 )
 SELECT coalesce(min(layer_no) FILTER(WHERE remaining>0),13),
   jsonb_agg(jsonb_build_object('layer',layer_no,'cleared',remaining=0,'remaining',remaining) ORDER BY layer_no)
 INTO layer_,summaries FROM progress;
 IF EXISTS(SELECT FROM jsonb_array_elements(summaries) a
   WHERE (a->>'cleared')::boolean IS DISTINCT FROM ((a->>'layer')::int<layer_))
 THEN RETURN jsonb_build_object('status','layout_unavailable'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',t.slot,'row',g.grid_row,'col',g.grid_col,
   'material',t.material,'barrier',t.barrier,'cleared',t.barrier=0) ORDER BY t.slot),'[]'::jsonb)
 INTO cells FROM farm_v2_terrace.live_tiles_v1 t JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
 WHERE (t.week,t.team_id,t.layer_no)=(s.week,s.team_id,layer_);
 SELECT 3-coalesce(q.mark_taps,0),greatest(0,CASE s.role WHEN 'captain' THEN 3 WHEN 'vice_captain' THEN 2 WHEN 'supervisor' THEN 1 ELSE 0 END-coalesce(q.assist_taps,0))
 INTO stamp_,assist_ FROM (SELECT 1) o LEFT JOIN farm_v2_terrace.live_seat_day_v1 q
 ON (q.week,q.team_id,q.seat_no,q.day)=(s.week,s.team_id,s.seat_no,c.day);
 marks_:=farm_v2_terrace.read_native_seat_marks_at_v1(p_actor,s.week,s.team_id,p_at);
 IF marks_->>'status' IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT effective_base_breaks INTO breaks_ FROM farm_v2_terrace.live_actor_team_scores_v1
 WHERE (week,team_id,actor_id)=(s.week,s.team_id,p_actor);
 SELECT harmony INTO harmony_ FROM farm_v2_terrace.live_team_scores_v1 WHERE (week,team_id)=(s.week,s.team_id);
 -- Names come only from the approved current weekly team and public friend
 -- profile of each actual occupant. Display power is an interval derived from
 -- the last verified Core qualification, with its actual freshness timestamp.
 SELECT i.display_name INTO team_name_ FROM farm_v2_terrace.weekly_team_identity_v1 i
 WHERE (i.week,i.team_id)=(s.week,s.team_id) AND length(btrim(i.display_name)) BETWEEN 1 AND 120
 AND i.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 AND i.display_name !~ '[[:cntrl:]]' AND position('@' in i.display_name)=0;
 SELECT coalesce(jsonb_agg(jsonb_build_object('seat',ts.seat_no,'role',ts.role,'active',true,
   'display_name',CASE WHEN fp.display_name IS NOT NULL AND length(btrim(fp.display_name)) BETWEEN 1 AND 120
         AND fp.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}
 RETURN jsonb_build_object('status','ok','snapshot_kind','native_basic','teamId',s.team_id,'team_name',team_name_,'week',s.week::text,'layer',layer_,
   'cleared_layers',layer_-1,'buzhou_open',layer_=13,'slots',cells,'layers',summaries,
   'quota',jsonb_build_object('stamp_remaining',stamp_,'assist_remaining',assist_,'remaining',stamp_+assist_),
   'marks',marks_->'total','breaks',coalesce(breaks_,0),'harmony',coalesce(harmony_,0),'seats',seats_);
END $function$

         AND fp.display_name !~ '[[:cntrl:]]' AND position('@' in fp.display_name)=0
         AND public.farm_v2_identity_active(ts.occupant_id) IS TRUE THEN btrim(fp.display_name) ELSE NULL END,
   'power_preview',farm_v2_terrace.read_native_seat_power_preview_v1(ts.occupant_id,p_at))
    ORDER BY ts.seat_no),'[]'::jsonb)
 INTO seats_ FROM farm_v2_terrace.team_seats_v1 ts LEFT JOIN public.platform_friend_profiles fp ON fp.owner_id=ts.occupant_id
 WHERE (ts.week,ts.team_id)=(s.week,s.team_id) AND ts.occupant_id IS NOT NULL AND ts.seated_at<=p_at;
 RETURN jsonb_build_object('status','ok','snapshot_kind','native_basic','teamId',s.team_id,'week',s.week::text,'layer',layer_,
   'cleared_layers',layer_-1,'buzhou_open',layer_=13,'slots',cells,'layers',summaries,
   'quota',jsonb_build_object('stamp_remaining',stamp_,'assist_remaining',assist_,'remaining',stamp_+assist_),
   'marks',marks_->'total','breaks',coalesce(breaks_,0),'harmony',coalesce(harmony_,0),'seats',seats_);
END $function$
