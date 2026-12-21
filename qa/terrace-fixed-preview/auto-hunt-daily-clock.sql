-- Owner-only building block. No grants, runner, writes, entitlement or retry policy.
-- This only reports the canonical day and scheduled instant. Reached is not authorization.
-- A future writer must bind its expected day to this day before claiming any receipt.
CREATE FUNCTION farm_v2_terrace.auto_hunt_daily_clock_v1(p_at timestamptz)
RETURNS TABLE(week date, day date, scheduled_at timestamptz, reached boolean)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $clock$
 SELECT c.week,c.day,s.at,
   NOT c.weekly_closed AND p_at >= s.at
 FROM farm_v2_terrace.live_clock_v1(CASE WHEN isfinite(p_at) THEN p_at END) c
 CROSS JOIN LATERAL (
   SELECT (c.day + CASE WHEN extract(isodow FROM c.day)=1 THEN time '08:00' ELSE time '05:00' END)
      AT TIME ZONE 'Asia/Taipei' AS at
 ) s
 WHERE isfinite(p_at);
$clock$;
REVOKE ALL ON FUNCTION farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
