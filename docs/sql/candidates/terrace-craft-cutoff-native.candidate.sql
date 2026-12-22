-- Reviewed private candidate; no grants, runtime switch, scheduler, or payout.
-- Craft scores follow the original best-single-team and settled seat mark law.
-- Never reconstruct a missing daily closure from current seats or a HUD score.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_craft_cutoff_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM unnest(ARRAY['farm_v2_terrace.team_weeks_v1','farm_v2_terrace.mutation_receipts_v1',
  'farm_v2_terrace.native_seat_mark_entries_v1','farm_v2_terrace.native_seat_mark_closures_v1',
  'farm_v2_terrace.native_event_interactions_v1','farm_v2_terrace.native_event_mark_settlements_v1',
  'farm_v2_terrace.team_seats_v1']) r WHERE to_regclass(r) IS NULL)
 OR to_regprocedure('farm_v2_terrace.close_native_seat_mark_days_v1(date,uuid,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.native_event_mark_outcome_v1(text)') IS NULL
 OR (SELECT count(*) FROM (VALUES
  ('native_seat_mark_entries_immutable_v1','native_seat_mark_entries_v1'),
  ('native_seat_mark_closures_immutable_v1','native_seat_mark_closures_v1'),
  ('native_interaction_immutable_v1','native_event_interactions_v1'),
  ('native_event_mark_receipt_immutable_v1','native_event_mark_settlements_v1')
 ) v(t,r) JOIN pg_trigger t ON t.tgrelid=to_regclass('farm_v2_terrace.'||v.r) AND t.tgname=v.t
 WHERE t.tgenabled IN('O','A') AND t.tgfoid=to_regprocedure('farm_v2_terrace.break_snapshot_no_edit_v1()')
 AND (t.tgtype::int&58)=58)<>4
 OR NOT EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid=to_regclass('farm_v2_terrace.team_seats_v1')
  AND t.tgname='native_seat_mark_transfer_v1' AND t.tgenabled IN('O','A')
  AND t.tgfoid=to_regprocedure('farm_v2_terrace.guard_native_seat_mark_transfer_v1()'))
 THEN RAISE EXCEPTION 'TERRACE_CRAFT_CUTOFF_NATIVE_SOURCE_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.craft_week_snapshot_v1(
 week date PRIMARY KEY CHECK(isfinite(week) AND extract(isodow FROM week)=1),
 cutoff timestamptz NOT NULL CHECK(cutoff=((week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei'),
 sealed_at timestamptz NOT NULL CHECK(sealed_at>=cutoff),
 entries bigint NOT NULL CHECK(entries>=0), closures bigint NOT NULL CHECK(closures>=0),
 source_sha256 text NOT NULL CHECK(source_sha256~'^[a-f0-9]{64}$'),
 places jsonb NOT NULL CHECK(jsonb_typeof(places)='array')
);
ALTER TABLE farm_v2_terrace.craft_week_snapshot_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.craft_week_snapshot_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER craft_week_snapshot_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.craft_week_snapshot_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
-- All existing source writers take the same team-week lock. The shared seal
-- lock is acquired only after that; a valid live week is wholly unchanged.
CREATE FUNCTION farm_v2_terrace.guard_craft_source_seal_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $seal$
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('terrace-craft-freeze-v1:'||(NEW.week-date '2000-01-01')::text,0));
 IF EXISTS(SELECT FROM farm_v2_terrace.craft_week_snapshot_v1 WHERE week=NEW.week)
 THEN
  -- Preserve the original closer's INSERT ... ON CONFLICT DO NOTHING replay.
  IF TG_TABLE_NAME='native_seat_mark_closures_v1' AND EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_closures_v1 c
   WHERE (c.week,c.team_id,c.day,c.seat_no)=(NEW.week,NEW.team_id,NEW.day,NEW.seat_no)) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'TERRACE_CRAFT_SOURCE_WEEK_FROZEN';
 END IF;
 RETURN NEW;
END $seal$;
CREATE TRIGGER craft_entries_after_seal_v1 BEFORE INSERT ON farm_v2_terrace.native_seat_mark_entries_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_craft_source_seal_v1();
CREATE TRIGGER craft_closures_after_seal_v1 BEFORE INSERT ON farm_v2_terrace.native_seat_mark_closures_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_craft_source_seal_v1();

