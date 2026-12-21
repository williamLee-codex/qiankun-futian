-- Adapter only: existing canonical writer owns damage, marks, prizes, and the shared quota.
-- Do not install until the exact writer and its authoritative effect resolver are installed.
BEGIN;
DO $require$
BEGIN
 IF to_regprocedure('farm_v2_terrace.commit_private_primary_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamp with time zone)') IS NULL
 OR to_regprocedure('farm_v2_terrace.auto_hunt_daily_clock_v1(timestamptz)') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_team_opt_in_v1') IS NULL
 OR to_regclass('farm_v2_terrace.auto_hunt_entitlement_v1') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_SHARED_PRIMARY_AUTHORITY_REQUIRED'; END IF;
END $require$;

CREATE TABLE farm_v2_terrace.manual_primary_control_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.manual_primary_control_v1(singleton) VALUES(true);
CREATE TABLE farm_v2_terrace.auto_hunt_native_tap_batches_v1 (
 week date NOT NULL,day date NOT NULL,team_id uuid NOT NULL,actor_id uuid NOT NULL,
 receipts jsonb NOT NULL CHECK(jsonb_typeof(receipts)='array'),
 PRIMARY KEY(week,day,team_id,actor_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.manual_primary_control_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.auto_hunt_native_tap_batches_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.manual_primary_control_v1,farm_v2_terrace.auto_hunt_native_tap_batches_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $manual$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL
 OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_request LIKE 'auto-hunt:v1:%'
 OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_slot IS NULL OR p_slot<0
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/grid/tap','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 RETURN farm_v2_terrace.commit_private_primary_tap_v1(p_actor,p_request,p_team,p_week,p_layer,p_slot,false);
END $manual$;

-- Private TAP portion of one paid run. The native interaction phase (if any)
-- must be settled by the caller in this same transaction before a run is
-- acknowledged. No runtime EXECUTE or deployment/cron registration.
CREATE FUNCTION farm_v2_terrace.commit_paid_auto_tap_batch_v1(
 p_actor uuid,p_team uuid,p_week date,p_day date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $auto$
DECLARE d record; seat record; prior jsonb; hits jsonb:='[]'; out jsonb; layer_ smallint; left_ integer; i integer;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_day IS NULL
 OR NOT isfinite(p_week) OR NOT isfinite(p_day) OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 -- Team serialization covers runs and player opt-out before any debit.
 -- Manual callers cannot use the private automatic receipt key prefix.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 SELECT receipts INTO prior FROM farm_v2_terrace.auto_hunt_native_tap_batches_v1
 WHERE (week,day,team_id,actor_id)=(p_week,p_day,p_team,p_actor);
 IF FOUND THEN RETURN jsonb_build_object('status','replayed','receipts',prior); END IF;
 SELECT * INTO d FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp());
 IF (d.week,d.day) IS DISTINCT FROM (p_week,p_day) OR d.reached IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','not_due'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','disabled'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 SELECT seat_no,seated_at INTO seat FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 PERFORM FROM farm_v2_terrace.auto_hunt_team_opt_in_v1 o WHERE
 (o.week,o.team_id,o.actor_id,o.seated_at)=(p_week,p_team,p_actor,seat.seated_at) AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 SELECT 3-coalesce((SELECT mark_taps FROM farm_v2_terrace.live_seat_day_v1
  WHERE (week,team_id,seat_no,day)=(p_week,p_team,seat.seat_no,p_day)),0) INTO left_;
 IF left_ NOT BETWEEN 0 AND 3 THEN RAISE EXCEPTION 'TERRACE_AUTO_CANONICAL_QUOTA_INVALID'; END IF;
 FOR i IN 1..left_ LOOP
  SELECT min(layer_no) INTO layer_ FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id)=(p_week,p_team) AND barrier>0 AND layer_no BETWEEN 1 AND 12;
  EXIT WHEN layer_ IS NULL;
  SELECT * INTO d FROM farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp());
  IF (d.week,d.day) IS DISTINCT FROM (p_week,p_day) OR d.reached IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'TERRACE_AUTO_CLOCK_CHANGED'; END IF;
  out:=farm_v2_terrace.commit_private_primary_tap_v1(p_actor,
    format('auto-hunt:v1:%s:%s:%s',p_team,to_char(p_day,'YYYY-MM-DD'),i),
    p_team,p_week,layer_,NULL,true);
  IF out->>'status' IS DISTINCT FROM 'ok' OR out->>'kind' IS DISTINCT FROM 'mark' OR NOT EXISTS (
    SELECT FROM farm_v2_terrace.live_seat_day_v1 q WHERE
    (q.week,q.team_id,q.seat_no,q.day,q.mark_taps)=(p_week,p_team,seat.seat_no,p_day,3-left_+i)
  ) THEN RAISE EXCEPTION 'TERRACE_AUTO_PRIMARY_UNCONFIRMED'; END IF;
  hits:=hits||jsonb_build_array(out);
 END LOOP;
 INSERT INTO farm_v2_terrace.auto_hunt_native_tap_batches_v1 VALUES(p_week,p_day,p_team,p_actor,hits);
 RETURN jsonb_build_object('status','taps_settled','receipts',hits);
END $auto$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_primary_manual_attempt_v1(uuid,uuid,text,uuid,date,smallint,smallint),
 farm_v2_terrace.commit_paid_auto_tap_batch_v1(uuid,uuid,date,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
