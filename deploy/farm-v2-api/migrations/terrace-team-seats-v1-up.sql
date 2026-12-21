-- Private canonical occupancy; does not move the weekly clock or allocate teams.
BEGIN;
CREATE TYPE farm_v2_terrace.seat_role_v1 AS ENUM ('captain','vice_captain','supervisor','member');
REVOKE ALL ON TYPE farm_v2_terrace.seat_role_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.weeks_v1 (
  week date PRIMARY KEY CHECK (extract(isodow FROM week)=1)
);
CREATE TABLE farm_v2_terrace.team_weeks_v1 (
  week date NOT NULL REFERENCES farm_v2_terrace.weeks_v1(week),
  team_id uuid NOT NULL,
  PRIMARY KEY (week,team_id)
);
CREATE TABLE farm_v2_terrace.team_seats_v1 (
  week date NOT NULL,
  team_id uuid NOT NULL,
  seat_no smallint NOT NULL CHECK (seat_no BETWEEN 1 AND 50),
  occupant_id uuid,
  occupant_team_lane smallint,
  seated_at timestamptz,
  seat_state text GENERATED ALWAYS AS (CASE WHEN occupant_id IS NULL THEN 'vacant' ELSE 'seated' END) STORED,
  role farm_v2_terrace.seat_role_v1 NOT NULL DEFAULT 'member',
  -- A role capacity token, independent of physical seat number.
  role_ordinal smallint,
  is_selected boolean NOT NULL DEFAULT false,
  PRIMARY KEY (week,team_id,seat_no),
  FOREIGN KEY (week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1(week,team_id),
  CHECK ((occupant_id IS NULL AND occupant_team_lane IS NULL AND seated_at IS NULL
          AND NOT is_selected AND role='member' AND role_ordinal IS NULL)
      OR (occupant_id IS NOT NULL AND occupant_team_lane IS NOT NULL
          AND occupant_team_lane BETWEEN 1 AND 3 AND seated_at IS NOT NULL AND isfinite(seated_at))),
  CHECK ((role='member' AND role_ordinal IS NULL)
      OR (role_ordinal IS NOT NULL AND CASE role
           WHEN 'captain' THEN role_ordinal=1
           WHEN 'vice_captain' THEN role_ordinal BETWEEN 1 AND 2
           WHEN 'supervisor' THEN role_ordinal BETWEEN 1 AND 3
           ELSE false END))
);
-- Unique keys enforce all cross-row bounds even under concurrent writers.
CREATE UNIQUE INDEX team_seats_v1_one_occupant_per_team
ON farm_v2_terrace.team_seats_v1(week,team_id,occupant_id) WHERE occupant_id IS NOT NULL;
CREATE UNIQUE INDEX team_seats_v1_three_teams_per_occupant
ON farm_v2_terrace.team_seats_v1(week,occupant_id,occupant_team_lane) WHERE occupant_id IS NOT NULL;
CREATE UNIQUE INDEX team_seats_v1_role_capacity
ON farm_v2_terrace.team_seats_v1(week,team_id,role,role_ordinal) WHERE role_ordinal IS NOT NULL;
CREATE UNIQUE INDEX team_seats_v1_one_selected
ON farm_v2_terrace.team_seats_v1(week,occupant_id) WHERE is_selected;

ALTER TABLE farm_v2_terrace.weeks_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.team_weeks_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.team_seats_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.weeks_v1,farm_v2_terrace.team_weeks_v1,farm_v2_terrace.team_seats_v1
FROM PUBLIC,anon,authenticated,farm_v2_runtime;

-- Inputs must come from a trusted authenticated actor and the server week
-- clock. GET uses the returned seat to project a canonical grid. No public
-- API grant is introduced. Multiple eligible teams require an explicit selected team. On tap, lock the exact team_week/seat rows in the
-- same transaction, then recheck actor/seated_at before mutating. Membership
-- writers must take those same locks; never authorize a tap from this view.
CREATE FUNCTION farm_v2_terrace.first_team_seat_v1(p_actor_id uuid,p_at timestamptz)
RETURNS SETOF farm_v2_terrace.team_seats_v1
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $body$
  WITH eligible AS (
    SELECT s.*
    FROM farm_v2_terrace.week_clock_v1(p_at) c
    JOIN farm_v2_terrace.team_seats_v1 s ON s.week=c.week
    WHERE s.occupant_id=p_actor_id AND s.seated_at<=p_at AND NOT c.weekly_closed
  )
  SELECT s.* FROM eligible s
  WHERE s.is_selected OR (SELECT count(*) FROM eligible)=1;
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)
FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;