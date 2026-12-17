-- Port approved T01/T02/T03 native bag and mark effects to the current locked
-- team/seat receipts. No front-end access or activation by default.
BEGIN;
CREATE TABLE farm_v2_terrace.native_mark_effects_v1 (
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 talisman text NOT NULL CHECK(talisman IN ('T01','T02','T03','T05','T11','T12')),
 remaining smallint NOT NULL CHECK(remaining BETWEEN 0 AND CASE WHEN talisman IN('T03','T11','T12') THEN 1 ELSE 3 END),
 activated_at timestamptz NOT NULL CHECK(isfinite(activated_at)),
 joined_at timestamptz NOT NULL CHECK(isfinite(joined_at) AND joined_at<=activated_at),
 PRIMARY KEY(actor_id,request_key), FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX native_marks_use_cap_v1 ON farm_v2_terrace.native_mark_effects_v1(actor_id,week,talisman);
CREATE TABLE farm_v2_terrace.native_mark_effect_uses_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE farm_v2_terrace.native_mark_effects_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.native_mark_effect_uses_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_mark_effects_v1,farm_v2_terrace.native_mark_effect_uses_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'TERRACE_MARK_EFFECT_USE_IMMUTABLE'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  WHERE (r.actor_id,r.request_key,r.week,r.team_id)=(NEW.actor_id,NEW.request_key,NEW.week,NEW.team_id)
   AND r.receipt->>'status'='ok' AND
   ((r.operation='tap' AND r.receipt->>'kind'=NEW.result->>'primaryKind') OR
     (r.operation='gonggong' AND NEW.result->>'primaryKind'='mark'))
   AND jsonb_typeof(r.receipt->'damage')='number' AND (r.receipt->>'damage')::numeric>0)
 THEN RAISE EXCEPTION 'TERRACE_MARK_EFFECT_RECEIPT_REQUIRED'; END IF;
 RETURN NULL;
END $guard$;
CREATE CONSTRAINT TRIGGER native_mark_effects_verified_after_receipt AFTER INSERT ON farm_v2_terrace.native_mark_effect_uses_v1
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1();
CREATE TRIGGER native_mark_effects_uses_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_mark_effect_uses_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1();

CREATE FUNCTION farm_v2_terrace.activate_native_mark_effect_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_id text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $activate$
DECLARE clock_row record; atime timestamptz; joined timestamptz; previous jsonb;
 params jsonb; limit_ integer; actual_layer integer; item text;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_id IS NULL OR p_id NOT IN ('T01','T02','T03','T05','T11','T12') OR (p_layer=13 AND p_id='T05')
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 params:=jsonb_build_object('id',p_id);
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO clock_row FROM farm_v2_terrace.live_clock_v1(atime);
 IF clock_row.weekly_closed OR clock_row.week IS DISTINCT FROM p_week
 THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT coalesce(min(layer_no),13) INTO actual_layer FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
 IF actual_layer<>p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_layer=13 AND NOT EXISTS(SELECT FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(p_week,p_team) AND is_open)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- The older condition allowed only one active T01/T03 at activation. Highest
 -- priority is still respected in resolve if historical effects overlap.
 IF EXISTS(SELECT FROM farm_v2_terrace.native_mark_effects_v1 e
  WHERE (e.actor_id,e.week,e.team_id,e.joined_at)=(p_actor,p_week,p_team,joined) AND e.remaining>0
  AND (e.talisman=p_id OR (e.talisman IN ('T01','T03') AND p_id IN ('T01','T03'))
     OR (e.talisman IN ('T11','T12') AND p_id IN ('T11','T12'))))
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 limit_:=CASE WHEN p_id IN('T03','T12') THEN 1 WHEN p_id IN('T05','T11') THEN 3 ELSE 5 END;
 IF (SELECT count(*) FROM farm_v2_terrace.native_mark_effects_v1
   WHERE (actor_id,week,talisman)=(p_actor,p_week,p_id))>=limit_
 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 item:='farm_tian_gong_'||lower(p_id);
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,atime)
 WHERE user_id=p_actor::text AND item_id=item AND quantity>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES (p_actor::text,item,-1,'farm_v2_terrace_mark_talisman',p_key,atime);
 INSERT INTO farm_v2_terrace.native_mark_effects_v1 VALUES
  (p_actor,p_key,p_week,p_team,p_id,CASE WHEN p_id IN('T03','T11','T12') THEN 1 ELSE 3 END,atime,joined);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params,'{"status":"ok"}');
