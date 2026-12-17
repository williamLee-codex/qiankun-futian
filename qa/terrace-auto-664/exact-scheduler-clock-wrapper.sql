BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated()
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('terrace_auto_664_qa.run_at(uuid,uuid,date,text[],timestamp with time zone)') IS NULL
 OR to_regclass('terrace_personal_v2_qa.weeks') IS NULL
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='terrace_auto_picker_qa'
  AND NOT (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_664_CLOCK_WRAPPER_DISPOSABLE_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_664_clock_qa;
REVOKE ALL ON SCHEMA terrace_664_clock_qa FROM PUBLIC,anon,authenticated;
-- No alternate receipt or game logic; delegate to the maintained selector and transaction.
CREATE FUNCTION terrace_664_clock_qa.candidates(p_expected_day date,p_limit int,p_after_team uuid,p_after_actor uuid)
RETURNS TABLE(team_id uuid,actor_id uuid,week_key date,day_key date)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT c.team_id,c.actor_id,c.week_key,c.day_key FROM terrace_auto_664_qa.candidates_at(
  p_expected_day,statement_timestamp(),p_limit,p_after_team,p_after_actor) c
$$;
CREATE FUNCTION terrace_664_clock_qa.run(p_team uuid,p_actor uuid,p_expected_day date,p_interactions text[])
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT terrace_auto_664_qa.run_at(p_team,p_actor,p_expected_day,p_interactions,statement_timestamp())
$$;
REVOKE ALL ON FUNCTION terrace_auto_664_qa.candidates_at(date,timestamptz,int,uuid,uuid),
 terrace_auto_664_qa.run_at(uuid,uuid,date,text[],timestamptz) FROM terrace_auto_picker_qa;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_664_clock_qa FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA terrace_664_clock_qa TO terrace_auto_picker_qa;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA terrace_664_clock_qa TO terrace_auto_picker_qa;
COMMIT;
