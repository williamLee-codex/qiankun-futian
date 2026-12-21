DO $proof$
BEGIN
 IF EXISTS (SELECT 1 FROM (VALUES
 ('2026-12-14 04:59:59+08'::timestamptz,'2026-12-13'::date,'2026-12-13 05:00+08'::timestamptz,true),
 ('2026-12-14 05:00:00+08','2026-12-14','2026-12-14 08:00+08',false),
 ('2026-12-14 07:59:59+08','2026-12-14','2026-12-14 08:00+08',false),
 ('2026-12-14 08:00:00+08','2026-12-14','2026-12-14 08:00+08',true),
 ('2026-12-15 04:59:59+08','2026-12-14','2026-12-14 08:00+08',true),
 ('2026-12-15 05:00:00+08','2026-12-15','2026-12-15 05:00+08',true),
 ('2026-12-20 05:00:00+08','2026-12-20','2026-12-20 05:00+08',true)
 ) AS x(at,day,due,reached)
 LEFT JOIN LATERAL farm_v2_terrace.auto_hunt_daily_clock_v1(x.at) c ON true
 WHERE (c.day,c.scheduled_at,c.reached) IS DISTINCT FROM (x.day,x.due,x.reached))
 THEN RAISE EXCEPTION 'wrong canonical Taipei clock'; END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.auto_hunt_daily_clock_v1('infinity')) THEN
 RAISE EXCEPTION 'non-finite server time produced a day'; END IF;
 IF has_function_privilege('farm_v2_runtime','farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz)','execute')
 THEN RAISE EXCEPTION 'unexpected runtime execute'; END IF;
END $proof$;
