-- Local PostgreSQL only. The builder installs this script and the hit overlay in
-- one transaction; do not activate anything in the official bag or player host.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
    OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR to_regprocedure('farm_v2_terrace.tian_gong_debit_proof_at(uuid,uuid,uuid,text,timestamptz)') IS NULL
    OR to_regclass('farm_v2_terrace.law_seat_day') IS NULL
    OR to_regprocedure('farm_v2_terrace.tian_gong_native_bag_apply()') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TIAN_MARK_ISOLATED_ONLY'; END IF;
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TERRACE_TIAN_MARK_ISOLATED_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.tian_mark_effects (
 actor_id uuid NOT NULL,activation_id uuid NOT NULL,
 team_id uuid NOT NULL,week_key date NOT NULL,id text NOT NULL CHECK(id IN('T01','T03')),
 remaining smallint NOT NULL CHECK(remaining BETWEEN 0 AND CASE WHEN id='T01' THEN 3 ELSE 1 END),
 activated_at timestamptz NOT NULL CHECK(isfinite(activated_at)),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(actor_id,activation_id),
 FOREIGN KEY(actor_id,activation_id) REFERENCES farm_v2_terrace.tian_gong_usage(actor_id,request_id),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members(team_id,week_key,actor_id)
);
-- The simultaneous T01/T03 interaction is deliberately closed pending product approval.
CREATE UNIQUE INDEX tian_mark_single_active_proof
 ON farm_v2_terrace.tian_mark_effects(team_id,week_key,actor_id) WHERE remaining>0;
ALTER TABLE farm_v2_terrace.tian_mark_effects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.tian_mark_effects FROM PUBLIC,anon,authenticated;

CREATE FUNCTION farm_v2_terrace.tian_mark_activate_at(
 p_actor uuid,p_request uuid,p_team uuid,p_id text,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; prior farm_v2_terrace.tian_mark_effects%ROWTYPE; active_id text; n smallint; reply jsonb; settled jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
   OR p_id IS NULL OR p_id NOT IN('T01','T03') THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- Same lock order as the debit contract: team, actor ledger, then membership.
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.tian_mark_effects WHERE actor_id=p_actor AND activation_id=p_request;
 IF FOUND THEN
    IF prior.team_id=p_team AND prior.week_key=p_week AND prior.id=p_id THEN RETURN prior.receipt; END IF;
    RETURN jsonb_build_object('status','request_conflict');
 END IF;
 -- A debit-only receipt is not an authorization to activate another operation.
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members m JOIN farm_v2_terrace.law_seats s
    ON (s.team_id,s.week_key,s.occupant)=(m.team_id,m.week_key,m.actor_id)
 WHERE m.actor_id=p_actor AND m.team_id=p_team AND m.week_key=p_week AND m.active AND m.joined_at<=p_at AND s.occupied_at<=p_at
 FOR UPDATE OF m;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 settled:=farm_v2_terrace.law_settle_team_at(p_team,p_week,p_at);
 IF settled->>'status'<>'ok' THEN RETURN settled; END IF;
 SELECT id INTO active_id FROM farm_v2_terrace.tian_mark_effects
 WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND remaining>0 FOR UPDATE;
 IF FOUND THEN
   RETURN jsonb_build_object('status',CASE WHEN active_id=p_id THEN 'active' ELSE 'interaction_unconfirmed' END);
 END IF;
 reply:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_request,p_team,p_id,p_at);
 IF reply->>'status'<>'ok' THEN RETURN reply; END IF;
 IF reply->>'native_bag_connected' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TIAN_MARK_NATIVE_BAG_REQUIRED'; END IF;
 n:=CASE WHEN p_id='T01' THEN 3 ELSE 1 END;
 reply:=reply||jsonb_build_object('remaining',n,'effects_enabled',true,'scope','isolated_proof');
 INSERT INTO farm_v2_terrace.tian_mark_effects VALUES(p_actor,p_request,p_team,p_week,p_id,n,p_at,reply);
 RETURN reply;
END $$;

-- Called only from the private, already locked successful mark-hit branch.
-- This preserves standalone manual/auto limits and puts the resulting marks in
-- the original seat journal. This does not expose a new operation to the player.
CREATE FUNCTION farm_v2_terrace.tian_mark_adjust_at(p_actor uuid,p_team uuid,p_week date,p_at timestamptz,p_roll integer)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE e farm_v2_terrace.tian_mark_effects%ROWTYPE;
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR p_roll IS NULL OR p_roll NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'TIAN_MARK_AUTHORITY_UNAVAILABLE'; END IF;
 SELECT * INTO e FROM farm_v2_terrace.tian_mark_effects
 WHERE actor_id=p_actor AND team_id=p_team AND week_key=p_week AND activated_at<=p_at AND remaining>0 FOR UPDATE;
 IF NOT FOUND THEN RETURN p_roll; END IF;
 UPDATE farm_v2_terrace.tian_mark_effects SET remaining=remaining-1 WHERE actor_id=e.actor_id AND activation_id=e.activation_id;
 RETURN CASE WHEN e.id='T03' THEN 5 ELSE greatest(p_roll,3) END;
END $$;
-- Input for the future existing HUD; this stores no player-interface position.
CREATE FUNCTION farm_v2_terrace.tian_mark_status_at(p_actor uuid,p_team uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN NOT farm_v2_terrace.tian_gong_isolated() OR NOT isfinite(p_at)
  THEN jsonb_build_object('status','isolation_required')
  WHEN NOT EXISTS (
    SELECT 1 FROM farm_v2_terrace.members m, farm_v2_terrace.clock_at(p_at) c
    WHERE m.actor_id=p_actor AND m.team_id=p_team AND m.week_key=c.week_key
      AND m.active AND m.joined_at<=p_at AND c.opens)
  THEN jsonb_build_object('status','not_available')
  ELSE jsonb_build_object('status','ok','effects',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',items.label,'remaining',e.remaining) ORDER BY e.id)
   FROM farm_v2_terrace.tian_mark_effects e JOIN farm_v2_terrace.tian_gong_catalog items ON e.id=items.id,
   farm_v2_terrace.clock_at(p_at) c
   WHERE e.actor_id=p_actor AND e.team_id=p_team AND e.week_key=c.week_key
     AND e.activated_at<=p_at AND e.remaining>0
  ),'[]'::jsonb)) END;
$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_mark_activate_at(uuid,uuid,uuid,text,date,timestamptz),
 farm_v2_terrace.tian_mark_adjust_at(uuid,uuid,date,timestamptz,integer),
 farm_v2_terrace.tian_mark_status_at(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
