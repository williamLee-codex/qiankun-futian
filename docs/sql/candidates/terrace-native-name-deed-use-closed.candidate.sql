-- Closed native Name Deed use: 38 Farm coins to create under owned name; zero
-- fee incumbent continuation. Existing purchase/eligibility/ordinary authority
-- and wallet tables are reused. No new grant, HTTP route, rank or ownership write.
BEGIN;
DO $preflight$
DECLARE c regprocedure:=to_regprocedure('farm_v2_terrace.create_ordinary_team_v1(uuid,uuid,text,text,smallint)');r regprocedure:=to_regprocedure('farm_v2_terrace.renew_ordinary_incumbent_v1(uuid,date)');g regprocedure:=to_regprocedure('farm_v2_terrace.guard_week_identity_snapshot_v1()'); ck text;
BEGIN
 IF current_setting('farm_v2.terrace_name_deed_use_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR c IS NULL OR r IS NULL OR g IS NULL OR to_regclass('farm_v2_terrace.name_deed_ownership_v1') IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND NOT ordinary_create_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.continuation_gate_v1 WHERE singleton AND NOT enabled)
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN(c,r,g) AND (proowner<>(SELECT oid FROM pg_roles WHERE rolname=current_user) OR prosecdef IS DISTINCT FROM (oid=c)))
 OR NOT has_function_privilege('farm_v2_runtime',c,'EXECUTE') OR has_function_privilege('farm_v2_runtime',r,'EXECUTE') OR has_function_privilege('farm_v2_runtime',g,'EXECUTE')
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) v(role_name) WHERE has_function_privilege(v.role_name,c,'EXECUTE') OR has_function_privilege(v.role_name,r,'EXECUTE') OR has_function_privilege(v.role_name,g,'EXECUTE'))
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=c) IS DISTINCT FROM '897157125b1cdf689dd2b2f35157fd41c3c630f2c5b8f1763140ea4b51417484'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=r) IS DISTINCT FROM '50a250fd5586e3164bab56906123c145fcc241c2a2b6326c3b58decdac86bb1e'
 OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=g) IS DISTINCT FROM 'cbc0da18bb2fa6f903bb28d66ecc82ccbbfac7a8eb115a80026d97e1cfb0963d' THEN RAISE EXCEPTION 'TERRACE_NAME_DEED_USE_BASE_REQUIRED';END IF;
 SELECT pg_get_constraintdef(oid) INTO ck FROM pg_constraint WHERE conrelid='farm_v2_terrace.ordinary_continuation_receipts_v1'::regclass AND conname='ordinary_continuation_receipts_v1_check1';
 IF regexp_replace(ck,'[[:space:]]','','g') IS DISTINCT FROM 'CHECK((fee=CASEWHEN(renewal_index=1)THEN68ELSE58END))' THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_FEE_CONTRACT_CHANGED';END IF;
END $preflight$;
CREATE TABLE farm_v2_terrace.name_deed_use_gate_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.name_deed_use_gate_v1 VALUES(true,false);
ALTER TABLE farm_v2_terrace.name_deed_use_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.name_deed_use_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
ALTER TABLE farm_v2_terrace.ordinary_continuation_receipts_v1 DROP CONSTRAINT ordinary_continuation_receipts_v1_check1,
 ALTER COLUMN wallet_ledger_id DROP NOT NULL,ADD COLUMN name_deed_owner uuid REFERENCES farm_v2_terrace.name_deed_ownership_v1(owner_id),
 ADD CONSTRAINT terrace_continuation_paid_or_name_deed CHECK((name_deed_owner IS NULL AND wallet_ledger_id IS NOT NULL AND fee=CASE WHEN renewal_index=1 THEN 68 ELSE 58 END) OR (name_deed_owner IS NOT NULL AND name_deed_owner=payer AND fee=0 AND wallet_ledger_id IS NULL));
