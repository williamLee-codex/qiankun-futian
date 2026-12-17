-- Only the two individually approved chances. Simultaneous T05/? remains
-- blocked pending the stacking decision; T02 is never rolled here.
BEGIN;
CREATE TABLE farm_v2_terrace.native_primary_amplification_uses_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE farm_v2_terrace.native_primary_amplification_uses_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_primary_amplification_uses_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE CONSTRAINT TRIGGER native_primary_amplification_after_receipt
 AFTER INSERT ON farm_v2_terrace.native_primary_amplification_uses_v1 DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1();
CREATE TRIGGER native_primary_amplification_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_primary_amplification_uses_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_mark_effect_use_v1();
CREATE FUNCTION farm_v2_terrace.resolve_native_amplification_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_kind text,p_base int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $amp$
DECLARE
 prior farm_v2_terrace.native_primary_amplification_uses_v1%ROWTYPE; charge farm_v2_terrace.native_mark_effects_v1%ROWTYPE;
 c record; joined timestamptz; display jsonb; has_t05 boolean; has_ding boolean; proc boolean:=false; plan jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_kind IS NULL OR p_kind NOT IN ('mark','assist') OR p_base IS NULL OR p_base NOT BETWEEN 30 AND 157
 OR p_at IS NULL OR NOT isfinite(p_at) THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_primary_amplification_uses_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id) IS DISTINCT FROM (p_week,p_team)
  THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_REPLAY_MISMATCH'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR UPDATE;
 IF NOT FOUND OR c.week IS DISTINCT FROM p_week OR c.weekly_closed THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 IF to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 display:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF display->'double_damage_chance_bps' IS NULL OR display->>'double_damage_chance_bps' NOT IN ('0','1000')
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 has_ding:=display->>'double_damage_chance_bps'='1000';
 SELECT * INTO charge FROM farm_v2_terrace.native_mark_effects_v1
 WHERE (actor_id,team_id,week,joined_at)=(p_actor,p_team,p_week,joined)
   AND talisman='T05' AND remaining>0 AND activated_at<=p_at
 ORDER BY activated_at,request_key LIMIT 1 FOR UPDATE;
 has_t05:=FOUND;
 IF has_t05 AND has_ding THEN RETURN jsonb_build_object('status','stacking_rule_pending'); END IF;
 IF has_t05 THEN
  proc:=random()<0.30;
  UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=remaining-1 WHERE (actor_id,request_key)=(p_actor,charge.request_key);
 ELSIF has_ding THEN proc:=random()<0.10;
 END IF;
 plan:=jsonb_build_object('status','ok','baseStrike',p_base,'primaryDamage',p_base*(CASE WHEN proc THEN 2 ELSE 1 END),
  'primaryKind',p_kind,'amplifier',CASE WHEN has_t05 THEN 'T05' WHEN has_ding THEN 'DING' END);
 INSERT INTO farm_v2_terrace.native_primary_amplification_uses_v1 VALUES(p_actor,p_key,p_week,p_team,plan);
 RETURN plan;
END $amp$;

-- 4,200 uniform tickets preserve the recorded event tier distribution whether
-- the qualified treasure-wheel power is active or not. This lookup does not
-- consume an effect: the next verified interaction, not a tap, owns that step.
CREATE FUNCTION farm_v2_terrace.native_talisman_event_ticket_v1(p_ticket integer,p_id text,p_wheel boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $ticket$
DECLARE n int; w integer[]; scale int; i int; bound int:=0; tiers text[]:=ARRAY['initial','resonance','manifest','descent'];
BEGIN
 IF p_ticket NOT BETWEEN 0 AND 4199 OR p_id NOT IN ('T11','T12') THEN RAISE EXCEPTION 'TERRACE_NATIVE_EVENT_TICKET_INVALID'; END IF;
 IF p_id='T11' AND p_ticket<2100 THEN RETURN 'none'; END IF;
 n:=CASE WHEN p_id='T11' THEN 2100 ELSE 4200 END;
 w:=CASE WHEN p_wheel THEN ARRAY[18,9,5,3] ELSE ARRAY[16,8,4,2] END;
 scale:=n/(CASE WHEN p_wheel THEN 35 ELSE 30 END);
 FOR i IN 1..4 LOOP
  bound:=bound+w[i]*scale;
  IF p_ticket-(4200-n)<bound THEN RETURN tiers[i]; END IF;
 END LOOP;
 RAISE EXCEPTION 'TERRACE_NATIVE_EVENT_TICKET_UNMAPPED';
END $ticket$;
REVOKE ALL ON FUNCTION farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,int,timestamptz),
 farm_v2_terrace.native_talisman_event_ticket_v1(integer,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
