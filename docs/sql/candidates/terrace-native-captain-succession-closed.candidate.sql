-- Approved isolated ordinary succession: captain opted in but has insufficient
-- coins; preserve original name/team identity and charge one ranked qualified
-- successor. All old historical rows untouched. No grants or gate activation.
BEGIN;
DO $preflight$ DECLARE oid_ oid:=to_regprocedure('farm_v2_terrace.renew_ordinary_incumbent_v1(uuid,date)'); BEGIN
 IF current_setting('farm_v2.terrace_captain_succession_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=oid_ AND md5(prosrc)='14ae6ea014bf36531f02758d1205a2e8' AND NOT prosecdef AND proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user))
 OR EXISTS(SELECT FROM farm_v2_terrace.continuation_gate_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace.name_deed_use_gate_v1 WHERE enabled)
 OR to_regclass('farm_v2_terrace.mutation_receipts_v1') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_CAPTAIN_SUCCESSION_BASE_REQUIRED'; END IF;
END $preflight$;
CREATE TABLE farm_v2_terrace.captain_succession_gate_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.captain_succession_gate_v1 VALUES(true,false);
ALTER TABLE farm_v2_terrace.captain_succession_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.captain_succession_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE OR REPLACE FUNCTION farm_v2_terrace.renew_ordinary_incumbent_v1(p_team uuid,p_from date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $renew$
DECLARE old farm_v2_terrace.team_weeks_v1%ROWTYPE; prior farm_v2_terrace.ordinary_continuation_receipts_v1%ROWTYPE; root record; cap record; m record; actor_ uuid; selected_ uuid[]; actual_ uuid[]; next_ date; w record; stamp timestamptz; fee_ int; idx int; wallet_ int; ledger_ uuid; lane_ smallint; deed_owner_ uuid; deed_ boolean:=false; prior_cap_ uuid; successor_ record; takeover_ boolean:=false;
BEGIN
 IF p_team IS NULL OR p_from IS NULL OR NOT isfinite(p_from) OR extract(isodow FROM p_from)<>1 OR current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 next_:=p_from+7;
 SELECT * INTO prior FROM farm_v2_terrace.ordinary_continuation_receipts_v1 WHERE (team_id,to_week)=(p_team,next_);
 IF FOUND THEN RETURN jsonb_build_object('status','renewed','week',next_,'teamId',p_team,'charged',prior.fee,'walletReceipt',prior.wallet_ledger_id); END IF;
 PERFORM FROM farm_v2_terrace.continuation_gate_v1 WHERE singleton AND enabled FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(clock_timestamp());IF w.week IS DISTINCT FROM next_ OR w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT array_agg(c.actor_id ORDER BY c.actor_id) INTO selected_ FROM farm_v2_terrace.continuation_choices_v1 c JOIN farm_v2_terrace.team_seats_v1 s ON (s.week,s.team_id,s.occupant_id,s.seated_at)=(c.week,c.team_id,c.actor_id,c.seated_at) WHERE (c.week,c.team_id)=(p_from,p_team) AND c.enabled;
 IF coalesce(cardinality(selected_),0)=0 THEN RETURN jsonb_build_object('status','no_continuation'); END IF;
 FOREACH actor_ IN ARRAY selected_ LOOP PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||actor_::text,0));END LOOP;
 SELECT * INTO old FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_from,p_team) FOR UPDATE;IF NOT FOUND OR old.week_name_key IS NULL THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT * INTO prior FROM farm_v2_terrace.ordinary_continuation_receipts_v1 WHERE (team_id,to_week)=(p_team,next_);IF FOUND THEN RETURN jsonb_build_object('status','renewed','week',next_,'teamId',p_team,'charged',prior.fee,'walletReceipt',prior.wallet_ledger_id);END IF;
 SELECT array_agg(c.actor_id ORDER BY c.actor_id) INTO actual_ FROM farm_v2_terrace.continuation_choices_v1 c JOIN farm_v2_terrace.team_seats_v1 s ON (s.week,s.team_id,s.occupant_id,s.seated_at)=(c.week,c.team_id,c.actor_id,c.seated_at) WHERE (c.week,c.team_id)=(p_from,p_team) AND c.enabled;IF actual_ IS DISTINCT FROM selected_ THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT s.occupant_id,s.seated_at INTO cap FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.role,s.role_ordinal)=(p_from,p_team,'captain',1) FOR SHARE;
 IF NOT FOUND OR cap.occupant_id IS NULL OR NOT cap.occupant_id=ANY(selected_) OR cap.occupant_id<>old.week_identity_actor THEN RETURN jsonb_build_object('status','succession_required');END IF;
 IF EXISTS(SELECT FROM unnest(selected_) a WHERE public.farm_v2_identity_active(a) IS NOT TRUE OR (a<>cap.occupant_id AND (public.farm_v2_read_friend_access(a,cap.occupant_id)->>'allowed') IS DISTINCT FROM 'true')) THEN RETURN jsonb_build_object('status','continuation_unconfirmed');END IF;
 SELECT i.week,i.name_key INTO root FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE i.team_id=p_team;
 IF NOT FOUND OR root.name_key<>old.week_name_key OR root.week>p_from THEN RETURN jsonb_build_object('status','unconfirmed');END IF;
 IF root.week=p_from THEN idx:=1;ELSE SELECT renewal_index+1 INTO idx FROM farm_v2_terrace.ordinary_continuation_receipts_v1 WHERE (team_id,to_week)=(p_team,p_from);IF NOT FOUND THEN RETURN jsonb_build_object('status','lineage_missing');END IF;END IF;
 -- A permanently owned name may not silently fall through to ordinary fees.
 SELECT d.owner_id INTO deed_owner_ FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE d.name_key=old.week_name_key FOR SHARE;
 IF FOUND THEN
  IF deed_owner_<>cap.occupant_id OR NOT EXISTS(SELECT FROM farm_v2_terrace.name_deed_week_assignment_v1 a WHERE (a.week,a.team_id,a.owner_id,a.name_key,a.captain_seated_at)=(p_from,p_team,cap.occupant_id,old.week_name_key,cap.seated_at)) THEN RETURN jsonb_build_object('status','name_deed_assignment_required');END IF;
  PERFORM FROM farm_v2_terrace.name_deed_use_gate_v1 WHERE singleton AND enabled FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('status','name_deed_closed');END IF;
  IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_week_assignment_v1 WHERE (week,owner_id)=(next_,deed_owner_)) THEN RETURN jsonb_build_object('status','name_or_team_taken');END IF;
  deed_:=true;
 END IF;
 fee_:=CASE WHEN deed_ THEN 0 WHEN idx=1 THEN 68 ELSE 58 END;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-name/'||old.week_name_key,0));
 IF EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 t WHERE t.week=next_ AND (t.team_id=p_team OR t.week_name_key=old.week_name_key)) THEN RETURN jsonb_build_object('status','name_or_team_taken'); END IF;
 IF NOT deed_ THEN
  SELECT balance INTO wallet_ FROM farm_v2_bank.wallets WHERE user_id=cap.occupant_id FOR UPDATE;
  IF NOT FOUND OR wallet_<fee_ THEN
   -- Only the approved incumbent opted-in but underfunded ordinary branch.
   -- Non-incumbent/name-release/owned-name cases keep their original guards.
   PERFORM FROM farm_v2_terrace.captain_succession_gate_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN jsonb_build_object('status','succession_required'); END IF;
   prior_cap_:=cap.occupant_id;
   -- Every successful native tap receipt that actually reduced a tile counts
   -- once, including assist. T02 lives inside the same receipt, not a new row.
   -- Exclude event, talisman, Gonggong and non-damaging/no-op receipts.
   WITH candidates AS (
    SELECT s.occupant_id,s.seated_at,s.role,
     CASE s.role WHEN 'vice_captain' THEN 1 WHEN 'supervisor' THEN 2 ELSE 3 END AS priority,
     (SELECT count(*) FROM farm_v2_terrace.mutation_receipts_v1 r
      WHERE (r.week,r.team_id,r.actor_id)=(p_from,p_team,s.occupant_id)
       AND r.layer BETWEEN 1 AND 12 AND r.operation='tap'
       AND r.receipt->>'status'='ok' AND r.receipt->>'kind' IN ('mark','assist')
       AND CASE WHEN jsonb_typeof(r.receipt->'damage')='number' THEN (r.receipt->>'damage')::numeric>0 ELSE false END
       AND r.completed_at>=((p_from+time '08:00') AT TIME ZONE 'Asia/Taipei')
       AND r.completed_at<((next_+time '05:00') AT TIME ZONE 'Asia/Taipei')) AS taps
    FROM farm_v2_terrace.team_seats_v1 s
    WHERE (s.week,s.team_id)=(p_from,p_team) AND s.occupant_id=ANY(selected_) AND s.occupant_id<>prior_cap_
   ), ranked AS (
    SELECT *,dense_rank() OVER(ORDER BY priority,taps DESC,seated_at) AS place,
     count(*) OVER(PARTITION BY priority,taps,seated_at) AS same_rank
    FROM candidates
   )
   SELECT * INTO successor_ FROM ranked WHERE place=1 AND same_rank=1;
   -- No arbitrary UUID/seat ordinal tie-break, no silent skipping higher rank.
   IF NOT FOUND THEN RETURN jsonb_build_object('status','succession_rank_unconfirmed'); END IF;
   IF EXISTS(SELECT FROM unnest(selected_) a WHERE a<>successor_.occupant_id
      AND (public.farm_v2_read_friend_access(a,successor_.occupant_id)->>'allowed') IS DISTINCT FROM 'true')
   THEN RETURN jsonb_build_object('status','succession_friendship_unconfirmed'); END IF;
   IF (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 s
       WHERE (s.week,s.team_id)=(p_from,p_team) AND s.occupant_id=ANY(selected_)
        AND (s.role='member' OR s.occupant_id=prior_cap_) AND s.occupant_id<>successor_.occupant_id)>44
   THEN RETURN jsonb_build_object('status','succession_capacity_unconfirmed'); END IF;
   SELECT balance INTO wallet_ FROM farm_v2_bank.wallets WHERE user_id=successor_.occupant_id FOR UPDATE;
   IF NOT FOUND OR wallet_<fee_ THEN RETURN jsonb_build_object('status','succession_insufficient_funds'); END IF;
   cap.occupant_id:=successor_.occupant_id;
   takeover_:=true;
  END IF;
 END IF;
 stamp:=clock_timestamp();SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);IF w.week IS DISTINCT FROM next_ OR w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed');END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(next_) ON CONFLICT DO NOTHING;INSERT INTO farm_v2_terrace.team_weeks_v1(week,team_id) VALUES(next_,p_team);
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(next_,p_team);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no) SELECT next_,p_team,n FROM generate_series(1,50) n;
 FOR m IN SELECT s.* FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_from,p_team) AND s.occupant_id=ANY(selected_) ORDER BY s.occupant_id LOOP
  SELECT g.lane INTO lane_ FROM generate_series(1,3) g(lane) WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.week,r.actor_id,r.lane)=(next_,m.occupant_id,g.lane)) AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 t WHERE (t.week,t.occupant_id,t.occupant_team_lane)=(next_,m.occupant_id,g.lane)) ORDER BY g.lane LIMIT 1;
  IF lane_ IS NULL THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_LANE_FULL';END IF;
  UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=m.occupant_id,occupant_team_lane=lane_,seated_at=stamp,role=CASE WHEN takeover_ AND m.occupant_id=cap.occupant_id THEN 'captain'::farm_v2_terrace.seat_role_v1 WHEN takeover_ AND m.occupant_id=prior_cap_ THEN 'member'::farm_v2_terrace.seat_role_v1 ELSE m.role END,
    role_ordinal=CASE WHEN takeover_ AND m.occupant_id=cap.occupant_id THEN 1 WHEN takeover_ AND m.occupant_id=prior_cap_ THEN NULL ELSE m.role_ordinal END WHERE (week,team_id,seat_no)=(next_,p_team,m.seat_no) AND occupant_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_SEAT_CHANGED';END IF;
  -- Preserve exact renewed membership in the existing seat/lane receipt contract.
  INSERT INTO farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no,admission_kind) VALUES(m.occupant_id,'terrace-renew:'||p_team::text||':'||to_char(next_,'YYYY-MM-DD'),next_,p_team,lane_,m.seat_no,'ordinary_renewal');
 END LOOP;
 IF deed_ THEN
  INSERT INTO farm_v2_terrace.name_deed_week_assignment_v1 VALUES(next_,p_team,deed_owner_,old.week_name_key,stamp,stamp);
 ELSE
  UPDATE farm_v2_bank.wallets SET balance=balance-fee_,updated_at=stamp WHERE user_id=cap.occupant_id AND balance>=fee_;IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_DEBIT_CHANGED';END IF;
  INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,created_at) VALUES(cap.occupant_id,'terrace-team-renew:'||p_team::text||':'||to_char(next_,'YYYY-MM-DD'),fee_,'debit','farm_terrace_team_create',p_team::text,stamp) RETURNING id INTO ledger_;
 END IF;
 INSERT INTO farm_v2_terrace.ordinary_continuation_receipts_v1(team_id,from_week,to_week,payer,name_key,renewal_index,fee,wallet_ledger_id,name_deed_owner) VALUES(p_team,p_from,next_,cap.occupant_id,old.week_name_key,idx,fee_,ledger_,CASE WHEN deed_ THEN deed_owner_ ELSE NULL END);
 UPDATE farm_v2_terrace.team_weeks_v1 SET week_display_name=old.week_display_name,week_name_key=old.week_name_key,week_badge=old.week_badge,week_identity_actor=cap.occupant_id WHERE (week,team_id)=(next_,p_team);
 RETURN jsonb_build_object('status','renewed','week',next_,'teamId',p_team,'charged',fee_,'walletReceipt',ledger_);
END $renew$;
COMMIT;