CREATE OR REPLACE FUNCTION farm_v2_terrace.create_ordinary_team_v1(p_actor uuid,p_attempt uuid,p_request text,p_name text,p_badge smallint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $create$
DECLARE week_ date; closed boolean; team_ uuid; key_ text; lane_ smallint; now_ timestamptz;
 prior farm_v2_terrace.ordinary_team_identity_v1%ROWTYPE;
 balance_ integer; ledger_ uuid; fee integer:=88; action_ text; deed_ boolean;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_name IS NULL
 OR p_badge IS NULL OR p_badge NOT BETWEEN 1 AND 24
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
  RETURN jsonb_build_object('status','identity_required');
 END IF;
 SELECT a.action INTO action_ FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.state)=(p_attempt,p_actor::text,p_request,'OPEN') AND a.action IN('POST:/farm/v2/terrace/team/create','POST:/farm/v2/terrace/team/create-name-deed') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','identity_required');
 END IF;
 deed_:=action_='POST:/farm/v2/terrace/team/create-name-deed';
 fee:=CASE WHEN deed_ THEN 38 ELSE 88 END;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT t.* INTO prior FROM farm_v2_terrace.ordinary_team_purchase_receipt_v1 r
 JOIN farm_v2_terrace.ordinary_team_identity_v1 t ON t.team_id=r.team_id
 WHERE (r.actor_id,r.request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF (prior.display_name,prior.badge) IS DISTINCT FROM (p_name,p_badge) OR NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_purchase_receipt_v1 r JOIN farm_v2_bank.ledger l ON l.id=r.wallet_ledger_id WHERE (r.actor_id,r.request_id,r.team_id)=(p_actor,p_request,prior.team_id) AND (l.user_id,l.amount,l.direction,l.reason,l.reference,l.request_key)=(p_actor,fee,'debit','farm_terrace_team_create',prior.team_id::text,'terrace-team-create:'||p_request)) THEN RAISE EXCEPTION 'TERRACE_TEAM_INTENT_MISMATCH'; END IF;
  RETURN jsonb_build_object('status','created','teamId',prior.team_id,'week',prior.week,'charged',fee);
 END IF;
 IF deed_ THEN
  PERFORM FROM farm_v2_terrace.name_deed_use_gate_v1 WHERE singleton AND enabled FOR SHARE;
 ELSE
  PERFORM FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND ordinary_create_enabled FOR SHARE;
 END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT c.week,c.weekly_closed INTO week_,closed FROM farm_v2_terrace.week_clock_v1(clock_timestamp()) c;
 IF closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 t WHERE (t.week,t.creator_id)=(week_,p_actor)) THEN
  RETURN jsonb_build_object('status','already_created');
 END IF;
 IF deed_ THEN
  SELECT d.name_key INTO key_ FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE (d.owner_id,d.display_name)=(p_actor,p_name) AND d.awarded_at<=clock_timestamp() FOR SHARE;
 ELSE
  SELECT a.name_key INTO key_ FROM farm_v2_terrace.approved_team_name_v1 a WHERE (a.actor_id,a.display_name)=(p_actor,p_name) AND a.expires_at>clock_timestamp() FOR SHARE;
 END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','name_unverified'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-name/'||key_,0));
 IF deed_ THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.weekly_team_identity_v1 WHERE (week,name_key)=(week_,key_)) OR EXISTS(SELECT FROM farm_v2_terrace.name_deed_week_assignment_v1 WHERE (week,owner_id)=(week_,p_actor)) THEN RETURN jsonb_build_object('status','name_taken');END IF;
 ELSIF NOT farm_v2_terrace.ordinary_name_available_v1(week_,key_) THEN
  RETURN jsonb_build_object('status','name_taken');
 END IF;
 SELECT g.lane INTO lane_ FROM generate_series(1,3) g(lane)
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r
     WHERE (r.week,r.actor_id,r.lane)=(week_,p_actor,g.lane))
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s
     WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(week_,p_actor,g.lane))
  ORDER BY g.lane LIMIT 1;
 IF lane_ IS NULL THEN RETURN jsonb_build_object('status','team_limit'); END IF;
 SELECT w.balance INTO balance_ FROM farm_v2_bank.wallets w WHERE w.user_id=p_actor FOR UPDATE;
 IF NOT FOUND OR balance_<fee THEN RETURN jsonb_build_object('status','insufficient_farm_coins'); END IF;
 now_:=clock_timestamp();
 IF (SELECT c.week<>week_ OR c.weekly_closed FROM farm_v2_terrace.week_clock_v1(now_) c) THEN
  RETURN jsonb_build_object('status','weekly_closed');
 END IF;
 team_:=gen_random_uuid();
 INSERT INTO farm_v2_terrace.weeks_v1(week) VALUES(week_) ON CONFLICT DO NOTHING;
 INSERT INTO farm_v2_terrace.team_weeks_v1(week,team_id) VALUES(week_,team_);
 INSERT INTO farm_v2_terrace.ordinary_team_identity_v1 VALUES(team_,p_actor,week_,p_name,key_,p_badge);
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(week_,team_);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal)
 VALUES(week_,team_,1,p_actor,lane_,now_,'captain',1);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no) SELECT week_,team_,n FROM generate_series(2,50) g(n);
 INSERT INTO farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no,admission_kind)
 VALUES(p_actor,p_request,week_,team_,lane_,1,'ordinary_create');
 UPDATE farm_v2_bank.wallets w SET balance=w.balance-fee,updated_at=now_ WHERE w.user_id=p_actor;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,created_at)
 VALUES(p_actor,'terrace-team-create:'||p_request,fee,'debit','farm_terrace_team_create',team_::text,now_)
 RETURNING id INTO ledger_;
 INSERT INTO farm_v2_terrace.ordinary_team_purchase_receipt_v1 VALUES(p_actor,p_request,team_,ledger_);
 IF deed_ THEN INSERT INTO farm_v2_terrace.name_deed_week_assignment_v1 VALUES(week_,team_,p_actor,key_,now_,now_);END IF;
 RETURN jsonb_build_object('status','created','teamId',team_,'week',week_,'charged',fee);
