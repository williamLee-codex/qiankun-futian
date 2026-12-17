-- Farm V2 Terrace authority boundary. Does not provision teams, player assets,
-- an opening date, or a write API. Install first only in the designated test database.
BEGIN;
-- The separately verified sealed geometry may already own this schema.
CREATE SCHEMA IF NOT EXISTS farm_v2_terrace;
REVOKE ALL ON SCHEMA farm_v2_terrace FROM PUBLIC, anon, authenticated, farm_v2_runtime;
GRANT USAGE ON SCHEMA farm_v2_terrace TO farm_v2_runtime;

-- Only the database owner may publish a complete projection from settled
-- canonical seat, layout, counter, and event records. Never put rewards before
-- opening a chest, internal IDs, tokens, or a test/synthetic roster here.
CREATE TABLE farm_v2_terrace.grid_read_model_v1 (
  actor_id uuid NOT NULL,
  team_id uuid NOT NULL,
  week date NOT NULL CHECK (extract(isodow from week)=1),
  layer smallint NOT NULL CHECK (layer BETWEEN 1 AND 13),
  is_selected boolean NOT NULL DEFAULT false,
  actor_is_current_member boolean NOT NULL DEFAULT false,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (actor_id,week,team_id),
  CHECK (jsonb_typeof(snapshot)='object'),
  CHECK (snapshot ? 'slots' AND jsonb_typeof(snapshot->'slots')='array' AND
    jsonb_array_length(snapshot->'slots') =
      (ARRAY[16,19,22,25,36,44,54,64,76,88,100,120,0])[layer])
);
CREATE UNIQUE INDEX grid_read_model_one_selected_team ON farm_v2_terrace.grid_read_model_v1(actor_id,week)
  WHERE is_selected AND actor_is_current_member;
REVOKE ALL ON TABLE farm_v2_terrace.grid_read_model_v1 FROM PUBLIC, anon, authenticated, farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.week_clock_v1(p_now timestamptz)
RETURNS TABLE(week date, weekly_closed boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $clock$
  WITH local_clock AS (SELECT p_now AT TIME ZONE 'Asia/Taipei' AS ts)
  SELECT date_trunc('week',ts-interval '5 hours')::date,
    extract(isodow FROM ts)=1 AND ts::time >= time '05:00' AND ts::time < time '08:00'
  FROM local_clock;
$clock$;
REVOKE ALL ON FUNCTION farm_v2_terrace.week_clock_v1(timestamptz) FROM PUBLIC, anon, authenticated, farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.read_grid_v1(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $body$
  WITH cycle AS (
    SELECT * FROM farm_v2_terrace.week_clock_v1(current_timestamp)
  ), eligible AS (
    SELECT g.* FROM farm_v2_terrace.grid_read_model_v1 g JOIN cycle w ON w.week=g.week
    WHERE g.actor_id=p_actor_id AND g.actor_is_current_member AND NOT w.weekly_closed
  ), chosen AS (
    SELECT * FROM eligible
    WHERE is_selected OR (SELECT count(*) FROM eligible)=1
  )
  SELECT CASE
    WHEN (SELECT weekly_closed FROM cycle)
      THEN jsonb_build_object('status','weekly_closed')
    WHEN NOT EXISTS (SELECT 1 FROM eligible)
      THEN jsonb_build_object('status','not_member')
    WHEN NOT EXISTS (SELECT 1 FROM chosen)
      THEN jsonb_build_object('status','team_selection_required')
    ELSE (SELECT snapshot || jsonb_build_object(
      'status','ok','teamId',team_id,'week',week::text,'layer',layer,
      'cleared_layers',(layer-1),'buzhou_open',(layer=13)) FROM chosen)
  END;
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_v1(uuid) FROM PUBLIC, anon, authenticated, farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_v1(uuid) TO farm_v2_runtime;
COMMIT;