END $activate$;

-- This is a damage-only plan, never launches a second physical tap or treasure
-- roll. Any additional damage must be applied within the caller transaction
-- to the still valid target, without choosing a different tile for overflow.
CREATE FUNCTION farm_v2_terrace.resolve_native_mark_effect_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_kind text,p_raw_marks integer,p_server_base integer,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $effects$
DECLARE e farm_v2_terrace.native_mark_effects_v1%ROWTYPE; joined timestamptz; c record;
 prior farm_v2_terrace.native_mark_effect_uses_v1%ROWTYPE; chosen integer; extra integer:=0;
 resolved jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_kind IS NULL OR p_kind NOT IN ('mark','assist') OR p_raw_marks IS NULL OR p_server_base IS NULL
 OR p_server_base NOT BETWEEN 30 AND 157 OR p_at IS NULL OR NOT isfinite(p_at)
 OR (p_kind='mark' AND p_raw_marks NOT BETWEEN 1 AND 5) OR (p_kind='assist' AND p_raw_marks<>0)
 THEN RAISE EXCEPTION 'TERRACE_MARK_EFFECT_AUTHORITY_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_mark_effect_uses_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id) IS DISTINCT FROM (p_week,p_team) THEN RAISE EXCEPTION 'TERRACE_MARK_EFFECT_REPLAY_MISMATCH'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_MARK_EFFECT_AUTHORITY_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR UPDATE;
 IF NOT FOUND OR c.week IS DISTINCT FROM p_week OR c.weekly_closed
 THEN RAISE EXCEPTION 'TERRACE_MARK_EFFECT_AUTHORITY_REQUIRED'; END IF;
 chosen:=p_raw_marks;
 IF p_kind='mark' THEN
  SELECT * INTO e FROM farm_v2_terrace.native_mark_effects_v1
   WHERE (actor_id,week,team_id,joined_at)=(p_actor,p_week,p_team,joined)
    AND activated_at<=p_at AND remaining>0 AND talisman IN ('T03','T01')
   ORDER BY talisman DESC,activated_at,request_key LIMIT 1 FOR UPDATE;
  IF FOUND THEN
   chosen:=CASE WHEN e.talisman='T03' THEN 5 ELSE greatest(3,p_raw_marks) END;
   UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=remaining-1 WHERE (actor_id,request_key)=(p_actor,e.request_key);
  END IF;
  SELECT * INTO e FROM farm_v2_terrace.native_mark_effects_v1
   WHERE (actor_id,week,team_id,joined_at)=(p_actor,p_week,p_team,joined)
     AND activated_at<=p_at AND remaining>0 AND talisman='T02'
   ORDER BY activated_at,request_key LIMIT 1 FOR UPDATE;
  IF FOUND THEN
   IF random()<0.5 THEN extra:=p_server_base; END IF;
   UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=remaining-1 WHERE (actor_id,request_key)=(p_actor,e.request_key);
  END IF;
 END IF;
 resolved:=jsonb_build_object('marks',chosen,'extraDamageOnly',extra,'primaryKind',p_kind);
 INSERT INTO farm_v2_terrace.native_mark_effect_uses_v1 VALUES(p_actor,p_key,p_week,p_team,resolved);
 RETURN resolved;
END $effects$;
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_mark_effect_use_v1(),farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text),
 farm_v2_terrace.resolve_native_mark_effect_v1(uuid,text,uuid,date,text,integer,integer,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
