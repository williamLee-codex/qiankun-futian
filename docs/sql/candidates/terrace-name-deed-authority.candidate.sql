-- Candidate ledger only; no issuance, import, backfill, price write, or HTTP.
BEGIN;
CREATE TABLE farm_v2_terrace.name_deed_ownership_v1 (
 owner_id uuid PRIMARY KEY,
 name_key text NOT NULL UNIQUE CHECK(length(name_key) BETWEEN 1 AND 120),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120 AND display_name !~ '[[:cntrl:]]'),
 purchase_receipt_id uuid NOT NULL UNIQUE,
 awarded_at timestamptz NOT NULL CHECK(isfinite(awarded_at)),
 UNIQUE(owner_id,name_key)
);
CREATE TABLE farm_v2_terrace.name_deed_week_assignment_v1 (
 week date NOT NULL,team_id uuid NOT NULL,owner_id uuid NOT NULL,name_key text NOT NULL,
 captain_seated_at timestamptz NOT NULL CHECK(isfinite(captain_seated_at)),
 assigned_at timestamptz NOT NULL CHECK(isfinite(assigned_at) AND assigned_at>=captain_seated_at),
 PRIMARY KEY(week,team_id),UNIQUE(week,owner_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(owner_id,name_key) REFERENCES farm_v2_terrace.name_deed_ownership_v1(owner_id,name_key)
);
ALTER TABLE farm_v2_terrace.name_deed_ownership_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.name_deed_week_assignment_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.name_deed_ownership_v1,farm_v2_terrace.name_deed_week_assignment_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER name_deed_ownership_immutable_v1
 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.name_deed_ownership_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

-- Only owner-internal reads. Later verified purchase orchestration must prove
-- at least three distinct qualified same-team/same-name podium weeks and bind the 99-crystal
-- receipt before this ledger can be populated; no owner-facing write is granted.
CREATE FUNCTION farm_v2_terrace.read_current_name_deed_v1(p_team uuid,p_week date,p_at timestamptz)
RETURNS TABLE(owner_id uuid,name_key text,display_name text,captain_seated_at timestamptz)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $read$
 SELECT d.owner_id,d.name_key,d.display_name,a.captain_seated_at
 FROM farm_v2_terrace.name_deed_week_assignment_v1 a
 JOIN farm_v2_terrace.name_deed_ownership_v1 d ON (d.owner_id,d.name_key)=(a.owner_id,a.name_key)
 JOIN farm_v2_terrace.team_seats_v1 s
  ON (s.week,s.team_id,s.occupant_id,s.seated_at,s.role,s.role_ordinal)=
     (a.week,a.team_id,a.owner_id,a.captain_seated_at,'captain',1)
 JOIN farm_v2_terrace.week_clock_v1(p_at) c ON c.week=a.week AND NOT c.weekly_closed
 WHERE isfinite(p_at) AND (a.week,a.team_id)=(p_week,p_team) AND d.awarded_at<=a.assigned_at
  AND a.assigned_at<=p_at AND public.farm_v2_identity_active(d.owner_id) IS TRUE
$read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
