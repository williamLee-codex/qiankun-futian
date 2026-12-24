DO $check$ BEGIN
  IF (SELECT array_agg(min_units ORDER BY place) FROM farm_v2_rank.leaderboard(1,'merit')) IS DISTINCT FROM ARRAY[1500,1400,1300,1250,1200,1150,1100,1000,950,900]::bigint[] THEN RAISE EXCEPTION 'RED: week merit seat thresholds differ'; END IF;
  IF (SELECT array_agg(min_units ORDER BY place) FROM farm_v2_rank.leaderboard(2,'merit')) IS DISTINCT FROM ARRAY[9000,8400,7800,7500,7200,6900,6600,6000,5700,5400]::bigint[] THEN RAISE EXCEPTION 'season merit seat thresholds differ'; END IF;
  IF (SELECT array_agg(place ORDER BY place) FROM farm_v2_rank.leaderboard(1,'merit') WHERE member_id IS NOT NULL) IS DISTINCT FROM ARRAY[1,2,4,10] THEN RAISE EXCEPTION 'vacancy / best eligible seat violation'; END IF;
  IF (SELECT score_units FROM farm_v2_rank.leaderboard(1,'merit') WHERE place=1) IS DISTINCT FROM 1600::numeric OR (SELECT member_id FROM farm_v2_rank.leaderboard(1,'merit') WHERE place=1) IS DISTINCT FROM '00000000-0000-0000-0000-000000000001'::uuid THEN RAISE EXCEPTION 'actual-source 600+1000 total or tie order violation'; END IF;
  IF (SELECT count(*) FROM farm_v2_rank.leaderboard(1,'merit') WHERE member_id='00000000-0000-0000-0000-000000000004')<>0 THEN RAISE EXCEPTION 'test eligibility expanded'; END IF;
  IF (SELECT count(*) FROM farm_v2_rank.leaderboard(2,'merit') WHERE member_id IS NOT NULL)<>0 THEN RAISE EXCEPTION 'season under-threshold vacancy wrong'; END IF;
  IF (SELECT array_agg(min_units ORDER BY place) FROM farm_v2_rank.leaderboard(1,'social')) IS DISTINCT FROM ARRAY[2000,1800,1600,1500,1400,1300,1200,1100,1000,900]::bigint[] THEN RAISE EXCEPTION 'social threshold changed'; END IF;
  IF (SELECT count(*) FROM farm_v2_rank.leaderboard(2,'social'))<>20 THEN RAISE EXCEPTION 'other season place count changed'; END IF;
  IF (SELECT min_units FROM farm_v2_rank.leaderboard(3,'merit') WHERE place=1)<>500 OR (SELECT score_units FROM farm_v2_rank.leaderboard(3,'merit') WHERE place=1)<>600 THEN RAISE EXCEPTION 'historical frozen result modified'; END IF;
END $check$;
SELECT 'PASS: week/season thresholds, tie, vacancy, eligibility, other boards and frozen history' AS result;
