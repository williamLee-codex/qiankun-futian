-- Isolated predecessor to an internal scheduler. No production installer.
BEGIN;
DO $guard$
BEGIN
  IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
  OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR to_regprocedure('farm_v2_terrace.auto_daily_run_at(uuid,uuid,date,jsonb,text[],timestamptz)') IS NULL
  OR to_regclass('farm_v2_terrace.auto_daily_runs') IS NULL
  OR NOT farm_v2_terrace.tian_gong_isolated()
  OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='terrace_auto_picker_qa'
     AND NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
  THEN RAISE EXCEPTION 'TERRACE_AUTO_SELECTOR_SYNTHETIC_ONLY'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.auto_daily_candidates_at(
  p_day date,p_at timestamptz,p_limit integer,p_after_team uuid,p_after_actor uuid
) RETURNS TABLE(team_id uuid,actor_id uuid,week_key date,day_key date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c record;
BEGIN
  IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
  OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  OR NOT farm_v2_terrace.tian_gong_isolated()
  OR p_day IS NULL OR NOT isfinite(p_day) OR p_at IS NULL OR NOT isfinite(p_at)
  OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR (p_after_team IS NULL)<>(p_after_actor IS NULL)
  THEN RETURN; END IF;
  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF c.opens IS DISTINCT FROM true OR c.day_key IS DISTINCT FROM p_day THEN RETURN; END IF;

  -- Reading eligibility does not reserve or spend anything. Native execution
  -- rechecks active membership/opt-in and locks the ledger transactionally.
  RETURN QUERY
  SELECT m.team_id,m.actor_id,c.week_key,c.day_key
  FROM farm_v2_terrace.members m
    INNER JOIN farm_v2_terrace.week_runs w
      ON w.team_id=m.team_id AND w.week_key=m.week_key AND w.sealed
    INNER JOIN farm_v2_terrace.auto_hit_opt_in o
      ON o.team_id=m.team_id AND o.actor_id=m.actor_id AND o.enabled
    INNER JOIN farm_v2_terrace.auto_hit_entitlement e
      ON e.actor_id=m.actor_id AND e.granted_at<=p_at
  WHERE m.week_key=c.week_key AND m.active AND m.joined_at<=p_at
    AND (p_after_team IS NULL OR (m.team_id,m.actor_id)>(p_after_team,p_after_actor))
    AND NOT EXISTS (SELECT 1 FROM farm_v2_terrace.auto_daily_runs r
      WHERE r.team_id=m.team_id AND r.week_key=m.week_key AND r.actor_id=m.actor_id AND r.day_key=c.day_key)
    -- An older standalone automated lane may already have settled its receipt;
    -- don't send a combined batch to accounts the existing writer rejects.
    AND NOT EXISTS (SELECT 1 FROM farm_v2_terrace.auto_hit_runs r
      WHERE r.team_id=m.team_id AND r.week_key=m.week_key AND r.actor_id=m.actor_id AND r.day_key=c.day_key)
    AND NOT EXISTS (SELECT 1 FROM farm_v2_terrace.auto_event_runs r
      WHERE r.team_id=m.team_id AND r.week_key=m.week_key AND r.actor_id=m.actor_id AND r.day_key=c.day_key)
  ORDER BY m.team_id,m.actor_id
  LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.auto_daily_candidates_at(date,timestamptz,integer,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA farm_v2_terrace TO terrace_auto_picker_qa;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.auto_daily_candidates_at(date,timestamptz,integer,uuid,uuid) TO terrace_auto_picker_qa;
COMMIT;

