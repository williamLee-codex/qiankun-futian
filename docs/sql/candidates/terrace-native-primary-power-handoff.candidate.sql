-- Owner-only transaction bridge: app derives base from locked state using existing
-- Core authority. Never call with an HTTP-provided base or expose this to runtime.
BEGIN;
CREATE TABLE farm_v2_terrace.primary_power_handoff_v1(
 actor_id uuid NOT NULL, request_key text NOT NULL, operation_id uuid NOT NULL UNIQUE
  REFERENCES public.farm_v2_authorization_attempt(id),
 team_id uuid NOT NULL, week date NOT NULL, layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 slot smallint NOT NULL CHECK(slot>=0), authority_at timestamptz NOT NULL CHECK(isfinite(authority_at)),
 tx xid8 NOT NULL, base_strike smallint NOT NULL CHECK(base_strike BETWEEN 30 AND 157),
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE farm_v2_terrace.primary_power_handoff_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.primary_power_handoff_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.stage_primary_power_v1(
 p_actor uuid,p_key text,p_operation uuid,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_at timestamptz,p_base smallint
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $bridge$
BEGIN
 PERFORM 1 FROM public.farm_v2_authorization_attempt
 WHERE id=p_operation AND user_id=p_actor::text AND request_id=p_key AND action='POST:/farm/v2/terrace/grid/tap' AND state='OPEN' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_POWER_ATTEMPT_UNVERIFIED'; END IF;
 PERFORM 1 FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM farm_v2_terrace.live_clock_v1(p_at) c WHERE c.week=p_week AND NOT c.weekly_closed)
 THEN RAISE EXCEPTION 'TERRACE_POWER_SCOPE_UNVERIFIED'; END IF;
 -- Bind the audited owner-produced base to exactly one uncommitted tap. Even an
 -- unconsumed staging attempt cannot commit without the canonical receipt.
 INSERT INTO farm_v2_terrace.primary_power_handoff_v1
 VALUES(p_actor,p_key,p_operation,p_team,p_week,p_layer,p_slot,p_at,pg_current_xact_id(),p_base);
END $bridge$;

CREATE FUNCTION farm_v2_terrace.read_primary_power_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_at timestamptz
) RETURNS smallint LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $read$
 SELECT h.base_strike FROM farm_v2_terrace.primary_power_handoff_v1 h
 JOIN public.farm_v2_authorization_attempt a ON a.id=h.operation_id
 WHERE (h.actor_id,h.request_key,h.team_id,h.week,h.layer,h.slot,h.authority_at)=
       (p_actor,p_key,p_team,p_week,p_layer,p_slot,p_at)
 AND h.tx=pg_current_xact_id_if_assigned()
 AND a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/tap' AND a.state='OPEN'
$read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.stage_primary_power_v1(uuid,text,uuid,uuid,date,smallint,smallint,timestamptz,smallint),
 farm_v2_terrace.read_primary_power_v1(uuid,text,uuid,date,smallint,smallint,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
