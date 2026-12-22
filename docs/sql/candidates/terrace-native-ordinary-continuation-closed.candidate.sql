-- Existing 12/13 approved ordinary renewal: consecutive 68,58,58... coins;
-- same team ID/name if the actual incumbent captain opts in. No auto opt-in.
-- Closed candidate, no new runtime/worker grants. Captain succession remains
-- separate; an ordinary name is released only under the approved continuation rules.
BEGIN;
DO $install$ BEGIN
 IF current_setting('farm_v2.terrace_continuation_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regclass('farm_v2_terrace.weekly_team_identity_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.seed_sealed_team_grid_v1(date,uuid)') IS NULL
 OR to_regclass('farm_v2_bank.ledger') IS NULL
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='farm_v2_bank.ledger'::regclass AND tgname='immutable_ledger' AND NOT tgisinternal AND tgenabled<>'D')
 THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_BASE_REQUIRED'; END IF;
END $install$;
-- Keep every already-approved admission kind, adding only the approved renewal
-- to preserve the three-team-per-week receipt after a later departure.
DO $admission$ DECLARE check_ text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO check_ FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass AND conname='team_admission_receipts_v1_admission_kind_check' AND contype='c';
 IF check_ IN ('(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text]))','(admission_kind = ANY (ARRAY[''ordinary_create''::text, ''direct_join''::text]))') THEN
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 DROP CONSTRAINT team_admission_receipts_v1_admission_kind_check;
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ADD CONSTRAINT team_admission_receipts_v1_admission_kind_check CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_renewal'));
 ELSIF check_='(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text, ''ordinary_random''::text]))' THEN
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 DROP CONSTRAINT team_admission_receipts_v1_admission_kind_check;
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ADD CONSTRAINT team_admission_receipts_v1_admission_kind_check CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_random','ordinary_renewal'));
 ELSE RAISE EXCEPTION 'TERRACE_CONTINUATION_ADMISSION_CONTRACT_UNKNOWN';END IF;
END $admission$;
CREATE TABLE farm_v2_terrace.continuation_gate_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.continuation_gate_v1 VALUES(true,false);
CREATE TABLE farm_v2_terrace.continuation_choices_v1(week date NOT NULL,team_id uuid NOT NULL,actor_id uuid NOT NULL,seated_at timestamptz NOT NULL,enabled boolean NOT NULL,changed_at timestamptz NOT NULL,PRIMARY KEY(week,team_id,actor_id),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1);
CREATE TABLE farm_v2_terrace.continuation_choice_receipts_v1(actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,seated_at timestamptz NOT NULL,enabled boolean NOT NULL,PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1);
CREATE TABLE farm_v2_terrace.ordinary_continuation_receipts_v1(team_id uuid NOT NULL,from_week date NOT NULL,to_week date NOT NULL CHECK(to_week=from_week+7),payer uuid NOT NULL,name_key text NOT NULL,renewal_index integer NOT NULL CHECK(renewal_index>=1),fee integer NOT NULL CHECK(fee=CASE WHEN renewal_index=1 THEN 68 ELSE 58 END),wallet_ledger_id uuid NOT NULL UNIQUE REFERENCES farm_v2_bank.ledger(id),PRIMARY KEY(team_id,to_week),FOREIGN KEY(from_week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1(week,team_id),FOREIGN KEY(to_week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1(week,team_id));
ALTER TABLE farm_v2_terrace.continuation_gate_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE farm_v2_terrace.continuation_choices_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE farm_v2_terrace.continuation_choice_receipts_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE farm_v2_terrace.ordinary_continuation_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.continuation_gate_v1,farm_v2_terrace.continuation_choices_v1,farm_v2_terrace.continuation_choice_receipts_v1,farm_v2_terrace.ordinary_continuation_receipts_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER terrace_continuation_choice_receipt_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.continuation_choice_receipts_v1 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE TRIGGER terrace_continuation_receipt_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.ordinary_continuation_receipts_v1 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
CREATE FUNCTION farm_v2_terrace.set_continuation_choice_v1(p_actor uuid,p_attempt uuid,p_request text,p_week date,p_team uuid,p_tenure timestamptz,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $choice$
DECLARE old farm_v2_terrace.continuation_choice_receipts_v1%ROWTYPE; cap uuid; stamp timestamptz; w record;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_week IS NULL OR p_team IS NULL OR p_tenure IS NULL OR p_enabled IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=(p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/renew-opt-in','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO old FROM farm_v2_terrace.continuation_choice_receipts_v1 WHERE (actor_id,request_key)=(p_actor,p_request);
 IF FOUND THEN IF (old.week,old.team_id,old.seated_at,old.enabled) IS DISTINCT FROM (p_week,p_team,p_tenure,p_enabled) THEN RETURN jsonb_build_object('status','intent_conflict');END IF;RETURN jsonb_build_object('status','ok','enabled',old.enabled);END IF;
 PERFORM FROM farm_v2_terrace.continuation_gate_v1 WHERE singleton AND enabled FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id,seated_at)=(p_week,p_team,p_actor,p_tenure) FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 stamp:=clock_timestamp();SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);IF w.week IS DISTINCT FROM p_week OR w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT occupant_id INTO cap FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,role,role_ordinal)=(p_week,p_team,'captain',1) FOR SHARE;IF cap IS NULL THEN RETURN jsonb_build_object('status','captain_required'); END IF;
 IF p_enabled AND cap<>p_actor AND (public.farm_v2_read_friend_access(p_actor,cap)->>'allowed') IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status','friend_required'); END IF;
 INSERT INTO farm_v2_terrace.continuation_choices_v1 VALUES(p_week,p_team,p_actor,p_tenure,p_enabled,stamp) ON CONFLICT(week,team_id,actor_id) DO UPDATE SET seated_at=excluded.seated_at,enabled=excluded.enabled,changed_at=excluded.changed_at;
 INSERT INTO farm_v2_terrace.continuation_choice_receipts_v1 VALUES(p_actor,p_request,p_week,p_team,p_tenure,p_enabled);
 RETURN jsonb_build_object('status','ok','enabled',p_enabled);
END $choice$;
-- Extend the existing immutable weekly snapshot guard only for a real exact
-- continuation debit/receipt, not a similar name or an owner-invented row.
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
   AND l.request_key='terrace-team-renew:'||r.team_id::text||':'||to_char(r.to_week,'YYYY-MM-DD')) THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_RECEIPT_REQUIRED';END IF;
 RETURN NEW;