END $create$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP='TRUNCATE' THEN IF EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 WHERE week_name_key IS NOT NULL) THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE';END IF;RETURN NULL;END IF;
 IF TG_OP='DELETE' THEN IF OLD.week_name_key IS NOT NULL THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE';END IF;RETURN OLD;END IF;
 IF TG_OP='UPDATE' AND OLD.week_name_key IS NOT NULL THEN IF (OLD.week,OLD.team_id,OLD.week_name_key,OLD.week_display_name,OLD.week_badge,OLD.week_identity_actor) IS DISTINCT FROM (NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_display_name,NEW.week_badge,NEW.week_identity_actor) THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE';END IF;RETURN NEW;END IF;
 IF NEW.week_name_key IS NOT NULL AND NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id,i.name_key,i.display_name,i.badge,i.creator_id)=(NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_display_name,NEW.week_badge,NEW.week_identity_actor)) AND NOT EXISTS(
  SELECT FROM farm_v2_terrace.ordinary_continuation_receipts_v1 r JOIN farm_v2_terrace.team_weeks_v1 prevw ON (prevw.week,prevw.team_id)=(r.from_week,r.team_id) JOIN farm_v2_bank.ledger l ON l.id=r.wallet_ledger_id
  WHERE (r.to_week,r.team_id,r.name_key,r.payer)=(NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_identity_actor) AND (prevw.week_name_key,prevw.week_display_name,prevw.week_badge)=(NEW.week_name_key,NEW.week_display_name,NEW.week_badge)
   AND (l.user_id,l.amount,l.direction,l.reason,l.reference)=(r.payer,r.fee,'debit','farm_terrace_team_create',r.team_id::text)
   AND l.request_key='terrace-team-renew:'||r.team_id::text||':'||to_char(r.to_week,'YYYY-MM-DD')) AND NOT EXISTS(
 SELECT FROM farm_v2_terrace.ordinary_continuation_receipts_v1 r JOIN farm_v2_terrace.team_weeks_v1 prevw ON (prevw.week,prevw.team_id)=(r.from_week,r.team_id)
 JOIN farm_v2_terrace.name_deed_week_assignment_v1 olda ON (olda.week,olda.team_id,olda.owner_id,olda.name_key)=(r.from_week,r.team_id,r.name_deed_owner,r.name_key)
 JOIN farm_v2_terrace.name_deed_week_assignment_v1 newa ON (newa.week,newa.team_id,newa.owner_id,newa.name_key)=(r.to_week,r.team_id,r.name_deed_owner,r.name_key)
 JOIN farm_v2_terrace.name_deed_ownership_v1 d ON (d.owner_id,d.name_key)=(r.name_deed_owner,r.name_key)
 JOIN farm_v2_terrace.team_seats_v1 oldseat ON (oldseat.week,oldseat.team_id,oldseat.occupant_id,oldseat.seated_at,oldseat.role,oldseat.role_ordinal)=(olda.week,olda.team_id,olda.owner_id,olda.captain_seated_at,'captain',1)
 JOIN farm_v2_terrace.team_seats_v1 s ON (s.week,s.team_id,s.occupant_id,s.seated_at,s.role,s.role_ordinal)=(newa.week,newa.team_id,newa.owner_id,newa.captain_seated_at,'captain',1)
 WHERE (r.to_week,r.team_id,r.name_key,r.payer)=(NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_identity_actor) AND (prevw.week_name_key,prevw.week_display_name,prevw.week_badge)=(NEW.week_name_key,NEW.week_display_name,NEW.week_badge)
 AND r.fee=0 AND r.wallet_ledger_id IS NULL AND d.awarded_at<=olda.assigned_at) THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_RECEIPT_REQUIRED';END IF;
 RETURN NEW;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.renew_ordinary_incumbent_v1(p_team uuid,p_from date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $renew$
DECLARE old farm_v2_terrace.team_weeks_v1%ROWTYPE; prior farm_v2_terrace.ordinary_continuation_receipts_v1%ROWTYPE; root record; cap record; m record; actor_ uuid; selected_ uuid[]; actual_ uuid[]; next_ date; w record; stamp timestamptz; fee_ int; idx int; wallet_ int; ledger_ uuid; lane_ smallint; deed_owner_ uuid; deed_ boolean:=false;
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
 IF NOT deed_ THEN SELECT balance INTO wallet_ FROM farm_v2_bank.wallets WHERE user_id=cap.occupant_id FOR UPDATE;IF NOT FOUND OR wallet_<fee_ THEN RETURN jsonb_build_object('status','succession_required');END IF;END IF;
 stamp:=clock_timestamp();SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);IF w.week IS DISTINCT FROM next_ OR w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed');END IF;
 INSERT INTO farm_v2_terrace.weeks_v1 VALUES(next_) ON CONFLICT DO NOTHING;INSERT INTO farm_v2_terrace.team_weeks_v1(week,team_id) VALUES(next_,p_team);
 PERFORM farm_v2_terrace.seed_sealed_team_grid_v1(next_,p_team);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no) SELECT next_,p_team,n FROM generate_series(1,50) n;
 FOR m IN SELECT s.* FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_from,p_team) AND s.occupant_id=ANY(selected_) ORDER BY s.occupant_id LOOP
  SELECT g.lane INTO lane_ FROM generate_series(1,3) g(lane) WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.week,r.actor_id,r.lane)=(next_,m.occupant_id,g.lane)) AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 t WHERE (t.week,t.occupant_id,t.occupant_team_lane)=(next_,m.occupant_id,g.lane)) ORDER BY g.lane LIMIT 1;
  IF lane_ IS NULL THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_LANE_FULL';END IF;
  UPDATE farm_v2_terrace.team_seats_v1 SET occupant_id=m.occupant_id,occupant_team_lane=lane_,seated_at=stamp,role=m.role,role_ordinal=m.role_ordinal WHERE (week,team_id,seat_no)=(next_,p_team,m.seat_no) AND occupant_id IS NULL;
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