CREATE FUNCTION farm_v2_terrace.freeze_craft_week_v1(p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $freeze$
DECLARE cut timestamptz; opened timestamptz; snapshot farm_v2_terrace.craft_week_snapshot_v1%ROWTYPE;
 n bigint; c bigint; e_payload jsonb; c_payload jsonb; ranked jsonb; digest text;
BEGIN
 IF p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','invalid_week'); END IF;
 cut:=((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei';
 opened:=(p_week+time '08:00') AT TIME ZONE 'Asia/Taipei';
 IF clock_timestamp()<cut THEN RETURN jsonb_build_object('status','not_due'); END IF;
 SELECT * INTO snapshot FROM farm_v2_terrace.craft_week_snapshot_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','frozen','week',p_week,'sha256',snapshot.source_sha256,
  'entries',snapshot.entries,'closures',snapshot.closures,'places',snapshot.places); END IF;
 -- Serialize with authority writers in their existing order: team then week.
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE week=p_week ORDER BY team_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','coverage_missing'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-craft-freeze-v1:'||(p_week-date '2000-01-01')::text,0));
 SELECT * INTO snapshot FROM farm_v2_terrace.craft_week_snapshot_v1 WHERE week=p_week;
 IF FOUND THEN RETURN jsonb_build_object('status','frozen','week',p_week,'sha256',snapshot.source_sha256,
  'entries',snapshot.entries,'closures',snapshot.closures,'places',snapshot.places); END IF;

 -- Refuse any receipt/ledger mismatch; native tap and Gonggong are mark
 -- receipts, while event marks are separate recipient-count settlements.
 IF EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  WHERE r.week=p_week AND r.operation IN('tap','gonggong') AND r.receipt->>'status'='ok'
  AND (jsonb_typeof(r.receipt->'marks') IS DISTINCT FROM 'number'
   OR NOT coalesce((r.receipt->>'marks')~'^(0|[1-9][0-9]{0,2})$',false)
   OR CASE WHEN coalesce((r.receipt->>'marks')~'^[1-9][0-9]{0,2}$',false) THEN
    (SELECT count(*) FROM farm_v2_terrace.native_seat_mark_entries_v1 e
     WHERE (e.actor_id,e.request_key,e.week,e.team_id,e.source_kind,e.beneficiary_at_award)=
      (r.actor_id,r.request_key,r.week,r.team_id,'tap',r.actor_id)
      AND e.marks=(r.receipt->>'marks')::int)<>1
    ELSE EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1 e
     WHERE (e.actor_id,e.request_key)=(r.actor_id,r.request_key)) END))
 OR EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  LEFT JOIN farm_v2_terrace.native_event_interactions_v1 i USING(actor_id,request_key)
  WHERE r.week=p_week AND r.operation='event' AND r.receipt->>'status'='ok'
   AND (i.actor_id IS NULL OR (i.week,i.team_id) IS DISTINCT FROM (r.week,r.team_id)
    OR i.occurred_at<opened OR i.occurred_at>=cut
    OR NOT coalesce((r.receipt#>>'{event,event_id}')~'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',false)
    OR NOT coalesce((r.receipt#>>'{event,sprite_code}')~'^(initial|resonance|manifest|descent)-0[1-6]$',false)))
 OR EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  LEFT JOIN farm_v2_terrace.native_event_interactions_v1 i USING(actor_id,request_key)
  LEFT JOIN farm_v2_terrace.native_event_mark_settlements_v1 me USING(actor_id,request_key)
  CROSS JOIN LATERAL farm_v2_terrace.native_event_mark_outcome_v1(r.receipt#>>'{event,sprite_code}') o
  WHERE r.week=p_week AND r.operation='event' AND r.receipt->>'status'='ok' AND
   (i.actor_id IS NULL OR me.actor_id IS NULL
    OR (i.week,i.team_id,i.tier) IS DISTINCT FROM (r.week,r.team_id,o.tier)
    OR (me.week,me.team_id,me.code,me.occurrence::text) IS DISTINCT FROM
      (r.week,r.team_id,r.receipt#>>'{event,sprite_code}',r.receipt#>>'{event,event_id}')
    OR me.credited<>(SELECT count(*) FROM farm_v2_terrace.native_seat_mark_entries_v1 e
     WHERE (e.actor_id,e.request_key,e.week,e.team_id,e.day,e.earned_at,e.marks)=
      (i.actor_id,i.request_key,i.week,i.team_id,i.day,i.occurred_at,o.marks)
      AND e.source_kind=CASE WHEN o.whole_team THEN 'team_event' ELSE 'personal_event' END
      AND (o.whole_team OR e.beneficiary_at_award=i.actor_id))))
 OR EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1 e
  LEFT JOIN farm_v2_terrace.mutation_receipts_v1 r USING(actor_id,request_key)
  LEFT JOIN farm_v2_terrace.native_event_mark_settlements_v1 me USING(actor_id,request_key)
  LEFT JOIN farm_v2_terrace.native_event_interactions_v1 i USING(actor_id,request_key)
  LEFT JOIN LATERAL farm_v2_terrace.native_event_mark_outcome_v1(r.receipt#>>'{event,sprite_code}') o ON true
  WHERE e.week=p_week AND (e.earned_at<opened OR e.earned_at>=cut
   OR (((e.earned_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date IS DISTINCT FROM e.day)
   OR (r.week,r.team_id,r.receipt->>'status') IS DISTINCT FROM (e.week,e.team_id,'ok'::text)
   OR CASE WHEN e.source_kind='tap' THEN
      r.operation NOT IN('tap','gonggong') OR r.receipt->>'marks' IS DISTINCT FROM e.marks::text
      OR e.beneficiary_at_award IS DISTINCT FROM r.actor_id
     ELSE r.operation IS DISTINCT FROM 'event' OR me.actor_id IS NULL OR i.actor_id IS NULL OR o.marks IS NULL
      OR (e.day,e.earned_at,e.marks,e.source_kind) IS DISTINCT FROM
      (i.day,i.occurred_at,o.marks,CASE WHEN o.whole_team THEN 'team_event' ELSE 'personal_event' END)
      OR (NOT o.whole_team AND e.beneficiary_at_award IS DISTINCT FROM i.actor_id) END))
 THEN RETURN jsonb_build_object('status','source_incomplete'); END IF;

 -- Every marked seat-day must have been authoritatively closed; compare the
 -- exact aggregates rather than invoking the old closer on today's seats.
 IF EXISTS(
  SELECT FROM (
   SELECT week,team_id,day,seat_no,sum(marks) marks FROM farm_v2_terrace.native_seat_mark_entries_v1
   WHERE week=p_week GROUP BY week,team_id,day,seat_no
  ) e FULL JOIN (
   SELECT * FROM farm_v2_terrace.native_seat_mark_closures_v1 WHERE week=p_week
  ) z USING(week,team_id,day,seat_no)
  WHERE e.week IS NULL OR z.week IS NULL OR e.marks IS DISTINCT FROM z.marks
     OR z.cutoff_at IS DISTINCT FROM (((z.day+1)+time '05:00') AT TIME ZONE 'Asia/Taipei')
     OR z.cutoff_at>cut
 ) THEN RETURN jsonb_build_object('status','seat_days_unclosed'); END IF;

 SELECT count(*),coalesce(jsonb_agg(jsonb_build_array(actor_id,request_key,team_id,seat_no,day,marks,
  extract(epoch FROM earned_at),beneficiary_at_award,source_kind) ORDER BY team_id,day,seat_no,actor_id,request_key),'[]')
 INTO n,e_payload FROM farm_v2_terrace.native_seat_mark_entries_v1 WHERE week=p_week;
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_array(team_id,day,seat_no,recipient,marks,
  extract(epoch FROM cutoff_at)) ORDER BY team_id,day,seat_no),'[]')
 INTO c,c_payload FROM farm_v2_terrace.native_seat_mark_closures_v1 WHERE week=p_week;
 digest:=encode(sha256(convert_to(jsonb_build_object('week',p_week,'entries',e_payload,'closures',c_payload)::text,'UTF8')),'hex');
 -- A player's marks become theirs at the daily closure, not at underlying
 -- strikes of earlier occupants. Thus final attained time is the last
 -- credited cutoff. Exact same-time ties remain explicit and cannot pay.
 WITH totals AS (
  SELECT recipient actor_id,team_id,sum(marks) score,max(cutoff_at) attained
  FROM farm_v2_terrace.native_seat_mark_closures_v1 WHERE week=p_week AND recipient IS NOT NULL
  GROUP BY recipient,team_id
 ), best AS (
  SELECT DISTINCT ON(actor_id) * FROM totals ORDER BY actor_id,score DESC,attained,team_id
 ), places AS (
  SELECT *,rank() OVER(ORDER BY score DESC,attained)::int place,
   count(*) OVER(PARTITION BY score,attained)>1 exact_tie FROM best
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('actorId',actor_id,'teamId',team_id,'score',score,
  'attainedAt',attained,'place',place,'exactTie',exact_tie) ORDER BY place,actor_id),'[]') INTO ranked FROM places;
 INSERT INTO farm_v2_terrace.craft_week_snapshot_v1 VALUES(p_week,cut,clock_timestamp(),n,c,digest,ranked);
 RETURN jsonb_build_object('status','frozen','week',p_week,'sha256',digest,'entries',n,'closures',c,'places',ranked);
END $freeze$;
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_craft_source_seal_v1(),farm_v2_terrace.freeze_craft_week_v1(date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
