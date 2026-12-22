-- Private scheduled-only paid-qualification source. Does not admit a daily job,
-- debit watermarks, manufacture a manual Core permit, or modify user state.
BEGIN;
CREATE FUNCTION farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date,p_seated_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $paid$
DECLARE c record; q bigint; atime timestamptz;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
 OR p_seated_at IS NULL OR NOT isfinite(p_seated_at) THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- Same team/seat ordering as set_native_auto_hunt_opt_in_v1. A concurrent
 -- opt-out finishes first or waits; its next transaction sees the change.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id,seated_at)=(p_week,p_team,p_actor,p_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','disabled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_team_opt_in_v1
 WHERE (week,team_id,actor_id,seated_at)=(p_week,p_team,p_actor,p_seated_at) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 -- Core paid writers may take their actor lock in the opposite order. Never
 -- wait while holding the team lock; a busy key is a clean retry boundary.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('farm-v2-paid:'||p_actor::text,0))
 THEN RETURN jsonb_build_object('status','paid_authority_busy'); END IF;
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week IS DISTINCT FROM p_week OR c.day IS DISTINCT FROM p_day OR c.weekly_closed OR p_seated_at>atime
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF public.farm_v2_identity_active(p_actor) IS DISTINCT FROM true
 OR NOT EXISTS(SELECT FROM core.users u WHERE u.auth_user_id=p_actor AND u.status='active' AND u.deleted_at IS NULL)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 q:=public.farm_v2_effective_paid_crystals(p_actor);
 IF q IS NULL OR q NOT BETWEEN 0 AND 2147483647 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 RETURN jsonb_build_object('status','ok','qualification',q);
END $paid$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_scheduled_auto_paid_qualification_v1(uuid,uuid,date,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
