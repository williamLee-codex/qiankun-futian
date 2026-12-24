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

CREATE OR REPLACE FUNCTION farm_v2_terrace.read_grid_display_v2(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $display$
DECLARE snap jsonb; team_ uuid; week_ date; t timestamptz:=statement_timestamp(); seats_ jsonb; team_name_ text;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN NULL; END IF;
 -- The active transaction and original grid remain the sole authority.
 snap:=farm_v2_terrace.read_grid_v1(p_actor);
 IF snap->>'status' IS DISTINCT FROM 'ok' OR snap->>'snapshot_kind' IS DISTINCT FROM 'native_basic' THEN RETURN snap; END IF;
 team_:=(snap->>'teamId')::uuid; week_:=(snap->>'week')::date;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(week_,team_,p_actor) AND s.seated_at<=t) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.live_clock_v1(t) c WHERE c.week=week_ AND NOT c.weekly_closed) THEN RETURN NULL; END IF;
 SELECT i.display_name INTO team_name_ FROM farm_v2_terrace.weekly_team_identity_v1 i
 WHERE (i.week,i.team_id)=(week_,team_) AND length(btrim(i.display_name)) BETWEEN 1 AND 120
 AND i.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' AND i.display_name !~ '[[:cntrl:]]' AND position('@' in i.display_name)=0;
 SELECT coalesce(jsonb_agg(existing.value || jsonb_build_object(
   'display_name',CASE WHEN fp.display_name IS NOT NULL AND length(btrim(fp.display_name)) BETWEEN 1 AND 120
    AND fp.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' AND fp.display_name !~ '[[:cntrl:]]'
    AND position('@' in fp.display_name)=0 AND public.farm_v2_identity_active(s.occupant_id) IS TRUE THEN btrim(fp.display_name) ELSE NULL END,
   'power_preview',farm_v2_terrace.read_native_seat_power_preview_v1(s.occupant_id,t)) ORDER BY existing.ordinality),'[]'::jsonb)
 INTO seats_ FROM jsonb_array_elements(snap->'seats') WITH ORDINALITY existing(value,ordinality)
 JOIN farm_v2_terrace.team_seats_v1 s ON (s.week,s.team_id,s.seat_no)=(week_,team_,(existing.value->>'seat')::smallint)
 AND s.occupant_id IS NOT NULL AND s.seated_at<=t AND s.role::text=existing.value->>'role'
 LEFT JOIN public.platform_friend_profiles fp ON fp.owner_id=s.occupant_id;
 -- A malformed/mismatching roster must fail closed, not display another team.
 IF jsonb_array_length(seats_)<>jsonb_array_length(snap->'seats') THEN RETURN NULL; END IF;
 RETURN snap || jsonb_build_object('team_name',team_name_,'seats',seats_);
END $display$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_display_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_display_v2(uuid) TO farm_v2_runtime;
