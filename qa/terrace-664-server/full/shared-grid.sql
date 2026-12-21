BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('terrace_tap_qa.import_sourced_layout(uuid,date,jsonb)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_SHARED_GRID_QA_ONLY'; END IF;
END $guard$;

-- Candidate geometry: existing landscape display tracks used as a logical
-- source, not an approved live default. Portrait consumes the same slots.
CREATE FUNCTION terrace_tap_qa.grid_from_desktop_candidate(p_team uuid,p_week date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('layer',layer,'slot',slot,'row_no',(slot-1)/cols,'col_no',mod((slot-1)::int,cols),
  'water_edge',slot<=cols) ORDER BY layer,slot),'[]'::jsonb)
 FROM (SELECT layer,slot,least(n,ceil(sqrt(3*n::numeric))::int)::int cols
       FROM (SELECT layer,slot,count(*) OVER(PARTITION BY layer) n FROM farm_v2_terrace.obstacles WHERE team_id=p_team AND week_key=p_week) q) s
 WHERE terrace_spirit_qa.isolated() AND current_setting('terrace_chest.qa',true)='disposable'
$$;

CREATE FUNCTION terrace_tap_qa.shared_board_at(p_team uuid,p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE c record; current_layer smallint; cells jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.members WHERE (team_id,week_key,actor_id)=(p_team,c.week_key,p_actor) AND active AND joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT w.layer INTO current_layer FROM farm_v2_terrace.week_runs w JOIN terrace_tap_qa.progress_bridge b USING(team_id,week_key)
  WHERE (w.team_id,w.week_key)=(p_team,c.week_key) AND w.sealed;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','mode_unavailable'); END IF;
 IF current_layer=13 THEN RETURN jsonb_build_object('status','buzhou_only'); END IF;
 SELECT jsonb_agg(jsonb_build_object('slot',t.slot,'row',t.row_no,'col',t.col_no,'hp',t.hp,'waterEdge',t.water_edge,
  'canHit',f.slot IS NOT NULL) ORDER BY t.slot) INTO cells
 FROM terrace_spirit_qa.tile t LEFT JOIN terrace_spirit_qa.frontier(p_team,c.week_key,current_layer) f USING(slot)
 WHERE (t.team_id,t.week_key,t.layer)=(p_team,c.week_key,current_layer);
 IF cells IS NULL THEN RETURN jsonb_build_object('status','board_unavailable'); END IF;
 RETURN jsonb_build_object('status','ok','layer',current_layer,'tiles',cells);
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.grid_from_desktop_candidate(uuid,date),terrace_tap_qa.shared_board_at(uuid,uuid,timestamptz)
 FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