END $guard$;
CREATE FUNCTION farm_v2_terrace.renew_ordinary_incumbent_v1(p_team uuid,p_from date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $renew$
DECLARE old farm_v2_terrace.team_weeks_v1%ROWTYPE; prior farm_v2_terrace.ordinary_continuation_receipts_v1%ROWTYPE; root record; cap record; m record; actor_ uuid; selected_ uuid[]; actual_ uuid[]; next_ date; w record; stamp timestamptz; fee_ int; idx int; wallet_ int; ledger_ uuid; lane_ smallint;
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
 fee_:=CASE WHEN idx=1 THEN 68 ELSE 58 END;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-name/'||old.week_name_key,0));
 IF EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 t WHERE t.week=next_ AND (t.team_id=p_team OR t.week_name_key=old.week_name_key)) THEN RETURN jsonb_build_object('status','name_or_team_taken'); END IF;
 SELECT balance INTO wallet_ FROM farm_v2_bank.wallets WHERE user_id=cap.occupant_id FOR UPDATE;IF NOT FOUND OR wallet_<fee_ THEN RETURN jsonb_build_object('status','succession_required');END IF;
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
 UPDATE farm_v2_bank.wallets SET balance=balance-fee_,updated_at=stamp WHERE user_id=cap.occupant_id AND balance>=fee_;IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_DEBIT_CHANGED';END IF;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference,created_at) VALUES(cap.occupant_id,'terrace-team-renew:'||p_team::text||':'||to_char(next_,'YYYY-MM-DD'),fee_,'debit','farm_terrace_team_create',p_team::text,stamp) RETURNING id INTO ledger_;
 INSERT INTO farm_v2_terrace.ordinary_continuation_receipts_v1 VALUES(p_team,p_from,next_,cap.occupant_id,old.week_name_key,idx,fee_,ledger_);
 UPDATE farm_v2_terrace.team_weeks_v1 SET week_display_name=old.week_display_name,week_name_key=old.week_name_key,week_badge=old.week_badge,week_identity_actor=cap.occupant_id WHERE (week,team_id)=(next_,p_team);
 RETURN jsonb_build_object('status','renewed','week',next_,'teamId',p_team,'charged',fee_,'walletReceipt',ledger_);
