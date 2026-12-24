DO $check$ BEGIN
IF (SELECT coalesce(sum(points),0) FROM farm_v2_rank.score_events WHERE board='merit')<>1600 THEN RAISE EXCEPTION 'RED: canonical 600+1000 missing immediately'; END IF;
IF (SELECT coalesce(sum(points),0) FROM farm_v2_rank.score_events WHERE board='aura')<>24 THEN RAISE EXCEPTION 'native aura missing'; END IF;
IF (SELECT count(*) FROM farm_v2_rank.period_events)<>8 THEN RAISE EXCEPTION 'wrong week/season original event linking'; END IF;
END $check$;
