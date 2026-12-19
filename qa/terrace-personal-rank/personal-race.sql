DO $race$
DECLARE t uuid:='03140000-0000-4000-8000-000000000004'; w date:='2027-07-12';
BEGIN
 INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes) VALUES(t,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);
 PERFORM terrace_spirit_qa.register_664(t,w);
 INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
 SELECT t,w,m.layer,i,CASE WHEN i<=m.soil THEN 'soil' WHEN i<=m.soil+m.root THEN 'root' ELSE 'rock' END
 FROM terrace_spirit_qa.material_664 m CROSS JOIN LATERAL generate_series(1,m.slots) i;
 PERFORM terrace_spirit_qa.seal_import_664(t,w,terrace_tap_qa.grid_from_desktop_candidate(t,w));
 IF terrace_tap_qa.arm_ordinary_seat(t,w)->>'status'<>'ready' OR terrace_tap_qa.arm_progress_bridge(t,w)->>'status'<>'ready'
 OR farm_v2_terrace.law_settle_team_at(t,w,'2027-07-19 05:00+08')->>'status'<>'ok'
 THEN RAISE EXCEPTION 'PERSONAL_RACE_FIXTURE'; END IF;
END $race$;