END $renew$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_continuation_choice_v1(uuid,uuid,text,date,uuid,timestamptz,boolean),farm_v2_terrace.renew_ordinary_incumbent_v1(uuid,date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Historical identity and immutable purchase/weekly receipts survive release.
-- The existing create/renew/Name Deed purchases already share the same name lock.
-- With continuation closed, preserve the original permanent ordinary-name hold.
DO $name_constraint$
DECLARE def_ text;
BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND ordinary_create_enabled)
 THEN RAISE EXCEPTION 'TERRACE_ORDINARY_CREATE_MUST_BE_CLOSED'; END IF;
 SELECT pg_get_constraintdef(oid) INTO def_ FROM pg_constraint
 WHERE conrelid='farm_v2_terrace.ordinary_team_identity_v1'::regclass
 AND conname='ordinary_team_identity_v1_name_key_key' AND contype='u';
 IF def_ IS DISTINCT FROM 'UNIQUE (name_key)' THEN RAISE EXCEPTION 'TERRACE_ORDINARY_NAME_CONSTRAINT_CHANGED';END IF;
 ALTER TABLE farm_v2_terrace.ordinary_team_identity_v1 DROP CONSTRAINT ordinary_team_identity_v1_name_key_key;
 ALTER TABLE farm_v2_terrace.ordinary_team_identity_v1 ADD CONSTRAINT ordinary_team_identity_v1_week_name_key_key UNIQUE(week,name_key);
END $name_constraint$;
CREATE FUNCTION farm_v2_terrace.ordinary_name_available_v1(p_week date,p_key text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $avail$
DECLARE previous_team uuid; prior_captain uuid; prior_tenure timestamptz; deed_exists boolean;
BEGIN
 IF p_week IS NULL OR p_key IS NULL OR length(p_key)=0 THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.weekly_team_identity_v1 WHERE week=p_week AND name_key=p_key)
 OR EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 WHERE week=p_week AND name_key=p_key)
 THEN RETURN false; END IF;
 IF to_regclass('farm_v2_terrace.name_deed_ownership_v1') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT FROM farm_v2_terrace.name_deed_ownership_v1 WHERE name_key=$1)' INTO deed_exists USING p_key;
  IF deed_exists IS DISTINCT FROM false THEN RETURN false;END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.continuation_gate_v1 WHERE singleton AND enabled) THEN
  RETURN NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 WHERE name_key=p_key);
 END IF;
 SELECT team_id INTO previous_team FROM farm_v2_terrace.weekly_team_identity_v1 WHERE week=p_week-7 AND name_key=p_key;
 IF NOT FOUND THEN RETURN true;END IF;
 SELECT occupant_id,seated_at INTO prior_captain,prior_tenure FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,role,role_ordinal)=(p_week-7,previous_team,'captain',1);
 -- Missing captain evidence is not evidence of relinquishment.
 IF NOT FOUND OR prior_captain IS NULL OR prior_tenure IS NULL THEN RETURN false;END IF;
 RETURN NOT EXISTS(SELECT FROM farm_v2_terrace.continuation_choices_v1
  WHERE (week,team_id,actor_id,seated_at)=(p_week-7,previous_team,prior_captain,prior_tenure) AND enabled);
END $avail$;
REVOKE ALL ON FUNCTION farm_v2_terrace.ordinary_name_available_v1(date,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Replace the single original name-hold predicate, preserving debit, auth, replay,
-- 664 initialization, security definer, owner, ACL and all other original logic.
DO $create_name$
DECLARE oid_ oid:='farm_v2_terrace.create_ordinary_team_v1(uuid,uuid,text,text,smallint)'::regprocedure;
 def_ text; old_ constant text:='IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 t WHERE t.name_key=key_) THEN';
 owner_ oid; acl_ aclitem[]; sec_ boolean;
BEGIN
 SELECT pg_get_functiondef(oid),proowner,proacl,prosecdef INTO def_,owner_,acl_,sec_ FROM pg_proc WHERE oid=oid_;
 IF sec_ IS DISTINCT FROM true OR length(def_)-length(replace(def_,old_,''))<>length(old_)
 THEN RAISE EXCEPTION 'TERRACE_ORDINARY_CREATE_NAME_CONTRACT_CHANGED'; END IF;
 EXECUTE replace(def_,old_,'IF NOT farm_v2_terrace.ordinary_name_available_v1(week_,key_) THEN');
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=oid_ AND proowner=owner_ AND proacl IS NOT DISTINCT FROM acl_ AND prosecdef=sec_)
 THEN RAISE EXCEPTION 'TERRACE_ORDINARY_CREATE_PERMISSION_CHANGED';END IF;
END $create_name$;
COMMIT;
