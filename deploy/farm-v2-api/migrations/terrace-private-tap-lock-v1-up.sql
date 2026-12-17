-- Depends on the canonical clock/seats/tiles/counters. Owner-only; no grants,
-- seeding, debit, scoring, receipt, or HTTP routing.
BEGIN;
CREATE TABLE farm_v2_terrace.live_tile_geometry_v1 (
 week date NOT NULL, team_id uuid NOT NULL, layer_no smallint NOT NULL, slot smallint NOT NULL,
 grid_row smallint NOT NULL CHECK(grid_row BETWEEN 0 AND 119),
 grid_col smallint NOT NULL CHECK(grid_col BETWEEN 0 AND 119),
 has_water_edge boolean NOT NULL,
 PRIMARY KEY(week,team_id,layer_no,slot),
 UNIQUE(week,team_id,layer_no,grid_row,grid_col),
 FOREIGN KEY(week,team_id,layer_no,slot) REFERENCES farm_v2_terrace.live_tiles_v1
);
ALTER TABLE farm_v2_terrace.live_tile_geometry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.live_tile_geometry_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;

-- Parent must already hold the validated actor-bound request receipt (if replay,
-- return it before calling). Every owner writer must obey the team-week lock
-- protocol. Locks survive to the parent transaction's COMMIT/ROLLBACK.
CREATE FUNCTION farm_v2_terrace.lock_private_tap_v1(
 p_actor uuid,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_auto boolean,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $tap$
DECLARE
 c record;
 s farm_v2_terrace.team_seats_v1%ROWTYPE;
 q farm_v2_terrace.live_seat_day_v1%ROWTYPE;
 target record;
 expected int;
 marks_used int;
 assist_used int;
 assist_limit int;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12
    OR p_at IS NULL OR NOT isfinite(p_at) OR p_auto IS NULL OR (p_auto AND p_slot IS NOT NULL)
    OR (NOT p_auto AND (p_slot IS NULL OR p_slot<0)) THEN
  RETURN jsonb_build_object('status','invalid_scope');
 END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.weekly_closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF c.week<>p_week THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM 1 FROM farm_v2_terrace.team_weeks_v1
 WHERE week=p_week AND team_id=p_team FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;

 SELECT * INTO s FROM farm_v2_terrace.team_seats_v1
 WHERE week=p_week AND team_id=p_team AND occupant_id=p_actor FOR UPDATE;
 IF NOT FOUND OR s.seated_at>p_at THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT * INTO q FROM farm_v2_terrace.live_seat_day_v1
 WHERE week=p_week AND team_id=p_team AND seat_no=s.seat_no AND day=c.day FOR UPDATE;
 -- No row means no taps yet. A concurrent first use is serialized by the
 -- existing seat + team locks even before an INSERT by the parent transaction.
 marks_used:=coalesce(q.mark_taps,0);
 assist_used:=coalesce(q.assist_taps,0);
 assist_limit:=CASE s.role WHEN 'captain' THEN 3 WHEN 'vice_captain' THEN 2 WHEN 'supervisor' THEN 1 ELSE 0 END;
 IF marks_used>=3 AND assist_used>=assist_limit THEN RETURN jsonb_build_object('status','daily_limit'); END IF;

 PERFORM 1 FROM farm_v2_terrace.live_layers_v1
 WHERE week=p_week AND team_id=p_team AND layer_no<=p_layer ORDER BY layer_no FOR UPDATE;
 IF (SELECT count(*) FROM farm_v2_terrace.live_layers_v1 WHERE week=p_week AND team_id=p_team AND layer_no<=p_layer)<>p_layer THEN
  RETURN jsonb_build_object('status','layout_unavailable');
 END IF;
 PERFORM 1 FROM farm_v2_terrace.live_tiles_v1
 WHERE week=p_week AND team_id=p_team AND layer_no<=p_layer ORDER BY layer_no,slot FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tile_geometry_v1
 WHERE week=p_week AND team_id=p_team AND layer_no<=p_layer ORDER BY layer_no,slot FOR UPDATE;
 IF EXISTS (
  SELECT 1 FROM farm_v2_terrace.live_layers_v1 l
  LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no)
  WHERE l.week=p_week AND l.team_id=p_team AND l.layer_no<=p_layer
  GROUP BY l.layer_no,l.slot_count HAVING count(g.slot)<>l.slot_count
 ) THEN RETURN jsonb_build_object('status','layout_unavailable'); END IF;
 SELECT min(layer_no) INTO expected FROM farm_v2_terrace.live_tiles_v1
 WHERE week=p_week AND team_id=p_team AND layer_no<=p_layer AND barrier>0;
 IF expected IS DISTINCT FROM p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;

 SELECT t.slot,t.material,t.barrier INTO target FROM farm_v2_terrace.live_tiles_v1 t
 JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
 WHERE t.week=p_week AND t.team_id=p_team AND t.layer_no=p_layer AND t.barrier>0
 AND (p_auto OR t.slot=p_slot)
 AND (g.has_water_edge OR EXISTS(
   SELECT 1 FROM farm_v2_terrace.live_tile_geometry_v1 n JOIN farm_v2_terrace.live_tiles_v1 nt USING(week,team_id,layer_no,slot)
   WHERE (n.week,n.team_id,n.layer_no)=(g.week,g.team_id,g.layer_no)
   AND abs(n.grid_row-g.grid_row)+abs(n.grid_col-g.grid_col)=1 AND nt.barrier=0
 ))
 ORDER BY t.barrier DESC,t.slot LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','slot_not_strikeable'); END IF;
 RETURN jsonb_build_object('status','ok','week',p_week,'day',c.day,'teamId',p_team,'layer',p_layer,
  'actorId',p_actor,'seatNo',s.seat_no,'role',s.role,'kind',CASE WHEN marks_used<3 THEN 'mark' ELSE 'assist' END,
  'markTaps',marks_used,'assistTaps',assist_used,'assistLimit',assist_limit,
  'slot',target.slot,'material',target.material,'barrier',target.barrier);
END;
$tap$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_private_tap_v1(uuid,uuid,date,smallint,smallint,boolean,timestamptz)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
