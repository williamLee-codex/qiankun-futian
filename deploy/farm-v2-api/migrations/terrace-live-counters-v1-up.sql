-- Depends on terrace-grid-read-v1 and terrace-team-seats-v1. No grants/data.
BEGIN;
CREATE TABLE farm_v2_terrace.live_layers_v1 (
 week date NOT NULL, team_id uuid NOT NULL, layer_no smallint NOT NULL CHECK(layer_no BETWEEN 1 AND 12),
 slot_count smallint GENERATED ALWAYS AS ((ARRAY[16,19,22,25,36,44,54,64,76,88,100,120]::smallint[])[layer_no]) STORED,
 PRIMARY KEY(week,team_id,layer_no),
 UNIQUE(week,team_id,layer_no,slot_count),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE TABLE farm_v2_terrace.live_tiles_v1 (
 week date NOT NULL, team_id uuid NOT NULL, layer_no smallint NOT NULL, slot_count smallint NOT NULL,
 slot smallint NOT NULL CHECK(slot>=0 AND slot<slot_count),
 material text NOT NULL,
 barrier smallint NOT NULL CHECK(barrier>=0 AND barrier<=CASE material WHEN 'soil' THEN 120 WHEN 'root' THEN 250 WHEN 'rock' THEN 400 ELSE -1 END),
 PRIMARY KEY(week,team_id,layer_no,slot),
 FOREIGN KEY(week,team_id,layer_no,slot_count) REFERENCES farm_v2_terrace.live_layers_v1(week,team_id,layer_no,slot_count)
);
-- 05:00 local cutover is calendar arithmetic; admission also checks weekly_closed.
CREATE FUNCTION farm_v2_terrace.live_clock_v1(p_at timestamptz)
RETURNS TABLE(week date, day date, weekly_closed boolean)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $clock$
 SELECT c.week,((p_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date,c.weekly_closed
 FROM farm_v2_terrace.week_clock_v1(p_at) c
$clock$;
REVOKE ALL ON FUNCTION farm_v2_terrace.live_clock_v1(timestamptz) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.live_seat_day_v1 (
 week date NOT NULL, team_id uuid NOT NULL, seat_no smallint NOT NULL,
 day date NOT NULL CHECK(day>=week AND day<week+7),
 mark_taps smallint NOT NULL DEFAULT 0 CHECK(mark_taps BETWEEN 0 AND 3),
 assist_taps smallint NOT NULL DEFAULT 0 CHECK(assist_taps BETWEEN 0 AND 3),
 PRIMARY KEY(week,team_id,seat_no,day),
 FOREIGN KEY(week,team_id,seat_no) REFERENCES farm_v2_terrace.team_seats_v1
);
-- No seat or occupant foreign key: leaving or changing seats cannot transfer scores.
CREATE TABLE farm_v2_terrace.live_actor_team_scores_v1 (
 week date NOT NULL, team_id uuid NOT NULL, actor_id uuid NOT NULL,
 marks bigint NOT NULL DEFAULT 0 CHECK(marks BETWEEN 0 AND 9007199254740991),
 effective_base_breaks bigint NOT NULL DEFAULT 0 CHECK(effective_base_breaks BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(week,team_id,actor_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE TABLE farm_v2_terrace.live_team_scores_v1 (
 week date NOT NULL, team_id uuid NOT NULL,
 harmony bigint NOT NULL DEFAULT 0 CHECK(harmony BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(week,team_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.live_layers_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.live_tiles_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.live_seat_day_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.live_actor_team_scores_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.live_team_scores_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.live_layers_v1,farm_v2_terrace.live_tiles_v1,farm_v2_terrace.live_seat_day_v1,
 farm_v2_terrace.live_actor_team_scores_v1,farm_v2_terrace.live_team_scores_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
-- Owner transaction verifies complete approved layout, active layer and
-- role-specific remaining assist capacity under exact seat/team locks.
COMMIT;
