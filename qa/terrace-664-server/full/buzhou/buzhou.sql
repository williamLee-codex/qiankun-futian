
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT terrace_spirit_qa.isolated()
 OR to_regclass('farm_v2_terrace.law_seat_day') IS NULL
 OR to_regclass('farm_v2_terrace.tian_damage_history') IS NULL
 OR to_regclass('terrace_tap_qa.receipt') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='terrace_tap_worker_qa'
  AND NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_QA_ONLY'; END IF;
END $guard$;
CREATE TABLE terrace_tap_qa.buzhou_receipt (
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,request_id uuid NOT NULL,
 chest_source uuid NOT NULL UNIQUE,
 chest_kind text GENERATED ALWAYS AS ('tap'::text) STORED,
 chest_ordinal smallint GENERATED ALWAYS AS (1::smallint) STORED,
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(team_id,actor_id,request_id),
 FOREIGN KEY(team_id,actor_id,request_id) REFERENCES farm_v2_terrace.hit_log(team_id,actor_id,request_id),
 FOREIGN KEY(chest_kind,chest_source,chest_ordinal) REFERENCES terrace_chest.awards(source_kind,source_id,ordinal)
);
ALTER TABLE terrace_tap_qa.buzhou_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.buzhou_receipt FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

-- Manual and scheduled taps may both call this private entry with a stored request ID.
-- The existing scheduler has not been rerouted. The original seat/mark function is
-- authoritative and its honest receipt must precede any roll. No stone health/fruit.
CREATE FUNCTION terrace_tap_qa.perform_buzhou(
 p_team uuid,p_week date,p_actor uuid,p_request uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior terrace_tap_qa.buzhou_receipt%rowtype; run farm_v2_terrace.week_runs%rowtype;
 c record; applied jsonb; rolled jsonb; v_source uuid; visible jsonb; result jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_QA_ONLY'; END IF;
 IF p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_tap'); END IF;
 SELECT * INTO run FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 SELECT * INTO prior FROM terrace_tap_qa.buzhou_receipt WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request);
 IF FOUND THEN
  IF prior.week_key IS DISTINCT FROM p_week THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN prior.receipt;
 END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true OR c.week_key IS DISTINCT FROM p_week THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.members m WHERE (m.team_id,m.week_key,m.actor_id)=(p_team,p_week,p_actor) AND m.active AND m.joined_at<=p_at)
 THEN RETURN jsonb_build_object('status','not_member'); END IF;
 IF run.layer<>13 THEN RETURN jsonb_build_object('status','not_buzhou'); END IF;
 -- Never promote the new layout based on an old progress field alone.
 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.tile WHERE team_id=p_team AND week_key=p_week)
 OR EXISTS(SELECT FROM farm_v2_terrace.obstacles o LEFT JOIN terrace_spirit_qa.tile x USING(team_id,week_key,layer,slot)
    WHERE o.team_id=p_team AND o.week_key=p_week AND (x.hp IS NULL OR x.hp<>0))
 THEN RETURN jsonb_build_object('status','new_board_unfinished'); END IF;
 IF EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request))
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.hit_log WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request))
 THEN RETURN jsonb_build_object('status','unlinked_hit'); END IF;

 applied:=farm_v2_terrace.hit_at(p_team,p_actor,p_request,13,1,p_at);
 IF applied->>'status' IS DISTINCT FROM 'ok' THEN RETURN applied; END IF;
 IF (applied->>'buzhou')::boolean IS DISTINCT FROM true OR (applied->>'layer')::int IS DISTINCT FROM 13
 OR applied->>'kind' IS DISTINCT FROM 'mark' OR (applied->>'damage')::int IS DISTINCT FROM 0
 OR NOT coalesce((applied->>'marks')::int BETWEEN 1 AND 5,false)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.hit_log h WHERE (h.team_id,h.week_key,h.actor_id,h.request_id)=(p_team,p_week,p_actor,p_request)
    AND h.layer=13 AND h.slot=1 AND h.kind='mark' AND h.receipt=applied)
 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_NATIVE_RECEIPT_MISMATCH'; END IF;

 v_source:=gen_random_uuid();
 rolled:=terrace_chest.record_effective_tap(p_actor,v_source);
 IF rolled->>'status'='awarded' AND rolled->>'tier' IN ('F','L','X') AND rolled->>'chest_id' IS NOT NULL THEN
  visible:=jsonb_build_object('status','awarded','tier',rolled->>'tier','chest_id',rolled->>'chest_id');
 ELSIF rolled->>'status'='no_drop' THEN visible:=jsonb_build_object('status','no_drop');
 ELSE RAISE EXCEPTION 'TERRACE_BUZHOU_ROLL_UNVERIFIED'; END IF;
 IF NOT EXISTS(SELECT FROM terrace_chest.awards a WHERE a.source_kind='tap' AND a.source_id=v_source AND a.ordinal=1 AND a.owner_id=p_actor
    AND ((visible->>'status'='no_drop' AND a.tier IS NULL) OR (a.tier=visible->>'tier' AND a.id=(visible->>'chest_id')::uuid)))
 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_AWARD_MISMATCH'; END IF;
 result:=applied||jsonb_build_object('treasure',visible,'team_points',0,'personal_points',0);
 INSERT INTO terrace_tap_qa.buzhou_receipt(team_id,week_key,actor_id,request_id,chest_source,receipt)
 VALUES(p_team,p_week,p_actor,p_request,v_source,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.perform_buzhou(uuid,date,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION terrace_tap_qa.perform_buzhou(uuid,date,uuid,uuid,timestamptz) TO terrace_tap_worker_qa;
COMMIT;
