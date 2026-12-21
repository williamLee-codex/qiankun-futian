-- Isolated scheduler admission only. Never settle a strike or provision entitlement.
BEGIN;
CREATE TABLE farm_v2_terrace.auto_hunt_daily_job_qa_v1 (
 week date NOT NULL, day date NOT NULL, team_id uuid NOT NULL, actor_id uuid NOT NULL,
 admitted_at timestamptz NOT NULL,
 PRIMARY KEY (week,day,team_id,actor_id),
 FOREIGN KEY (week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 CHECK (day >= week AND day < week+7)
);
ALTER TABLE farm_v2_terrace.auto_hunt_daily_job_qa_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.auto_hunt_daily_job_qa_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date,p_layer smallint,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $body$
DECLARE target jsonb; c record; existing timestamptz;
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 THEN RETURN jsonb_build_object('status','disabled'); END IF;
 IF p_day IS NULL OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_scope'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.day IS DISTINCT FROM p_day OR c.week IS DISTINCT FROM p_week
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 IF c.weekly_closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 -- Team first; no scheduler receipt lock can invert the canonical team/seat lock order.
 PERFORM 1 FROM farm_v2_terrace.team_weeks_v1 WHERE week=p_week AND team_id=p_team FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM 1 FROM farm_v2_terrace.team_seats_v1 WHERE week=p_week AND team_id=p_team
   AND occupant_id=p_actor AND seated_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT admitted_at INTO existing FROM farm_v2_terrace.auto_hunt_daily_job_qa_v1
 WHERE (week,day,team_id,actor_id)=(p_week,p_day,p_team,p_actor);
 IF FOUND THEN RETURN jsonb_build_object('status','already_admitted','admittedAt',existing); END IF;
 target:=farm_v2_terrace.lock_private_tap_v1(p_actor,p_team,p_week,p_layer,NULL,true,p_at);
 IF target->>'status' IS DISTINCT FROM 'ok' THEN RETURN target; END IF;
 INSERT INTO farm_v2_terrace.auto_hunt_daily_job_qa_v1 VALUES(p_week,p_day,p_team,p_actor,p_at);
 RETURN jsonb_build_object('status','admitted_not_executed','admittedAt',p_at);
END
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.admit_auto_hunt_daily_job_qa_v1(uuid,uuid,date,date,smallint,timestamptz) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
