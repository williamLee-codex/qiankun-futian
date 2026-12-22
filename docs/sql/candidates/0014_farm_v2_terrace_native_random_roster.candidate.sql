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
-- Exact original native identity, or a later immutable weekly snapshot
-- established by the genuine paid continuation receipt. No name inference.
CREATE FUNCTION farm_v2_terrace.native_ordinary_team_identity_exists_v1(p_week date,p_team uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $identity$
DECLARE ok boolean;
BEGIN
 IF p_week IS NULL OR p_team IS NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(p_week,p_team)) THEN RETURN true; END IF;
 IF to_regclass('farm_v2_terrace.weekly_team_identity_v1') IS NULL THEN RETURN false; END IF;
 EXECUTE 'SELECT EXISTS(SELECT FROM farm_v2_terrace.weekly_team_identity_v1 i WHERE (i.week,i.team_id)=($1,$2) AND i.name_key IS NOT NULL)' INTO ok USING p_week,p_team;
 RETURN coalesce(ok,false);
END $identity$;
REVOKE ALL ON FUNCTION farm_v2_terrace.native_ordinary_team_identity_exists_v1(date,uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Approved 2026-12-13 handoff ordering: active Name Deed teams (1–49),
-- ordinary teams (2–49), then fewest active members, random among ties.
-- The trusted caller chooses whether the separately gated Name Deed feature
-- is available. No client-supplied team/time and no friendship mutation here.
CREATE FUNCTION farm_v2_terrace.pick_native_random_candidate_v1(p_actor uuid,p_week date,p_name_deed_enabled boolean)
RETURNS TABLE(team_id uuid,captain_id uuid,captain_seated_at timestamptz,active_count int,free_seats int,is_name_deed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $pick$
DECLARE stamp timestamptz:=clock_timestamp();
BEGIN
 IF p_actor IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_name_deed_enabled IS NULL
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 OR to_regclass('farm_v2_terrace.random_recovery_v1') IS NULL THEN RETURN; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.random_recovery_v1 r WHERE r.actor_id=p_actor AND r.state NOT IN ('completed','released'))
 OR NOT EXISTS(SELECT FROM generate_series(1,3) g(lane)
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.week,j.actor_id,j.lane)=(p_week,p_actor,g.lane))
   AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(p_week,p_actor,g.lane))) THEN RETURN; END IF;
 IF to_regprocedure('farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)') IS NULL THEN
  IF p_name_deed_enabled THEN RETURN; END IF;
  RETURN QUERY SELECT r.team_id,r.captain_id,r.captain_seated_at,r.active_count,r.free_seats,false
   FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,stamp) r
   WHERE r.active_count BETWEEN 2 AND 49 AND farm_v2_terrace.native_ordinary_team_identity_exists_v1(p_week,r.team_id)
   ORDER BY r.active_count,random() LIMIT 1;
  RETURN;
 END IF;
 RETURN QUERY SELECT r.team_id,r.captain_id,r.captain_seated_at,r.active_count,r.free_seats,d.owner_id IS NOT NULL
  FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,stamp) r
  LEFT JOIN LATERAL farm_v2_terrace.read_current_name_deed_v1(r.team_id,p_week,stamp) d
   ON (d.owner_id,d.captain_seated_at)=(r.captain_id,r.captain_seated_at)
  WHERE (p_name_deed_enabled AND d.owner_id IS NOT NULL AND r.active_count BETWEEN 1 AND 49)
   OR (d.owner_id IS NULL AND r.active_count BETWEEN 2 AND 49 AND farm_v2_terrace.native_ordinary_team_identity_exists_v1(p_week,r.team_id))
  ORDER BY (d.owner_id IS NOT NULL) DESC,r.active_count,random() LIMIT 1;
END $pick$;
REVOKE ALL ON FUNCTION farm_v2_terrace.pick_native_random_candidate_v1(uuid,date,boolean)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
