
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT terrace_spirit_qa.isolated()
 OR to_regclass('terrace_chest.awards') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='terrace_tap_worker_qa'
  AND NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_TAP_QA_ONLY'; END IF;
END $guard$;
CREATE SCHEMA terrace_tap_qa;
REVOKE ALL ON SCHEMA terrace_tap_qa FROM PUBLIC,anon,authenticated;
CREATE TABLE terrace_tap_qa.receipt (
 team_id uuid NOT NULL,week_key date NOT NULL,actor_id uuid NOT NULL,request_id uuid NOT NULL,
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12), requested_slot smallint CHECK(requested_slot BETWEEN 1 AND 110),
 kind text NOT NULL CHECK(kind IN('mark','assist')), chest_source uuid NOT NULL UNIQUE,
 chest_kind text GENERATED ALWAYS AS ('tap'::text) STORED,
 chest_ordinal smallint GENERATED ALWAYS AS (1::smallint) STORED,
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(team_id,actor_id,request_id),
 FOREIGN KEY(team_id,actor_id,request_id) REFERENCES terrace_spirit_qa.hit(team_id,actor_id,request_id),
 FOREIGN KEY(chest_kind,chest_source,chest_ordinal) REFERENCES terrace_chest.awards(source_kind,source_id,ordinal)
);
ALTER TABLE terrace_tap_qa.receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_tap_qa.receipt FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
-- Worker-only proof. Actor, tap kind, damage snapshot and clock are trusted worker values.
-- No client-facing API; no extra rolls for raw event/sigil inserts. Buzhou/seat/fruit
-- integration remains an explicit separate scope, not inferred by a raw action claim.
CREATE FUNCTION terrace_tap_qa.perform_tap(
 p_team uuid,p_week date,p_actor uuid,p_request uuid,p_layer int,p_slot int,
 p_kind text,p_base int,p_extra int,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior terrace_tap_qa.receipt%rowtype; applied jsonb; rolled jsonb; v_source_id uuid; visible jsonb; result jsonb;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RAISE EXCEPTION 'TERRACE_TAP_QA_ONLY'; END IF;
 IF p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_actor IS NULL OR p_request IS NULL
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR (p_slot IS NOT NULL AND p_slot NOT BETWEEN 1 AND 110)
 OR p_kind IS NULL OR p_kind NOT IN('mark','assist') OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_tap'); END IF;
 -- Same ordering as the existing damage adapter: lock the team before the player.
 PERFORM FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_layout'); END IF;
 SELECT * INTO prior FROM terrace_tap_qa.receipt WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request);
 IF FOUND THEN
  IF (prior.week_key,prior.layer,prior.kind) IS DISTINCT FROM (p_week,p_layer,p_kind)
     OR prior.requested_slot IS DISTINCT FROM p_slot
  THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  -- Transport retries may generate another candidate damage snapshot/time.
  -- Neither is the player's action identity; the committed receipt prevails.
  RETURN prior.receipt;
 END IF;
 IF EXISTS(SELECT FROM terrace_spirit_qa.hit WHERE (team_id,actor_id,request_id)=(p_team,p_actor,p_request))
 THEN RETURN jsonb_build_object('status','unlinked_hit'); END IF;
 applied:=terrace_spirit_qa.apply(p_team,p_week,p_actor,p_request,p_layer,p_slot,p_kind,p_base,p_extra,p_at);
 IF applied->>'status' IS DISTINCT FROM 'ok' THEN RETURN applied; END IF;
 IF coalesce((applied->>'dealt')::int,0)<=0 THEN RAISE EXCEPTION 'TERRACE_TAP_NOT_EFFECTIVE'; END IF;

 v_source_id:=gen_random_uuid();
 rolled:=terrace_chest.record_effective_tap(p_actor,v_source_id);
 IF rolled->>'status'='awarded' AND rolled->>'tier' IN('F','L','X') AND rolled->>'chest_id' IS NOT NULL THEN
  visible:=jsonb_build_object('status','awarded','tier',rolled->>'tier','chest_id',rolled->>'chest_id');
 ELSIF rolled->>'status'='no_drop' THEN visible:=jsonb_build_object('status','no_drop');
 ELSE RAISE EXCEPTION 'TERRACE_TAP_ROLL_UNVERIFIED'; END IF;
 IF NOT EXISTS(SELECT FROM terrace_chest.awards a WHERE a.source_kind='tap' AND a.source_id=v_source_id AND a.ordinal=1 AND a.owner_id=p_actor
    AND ((visible->>'status'='no_drop' AND a.tier IS NULL) OR (a.tier=visible->>'tier' AND a.id=(visible->>'chest_id')::uuid)))
 THEN RAISE EXCEPTION 'TERRACE_TAP_AWARD_MISMATCH'; END IF;
 result:=applied||jsonb_build_object('treasure',visible);
 INSERT INTO terrace_tap_qa.receipt(team_id,week_key,actor_id,request_id,layer,requested_slot,kind,chest_source,receipt)
 VALUES(p_team,p_week,p_actor,p_request,p_layer,p_slot,p_kind,v_source_id,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA terrace_tap_qa TO terrace_tap_worker_qa;
GRANT EXECUTE ON FUNCTION terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,int,int,text,int,int,timestamptz) TO terrace_tap_worker_qa;
COMMIT;
