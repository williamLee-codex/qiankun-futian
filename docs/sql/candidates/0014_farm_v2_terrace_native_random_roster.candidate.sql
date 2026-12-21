-- Candidate only: private roster evidence, not authorization to allocate a seat.
-- No deed, capacity, rank ordering, seat assignment, or friendship writes.
BEGIN;
CREATE FUNCTION farm_v2_terrace.random_roster_evidence_v1(p_actor uuid,p_week date,p_at timestamptz)
RETURNS TABLE(team_id uuid,captain_id uuid,captain_seated_at timestamptz,active_count int,free_seats int)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $evidence$
 SELECT tw.team_id,cap.occupant_id,cap.seated_at,r.active_count,r.free_seats
 FROM farm_v2_terrace.week_clock_v1(p_at) c
 JOIN farm_v2_terrace.team_weeks_v1 tw ON tw.week=c.week
 JOIN farm_v2_terrace.team_seats_v1 cap
  ON (cap.week,cap.team_id,cap.role,cap.role_ordinal)=(c.week,tw.team_id,'captain',1)
 JOIN farm_v2_terrace.random_opt_in_v1 o
  ON (o.week,o.team_id,o.captain_id,o.seated_at)=(cap.week,cap.team_id,cap.occupant_id,cap.seated_at)
 CROSS JOIN LATERAL (
  SELECT count(*) FILTER(WHERE s.occupant_id IS NOT NULL AND s.seated_at<=p_at
      AND public.farm_v2_identity_active(s.occupant_id) IS TRUE)::int active_count,
    count(*) FILTER(WHERE s.occupant_id IS NULL)::int free_seats,
    count(*) total_seats
  FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(c.week,tw.team_id)
 ) r
 WHERE isfinite(p_at) AND c.week=p_week AND NOT c.weekly_closed
  AND EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND enabled)
  AND public.farm_v2_identity_active(p_actor) IS TRUE AND public.farm_v2_identity_active(cap.occupant_id) IS TRUE
  AND o.enabled AND cap.occupant_id<>p_actor AND cap.seated_at<=p_at AND r.total_seats=50 AND r.free_seats>0
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s
    WHERE (s.week,s.team_id,s.occupant_id)=(c.week,tw.team_id,p_actor))
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j
    WHERE (j.week,j.team_id,j.actor_id)=(c.week,tw.team_id,p_actor))
  AND NOT EXISTS(SELECT FROM public.platform_friendships f
    WHERE (f.user_a_id,f.user_b_id,f.status)=(least(p_actor,cap.occupant_id),greatest(p_actor,cap.occupant_id),'blocked'));
$evidence$;
-- Even runtime must not call a snapshot as an allocation decision. A later
-- fully authorized allocator must recheck every condition under native locks.
REVOKE ALL ON FUNCTION farm_v2_terrace.random_roster_evidence_v1(uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
