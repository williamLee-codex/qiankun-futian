-- Unmounted payout for the ten confirmed fruit outcomes. This transaction
-- does not choose an event, infer its ambient pairing or draw any randomness.
BEGIN;
-- One canonical occurrence across settled natural event types, not just fruits.
CREATE UNIQUE INDEX native_terrace_event_occurrence_once_v1 ON farm_v2_terrace.mutation_receipts_v1
 ((lower(receipt#>>'{event,event_id}')))
 WHERE operation='event' AND receipt->>'status'='ok' AND jsonb_typeof(receipt#>'{event,event_id}')='string';
CREATE TABLE farm_v2_terrace.native_event_fruit_v1(
 actor_id uuid NOT NULL, request_key text NOT NULL, occurrence uuid NOT NULL UNIQUE,
 scope_week date NOT NULL, team_id uuid NOT NULL, layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 12),
 code text NOT NULL, occurred_at timestamptz NOT NULL CHECK(isfinite(occurred_at)),
 recipients uuid[] NOT NULL CHECK(cardinality(recipients) BETWEEN 1 AND 50),
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.native_event_interactions_v1,
 FOREIGN KEY(scope_week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.native_event_fruit_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_event_fruit_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_event_fruit_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.native_event_fruit_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.native_event_fruit_outcome_v1(p_code text)
RETURNS TABLE(tier text, title text, whole_team boolean,zhu int,bodhi int,creation int)
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $map$
 SELECT v.tier,v.title,v.whole_team,v.zhu,v.bodhi,v.creation FROM (VALUES
  ('initial-03','initial','草木感恩',false,1,0,0),
  ('resonance-02','resonance','仙泉賜福',false,3,0,0),
  ('resonance-04','resonance','菩提結緣',false,0,1,0),
  ('resonance-05','resonance','福澤靈田',true,1,0,0),
  ('manifest-03','manifest','菩提賜福',false,0,3,0),
  ('manifest-04','manifest','地湧金蓮',true,0,1,0),
  ('manifest-05','manifest','造化初現',false,0,0,1),
  ('descent-03','descent','造化賜福',false,0,0,3),
  ('descent-04','descent','萬物豐盈',true,1,1,1),
  ('descent-06','descent','天道賜恩',false,0,0,5)
 ) v(code,tier,title,whole_team,zhu,bodhi,creation) WHERE v.code=p_code
$map$;

-- Called only by a future approved resolver after recording the exact outcome,
-- in the very same transaction. No runtime grants and no late backpay. An old
-- successful receipt can be returned without re-reading changing membership.
CREATE FUNCTION farm_v2_terrace.credit_native_event_fruit_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $credit$
DECLARE
 prior farm_v2_terrace.native_event_fruit_v1%ROWTYPE; source record; reward record;
 payload jsonb; occurrence_ uuid; receivers uuid[]; n int; tier_index int;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_team IS NULL OR p_week IS NULL OR extract(isodow FROM p_week) IS DISTINCT FROM 1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_SCOPE_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_event_fruit_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.team_id,prior.scope_week,prior.layer) IS DISTINCT FROM (p_team,p_week,p_layer)
  THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_SCOPE_MISMATCH'; END IF;
  RETURN jsonb_build_object('event_id',prior.occurrence,'sprite_code',prior.code,'recipient_count',cardinality(prior.recipients));
 END IF;
 SELECT i.tier,i.ambient,i.occurred_at,m.receipt,i.xmin source_xid,m.xmin receipt_xid INTO source
 FROM farm_v2_terrace.native_event_interactions_v1 i JOIN farm_v2_terrace.mutation_receipts_v1 m
   ON (m.actor_id,m.request_key,m.week,m.team_id)=(i.actor_id,i.request_key,i.week,i.team_id)
 WHERE (i.actor_id,i.request_key,i.week,i.team_id,m.layer,m.operation)
       =(p_actor,p_key,p_week,p_team,p_layer,'event')
   AND m.parameters=jsonb_build_object('ambient',i.ambient);
 IF NOT FOUND OR source.source_xid IS DISTINCT FROM pg_current_xact_id()::xid
 OR source.receipt_xid IS DISTINCT FROM source.source_xid
 OR source.receipt->>'status' IS DISTINCT FROM 'ok'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_SOURCE_UNVERIFIED'; END IF;
 payload:=source.receipt->'event';
 SELECT * INTO reward FROM farm_v2_terrace.native_event_fruit_outcome_v1(payload->>'sprite_code');
 tier_index:=array_position(ARRAY['initial','resonance','manifest','descent'],source.tier);
 IF NOT FOUND OR reward.tier IS DISTINCT FROM source.tier OR jsonb_typeof(payload) IS DISTINCT FROM 'object'
 OR payload->>'label' IS DISTINCT FROM reward.title
 OR payload->'tier' IS DISTINCT FROM to_jsonb(tier_index)
 OR payload->'at' IS DISTINCT FROM to_jsonb(floor(extract(epoch FROM source.occurred_at)*1000)::bigint)
 OR coalesce(payload->>'event_id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_OUTCOME_UNVERIFIED'; END IF;
 occurrence_:=(payload->>'event_id')::uuid;

 -- Match the native interaction's lock order and capture active occupied seats
 -- at the event time. A later entrant cannot acquire the historical grant.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_TEAM_MISSING'; END IF;
 SELECT array_agg(q.occupant_id ORDER BY q.occupant_id) INTO receivers FROM (
  SELECT s.occupant_id FROM farm_v2_terrace.team_seats_v1 s
   WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NOT NULL
    AND s.seated_at<=source.occurred_at AND (reward.whole_team OR s.occupant_id=p_actor)
   ORDER BY s.seat_no FOR SHARE
 ) q;
 IF receivers IS NULL OR (p_actor=ANY(receivers)) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_ACTOR_NOT_SEATED'; END IF;
 PERFORM FROM public.farm_v2_player_state p JOIN unnest(receivers) r(id) ON p.user_id=r.id::text
  WHERE p.first_farm_entered_at IS NOT NULL ORDER BY p.user_id FOR SHARE OF p;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>cardinality(receivers) THEN RAISE EXCEPTION 'TERRACE_EVENT_FRUIT_RECIPIENT_UNVERIFIED'; END IF;
 INSERT INTO farm_v2_terrace.native_event_fruit_v1 VALUES
  (p_actor,p_key,occurrence_,p_week,p_team,p_layer,payload->>'sprite_code',source.occurred_at,receivers);
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source,cleared_at)
 SELECT r.id,reward.zhu,reward.bodhi,reward.creation,'terrace_event_v1:'||occurrence_::text,source.occurred_at
  FROM unnest(receivers) r(id);
 RETURN jsonb_build_object('event_id',occurrence_,'sprite_code',payload->>'sprite_code','recipient_count',cardinality(receivers));
END $credit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.native_event_fruit_outcome_v1(text),
 farm_v2_terrace.credit_native_event_fruit_v1(uuid,text,uuid,date,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
