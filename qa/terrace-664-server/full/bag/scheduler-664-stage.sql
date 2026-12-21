BEGIN;
DO $$ BEGIN
 IF NOT terrace_spirit_qa.isolated()
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR to_regprocedure('terrace_tap_qa.write_664_staged(uuid,uuid,uuid,integer,integer,text,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_664_SCHEDULER_QA_ONLY'; END IF;
END $$;
CREATE ROLE terrace_664_scheduler_stage NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE FUNCTION terrace_tap_qa.scheduler_664_at(p_team uuid,p_registration_actor uuid,p_expected_day date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; phase int; a uuid; prior farm_v2_terrace.auto_hit_runs%ROWTYPE;
 remaining int; i int; initial_remaining int; hits jsonb:='[]'; r jsonb; stop text;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_registration_actor IS NULL OR p_expected_day IS NULL OR NOT isfinite(p_expected_day)
 OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO STRICT c FROM farm_v2_terrace.clock_at(p_at);
 IF c.opens IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF c.day_key IS DISTINCT FROM p_expected_day THEN RETURN jsonb_build_object('status','stale_day'); END IF;
 SELECT w.layer INTO phase FROM farm_v2_terrace.week_runs w WHERE w.team_id=p_team AND w.week_key=c.week_key AND w.sealed FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_active_layout'); END IF;
 IF NOT EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week q WHERE (q.team_id,q.week_key)=(p_team,c.week_key))
 THEN RETURN jsonb_build_object('status','mode_unavailable'); END IF;
 PERFORM FROM farm_v2_terrace.members m WHERE (m.team_id,m.week_key,m.actor_id)=(p_team,c.week_key,p_registration_actor)
 AND m.active AND m.joined_at<=p_at FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 SELECT * INTO prior FROM farm_v2_terrace.auto_hit_runs q
 WHERE (q.team_id,q.week_key,q.actor_id,q.day_key)=(p_team,c.week_key,p_registration_actor,c.day_key);
 IF FOUND THEN
   IF prior.ordered_plan IS DISTINCT FROM '[]'::jsonb OR prior.receipt->>'engine' IS DISTINCT FROM 'authoritative_664_stage'
   THEN RETURN jsonb_build_object('status','legacy_run_conflict'); END IF;
   RETURN prior.receipt;
 END IF;

 PERFORM FROM farm_v2_terrace.auto_hit_entitlement e WHERE e.actor_id=p_registration_actor AND e.granted_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_entitled'); END IF;
 SELECT x.actor_id INTO a FROM farm_v2_terrace.auto_hit_opt_in x
 WHERE (x.team_id,x.actor_id)=(p_team,p_registration_actor) AND x.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_enabled'); END IF;
 SELECT 3-coalesce(d.stamp_hits,0) INTO initial_remaining
 FROM farm_v2_terrace.law_seats s LEFT JOIN farm_v2_terrace.law_seat_day d
 ON (d.team_id,d.week_key,d.seat_no,d.day_key)=(s.team_id,s.week_key,s.seat_no,c.day_key)
 WHERE (s.team_id,s.week_key,s.occupant)=(p_team,c.week_key,a) AND s.occupied_at<=p_at;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','seat_unavailable'); END IF;
 remaining:=initial_remaining;
 IF remaining>0 AND phase=13 THEN RETURN jsonb_build_object('status','buzhou_unavailable'); END IF;
 WHILE remaining>0 LOOP
   SELECT w.layer INTO STRICT phase FROM farm_v2_terrace.week_runs w WHERE (w.team_id,w.week_key)=(p_team,c.week_key);
   IF phase=13 THEN stop:='buzhou_unavailable'; EXIT; END IF;
   r:=terrace_tap_qa.write_664_staged(p_team,a,gen_random_uuid(),phase,NULL,'auto',p_at);
   IF r->>'status' IS DISTINCT FROM 'ok' THEN
     -- Only an explicit lower-engine outcome may stop a batch; no fallback or hidden partial run.
     IF jsonb_array_length(hits)=0 THEN RETURN r; END IF;
     RAISE EXCEPTION USING ERRCODE='P664A',MESSAGE='TERRACE_664_SCHEDULER_LATE_REJECTION',DETAIL=coalesce(r->>'status','unknown');
   END IF;
   hits:=hits||jsonb_build_array(r);
   remaining:=(r->>'stamp_remaining')::int;
   IF remaining IS NULL OR remaining<>initial_remaining-jsonb_array_length(hits) THEN
     RAISE EXCEPTION 'TERRACE_664_SCHEDULER_SEAT_RECEIPT_MISMATCH';
   END IF;
 END LOOP;
 IF initial_remaining=0 THEN stop:='daily_limit'; END IF;
 r:=jsonb_build_object('status','ok','engine','authoritative_664_stage','week_key',c.week_key,'day_key',c.day_key,
    'attempts',jsonb_array_length(hits),'applied',jsonb_array_length(hits),'initial_remaining',initial_remaining,'hits',hits,'stop_reason',stop);
 INSERT INTO farm_v2_terrace.auto_hit_runs(team_id,week_key,actor_id,day_key,ordered_plan,receipt,ran_at)
 VALUES (p_team,c.week_key,a,c.day_key,'[]'::jsonb,r,p_at);
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.scheduler_664_at(uuid,uuid,date,timestamptz) FROM PUBLIC,anon,authenticated,terrace_664_scheduler_stage;
-- Runner identifies the existing persisted opt-in via its composite key.
-- Timestamp is server-side only and callers cannot provide an attack plan.
CREATE FUNCTION terrace_tap_qa.scheduler_664(p_team uuid,p_registration_actor uuid,p_expected_day date)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT terrace_tap_qa.scheduler_664_at(p_team,p_registration_actor,p_expected_day,statement_timestamp())
$$;
REVOKE ALL ON FUNCTION terrace_tap_qa.scheduler_664(uuid,uuid,date) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA terrace_tap_qa TO terrace_664_scheduler_stage;
GRANT EXECUTE ON FUNCTION terrace_tap_qa.scheduler_664(uuid,uuid,date) TO terrace_664_scheduler_stage;
COMMIT;
