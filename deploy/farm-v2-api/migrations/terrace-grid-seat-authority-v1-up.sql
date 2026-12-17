-- Bind the existing runtime read RPC to canonical private seat authority.
-- The projector's membership/selection fields are compatibility data only.
BEGIN;
CREATE FUNCTION farm_v2_terrace.read_grid_from_seat_at_v1(p_actor_id uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog
AS $body$
 WITH cycle AS (
   SELECT * FROM farm_v2_terrace.week_clock_v1(p_at)
 ), chosen AS (
   SELECT * FROM farm_v2_terrace.first_team_seat_v1(p_actor_id,p_at)
 ), published AS (
   SELECT g.* FROM chosen s JOIN farm_v2_terrace.grid_read_model_v1 g
     ON (g.actor_id,g.team_id,g.week)=(s.occupant_id,s.team_id,s.week)
 )
 SELECT CASE
   WHEN (SELECT weekly_closed FROM cycle) THEN jsonb_build_object('status','weekly_closed')
   WHEN NOT EXISTS (
     SELECT FROM farm_v2_terrace.team_seats_v1 s JOIN cycle c ON c.week=s.week
     WHERE s.occupant_id=p_actor_id AND s.seated_at<=p_at
   ) THEN jsonb_build_object('status','not_member')
   WHEN NOT EXISTS (SELECT 1 FROM chosen) THEN jsonb_build_object('status','team_selection_required')
   WHEN NOT EXISTS (SELECT 1 FROM published) THEN jsonb_build_object('status','not_published')
   ELSE (
     SELECT snapshot || jsonb_build_object('status','ok','teamId',team_id,'week',week::text,
       'layer',layer,'cleared_layers',(layer-1),'buzhou_open',(layer=13))
     FROM published
   )
 END;
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_from_seat_at_v1(uuid,timestamptz)
FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE OR REPLACE FUNCTION farm_v2_terrace.read_grid_v1(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $body$
 SELECT COALESCE(farm_v2_terrace.read_grid_from_seat_at_v1(p_actor_id,current_timestamp),
   jsonb_build_object('status','not_member'));
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_v1(uuid)
FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_v1(uuid) TO farm_v2_runtime;
COMMIT;