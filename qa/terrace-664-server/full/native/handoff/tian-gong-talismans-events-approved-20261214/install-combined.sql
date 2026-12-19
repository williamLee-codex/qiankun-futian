-- The exact event overlay is appended before COMMIT by build-install.py.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
    OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR to_regprocedure('farm_v2_terrace.tian_gong_debit_proof_at(uuid,uuid,uuid,text,timestamptz)') IS NULL
    OR to_regprocedure('farm_v2_terrace.tian_gong_native_bag_apply()') IS NULL
    OR to_regclass('farm_v2_terrace.event_interactions') IS NULL
    OR to_regprocedure('farm_v2_terrace.event_apply_at(uuid,uuid,uuid,text,text,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_TIAN_EVENT_ISOLATED_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.tian_event_effects (
 actor_id uuid NOT NULL,activation_id uuid NOT NULL,team_id uuid NOT NULL,week_key date NOT NULL,
 id text NOT NULL CHECK(id IN ('T11','T12')),remaining smallint NOT NULL CHECK(remaining IN(0,1)),
 activated_at timestamptz NOT NULL CHECK(isfinite(activated_at)),
 consumed_request uuid,receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(actor_id,activation_id),
 FOREIGN KEY(actor_id,activation_id) REFERENCES farm_v2_terrace.tian_gong_usage(actor_id,request_id),
 FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members(team_id,week_key,actor_id),
 FOREIGN KEY(team_id,actor_id,consumed_request) REFERENCES farm_v2_terrace.event_interactions(team_id,actor_id,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK ((remaining=0)=(consumed_request IS NOT NULL))
);
CREATE UNIQUE INDEX tian_event_one_pending_scope ON farm_v2_terrace.tian_event_effects(team_id,week_key,actor_id) WHERE remaining>0;
CREATE UNIQUE INDEX tian_event_consumer ON farm_v2_terrace.tian_event_effects(team_id,actor_id,consumed_request) WHERE consumed_request IS NOT NULL;
ALTER TABLE farm_v2_terrace.tian_event_effects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.tian_event_effects FROM PUBLIC,anon,authenticated;

-- 4200 equally likely integer tickets are divisible by 2*30 and 2*35.
-- Preserve the existing relative positive tiers, replacing (not stacking) the total chance.
CREATE FUNCTION farm_v2_terrace.tian_event_ticket_tier(p_ticket integer,p_id text,p_wheel boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE n int; scale int; i int; c int:=0; weights integer[]; tiers text[]:=ARRAY['initial','resonance','manifest','descent'];
BEGIN
 IF p_ticket NOT BETWEEN 0 AND 4199 OR p_id NOT IN ('T11','T12') THEN RAISE EXCEPTION 'INVALID_TIAN_EVENT_TICKET'; END IF;
 IF p_id='T11' AND p_ticket<2100 THEN RETURN 'none'; END IF;
 n:=CASE WHEN p_id='T11' THEN 2100 ELSE 4200 END;
 weights:=CASE WHEN p_wheel THEN ARRAY[18,9,5,3] ELSE ARRAY[16,8,4,2] END;
 scale:=n/(CASE WHEN p_wheel THEN 35 ELSE 30 END);
 FOR i IN 1..4 LOOP
   c:=c+weights[i]*scale;
   IF p_ticket-(4200-n)<c THEN RETURN tiers[i]; END IF;
 END LOOP;
 RAISE EXCEPTION 'INVALID_TIAN_EVENT_TOTAL';
END $$;
CREATE FUNCTION farm_v2_terrace.tian_event_activate_at(
 p_actor uuid,p_request uuid,p_team uuid,p_id text,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; old_effect farm_v2_terrace.tian_event_effects%ROWTYPE; active_id text; answer jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_id IS NULL OR p_id NOT IN('T11','T12')
   OR p_week IS NULL OR NOT isfinite(p_week) OR p_at IS NULL OR NOT isfinite(p_at)
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF c.week_key<>p_week THEN RETURN jsonb_build_object('status','stale_week'); END IF;
 IF NOT c.opens THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=p_week AND sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO old_effect FROM farm_v2_terrace.tian_event_effects WHERE actor_id=p_actor AND activation_id=p_request;
 IF FOUND THEN
   IF old_effect.team_id=p_team AND old_effect.week_key=p_week AND old_effect.id=p_id THEN RETURN old_effect.receipt; END IF;
   RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 PERFORM 1 FROM farm_v2_terrace.members WHERE team_id=p_team AND week_key=p_week
   AND actor_id=p_actor AND active AND joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 SELECT id INTO active_id FROM farm_v2_terrace.tian_event_effects
 WHERE team_id=p_team AND week_key=p_week AND actor_id=p_actor AND remaining>0 FOR UPDATE;
 IF FOUND THEN RETURN jsonb_build_object('status',CASE WHEN active_id=p_id THEN 'active' ELSE 'interaction_unconfirmed' END); END IF;
 answer:=farm_v2_terrace.tian_gong_debit_proof_at(p_actor,p_request,p_team,p_id,p_at);
 IF answer->>'status'<>'ok' THEN RETURN answer; END IF;
 IF answer->>'native_bag_connected' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'TIAN_EVENT_NATIVE_BAG_REQUIRED'; END IF;
 answer:=answer||jsonb_build_object('remaining',1,'effects_enabled',true,'scope','isolated_proof');
 INSERT INTO farm_v2_terrace.tian_event_effects VALUES(p_actor,p_request,p_team,p_week,p_id,1,p_at,NULL,answer);
 RETURN answer;
END $$;
-- Only called from the native interaction success branch after actor/quota/timing checks.
CREATE FUNCTION farm_v2_terrace.tian_event_consume_at(
 p_actor uuid,p_team uuid,p_week date,p_request uuid,p_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE e farm_v2_terrace.tian_event_effects%ROWTYPE;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_EVENT_AUTHORITY_UNAVAILABLE'; END IF;
 SELECT * INTO e FROM farm_v2_terrace.tian_event_effects WHERE actor_id=p_actor AND team_id=p_team
 AND week_key=p_week AND activated_at<=p_at AND remaining>0 FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE farm_v2_terrace.tian_event_effects SET remaining=0,consumed_request=p_request
 WHERE actor_id=p_actor AND activation_id=e.activation_id;
 RETURN e.id;
END $$;
CREATE FUNCTION farm_v2_terrace.tian_event_status_at(p_actor uuid,p_team uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN NOT farm_v2_terrace.tian_gong_isolated() OR NOT isfinite(p_at)
  THEN jsonb_build_object('status','isolation_required')
  WHEN NOT EXISTS(SELECT 1 FROM farm_v2_terrace.members m,farm_v2_terrace.clock_at(p_at) c
   WHERE m.actor_id=p_actor AND m.team_id=p_team AND m.week_key=c.week_key AND m.active AND m.joined_at<=p_at AND c.opens)
  THEN jsonb_build_object('status','not_available')
  ELSE jsonb_build_object('status','ok','effects',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',item.label,'remaining',e.remaining) ORDER BY e.id)
   FROM farm_v2_terrace.tian_event_effects e JOIN farm_v2_terrace.tian_gong_catalog item ON e.id=item.id,
    farm_v2_terrace.clock_at(p_at) c WHERE e.actor_id=p_actor AND e.team_id=p_team AND e.week_key=c.week_key
     AND e.activated_at<=p_at AND e.remaining>0),'[]'::jsonb)) END;
$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_event_activate_at(uuid,uuid,uuid,text,date,timestamptz),
 farm_v2_terrace.tian_event_ticket_tier(integer,text,boolean),farm_v2_terrace.tian_event_consume_at(uuid,uuid,date,uuid,timestamptz),
 farm_v2_terrace.tian_event_status_at(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION farm_v2_terrace.event_apply_at(p_team uuid,p_actor uuid,p_request uuid,p_ambient text,p_source text,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 c record; gate text; previous farm_v2_terrace.event_interactions%ROWTYPE;
 per_team int; all_teams int; snapshot jsonb; wheel_state jsonb; wheel boolean; tier text; answer jsonb; talisman_id text;
BEGIN
 IF NOT farm_v2_terrace.event_isolation_enabled() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR
 (farm_v2_terrace.event_allowed_ambient(p_ambient) IS DISTINCT FROM true) OR p_source IS NULL OR p_source NOT IN('manual','auto')
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 gate:=farm_v2_terrace.event_lock_at(p_team,p_actor,c.week_key,c.day_key,p_at);
 IF gate<>'ok' THEN RETURN jsonb_build_object('status',gate); END IF;
 SELECT * INTO previous FROM farm_v2_terrace.event_interactions
  WHERE team_id=p_team AND actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF previous.ambient_id=p_ambient AND previous.source=p_source THEN RETURN previous.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 SELECT count(*) FILTER (WHERE team_id=p_team),count(*) INTO per_team,all_teams
 FROM farm_v2_terrace.event_interactions WHERE actor_id=p_actor AND week_key=c.week_key AND day_key=c.day_key;
 IF per_team>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 IF all_teams>=9 THEN RETURN jsonb_build_object('status','daily_all_teams_limit'); END IF;

 -- Serialize with treasure edits; no client-supplied probability or equipped flag.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 snapshot:=farm_v2_terrace.treasure_snapshot_at(p_actor,p_at);
 wheel_state:=snapshot#>'{effects,dao_wheel}';
 IF snapshot->>'status' IS DISTINCT FROM 'ok' OR jsonb_typeof(wheel_state) IS DISTINCT FROM 'boolean'
   THEN RETURN jsonb_build_object('status','treasure_unavailable'); END IF;
 wheel:=(wheel_state='true'::jsonb);
 talisman_id:=farm_v2_terrace.tian_event_consume_at(p_actor,p_team,c.week_key,p_request,p_at);
 IF talisman_id IS NULL THEN
   tier:=farm_v2_terrace.event_tier_for_ticket(floor(random()*100)::int,wheel);
 ELSE
   tier:=farm_v2_terrace.tian_event_ticket_tier(floor(random()*4200)::int,talisman_id,wheel);
 END IF;
 answer:=jsonb_build_object('status',CASE WHEN tier='none' THEN 'none' ELSE 'pending' END,'tier',tier,
  'ambient_id',p_ambient,'remaining',least(2-per_team,8-all_teams),'day_key',c.day_key,'week_key',c.week_key);
 IF talisman_id IS NOT NULL THEN answer:=answer||jsonb_build_object('talisman_id',talisman_id); END IF;
 INSERT INTO farm_v2_terrace.event_interactions(team_id,week_key,actor_id,day_key,request_id,ambient_id,source,tier,wheel_applied,occurred_at,receipt)
 VALUES(p_team,c.week_key,p_actor,c.day_key,p_request,p_ambient,p_source,tier,wheel,p_at,answer);
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.event_apply_at(uuid,uuid,uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
