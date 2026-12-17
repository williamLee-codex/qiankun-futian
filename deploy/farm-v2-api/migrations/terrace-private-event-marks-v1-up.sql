-- Owner-only settlement for confirmed event mark outcomes. Does not select
-- ambient outcomes or invent fractions for a displayed Realm Scroll.
BEGIN;
CREATE TABLE farm_v2_terrace.native_event_mark_settlements_v1 (
 actor_id uuid NOT NULL, request_key text NOT NULL, occurrence uuid NOT NULL UNIQUE,
 week date NOT NULL, team_id uuid NOT NULL, layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 code text NOT NULL, credited smallint NOT NULL CHECK(credited BETWEEN 0 AND 50),
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.native_event_interactions_v1,
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.native_event_mark_settlements_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_event_mark_settlements_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_event_mark_receipt_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_event_mark_settlements_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.native_event_mark_outcome_v1(p_code text)
RETURNS TABLE(tier text,title text,whole_team boolean,marks integer)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $mark$
 SELECT v.tier,v.title,v.whole_team,v.marks FROM (VALUES
   ('initial-01','initial','靈泉洗心',false,1),
   ('initial-02','initial','清風拂塵',false,2),
   ('initial-05','initial','天降甘霖',true,1),
   ('initial-06','initial','靈氣入體',false,3),
   ('resonance-03','resonance','天地同心',true,1),
   ('resonance-06','resonance','靈光照身',false,3),
   ('manifest-02','manifest','紫氣東來',true,1),
   ('manifest-06','manifest','天道垂青',false,4),
   ('descent-02','descent','天恩普降',true,1),
   ('descent-05','descent','天人合一',false,5)
  ) v(code,tier,title,whole_team,marks) WHERE v.code=p_code
$mark$;

CREATE FUNCTION farm_v2_terrace.credit_native_event_marks_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $credit$
DECLARE prior farm_v2_terrace.native_event_mark_settlements_v1%ROWTYPE;
 e record; reward record; c record; p jsonb; occurrence_ uuid; item record; n integer:=0; bps integer; raw_bps jsonb;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_team IS NULL
 OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_SCOPE_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_event_mark_settlements_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id,prior.layer) IS DISTINCT FROM (p_week,p_team,p_layer)
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_REPLAY_MISMATCH'; END IF;
  RETURN jsonb_build_object('event_id',prior.occurrence,'sprite_code',prior.code,'recipient_count',prior.credited);
 END IF;
 SELECT i.tier,i.day,i.occurred_at,m.receipt,i.xmin AS event_xid,m.xmin AS receipt_xid INTO e
 FROM farm_v2_terrace.native_event_interactions_v1 i JOIN farm_v2_terrace.mutation_receipts_v1 m
   ON (m.actor_id,m.request_key,m.week,m.team_id)=(i.actor_id,i.request_key,i.week,i.team_id)
 WHERE (i.actor_id,i.request_key,i.week,i.team_id,m.layer,m.operation)
       =(p_actor,p_key,p_week,p_team,p_layer,'event')
   AND m.parameters=jsonb_build_object('ambient',i.ambient);
 IF NOT FOUND OR e.event_xid IS DISTINCT FROM pg_current_xact_id()::xid OR e.receipt_xid IS DISTINCT FROM e.event_xid
 OR e.receipt->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_SOURCE_UNVERIFIED'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(e.occurred_at);
 IF c.weekly_closed OR (c.week,c.day) IS DISTINCT FROM (p_week,e.day)
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_DAY_UNVERIFIED'; END IF;
 p:=e.receipt->'event';
 SELECT * INTO reward FROM farm_v2_terrace.native_event_mark_outcome_v1(p->>'sprite_code');
 IF NOT FOUND OR reward.tier IS DISTINCT FROM e.tier OR p->>'label' IS DISTINCT FROM reward.title
 OR p->'tier' IS DISTINCT FROM to_jsonb(array_position(ARRAY['initial','resonance','manifest','descent'],e.tier))
 OR p->'at' IS DISTINCT FROM to_jsonb(floor(extract(epoch FROM e.occurred_at)*1000)::bigint)
 OR coalesce(p->>'event_id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_OUTCOME_UNVERIFIED'; END IF;
 occurrence_:=(p->>'event_id')::uuid;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=e.occurred_at)
 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_ACTOR_NOT_SEATED'; END IF;
 FOR item IN SELECT s.seat_no,s.occupant_id FROM farm_v2_terrace.team_seats_v1 s
  WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NOT NULL
    AND s.seated_at<=e.occurred_at AND (reward.whole_team OR s.occupant_id=p_actor)
  ORDER BY s.occupant_id FOR SHARE
 LOOP
  -- Cap follows the person across a same-day seat change. Their already
  -- credited marks, however, stay with the original seat until day closure.
  IF reward.whole_team AND EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1 m
    WHERE (m.week,m.team_id,m.day,m.beneficiary_at_award)=(p_week,p_team,e.day,item.occupant_id)
     AND m.source_kind='team_event') THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_closures_v1 z
    WHERE (z.week,z.team_id,z.day,z.seat_no)=(p_week,p_team,e.day,item.seat_no))
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_AFTER_SEAT_CUTOFF'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||item.occupant_id::text,0))
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_DISPLAY_BUSY'; END IF;
  raw_bps:=public.farm_v2_terrace_treasure_effects_at(item.occupant_id,e.occurred_at)->'mark_bonus_bps';
  IF raw_bps IS NULL OR jsonb_typeof(raw_bps) IS DISTINCT FROM 'number' OR raw_bps::text NOT IN ('0','500')
  THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_DISPLAY_UNVERIFIED'; END IF;
  bps:=(raw_bps::text)::int;
  IF bps<>0 THEN RAISE EXCEPTION 'TERRACE_EVENT_MARK_CARRY_AUTHORITY_REQUIRED'; END IF;
  INSERT INTO farm_v2_terrace.native_seat_mark_entries_v1
  VALUES(p_actor,p_key,p_week,p_team,item.seat_no,e.day,reward.marks,e.occurred_at,item.occupant_id,
    CASE WHEN reward.whole_team THEN 'team_event' ELSE 'personal_event' END);
  n:=n+1;
 END LOOP;
 INSERT INTO farm_v2_terrace.native_event_mark_settlements_v1
 VALUES(p_actor,p_key,occurrence_,p_week,p_team,p_layer,p->>'sprite_code',n);
 RETURN jsonb_build_object('event_id',occurrence_,'sprite_code',p->>'sprite_code','recipient_count',n);
END $credit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.native_event_mark_outcome_v1(text),
 farm_v2_terrace.credit_native_event_marks_v1(uuid,text,uuid,date,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
