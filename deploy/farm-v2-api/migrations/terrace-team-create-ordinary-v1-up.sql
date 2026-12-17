-- Ordinary team, 88 Farm coins, against a trusted reviewed name. Default closed.
-- Private name approval, the immutable wallet entry, team, grid, captain and receipt commit together.
BEGIN;
DO $preflight$
BEGIN
 IF to_regclass('farm_v2_terrace.team_admission_receipts_v1') IS NULL
 OR to_regclass('farm_v2_bank.wallets') IS NULL OR to_regclass('farm_v2_bank.ledger') IS NULL
 OR to_regprocedure('farm_v2_terrace.seed_sealed_team_grid_v1(date,uuid)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=to_regclass('farm_v2_bank.ledger')
   AND tgname='immutable_ledger' AND NOT tgisinternal AND tgenabled<>'D')
 THEN RAISE EXCEPTION 'TERRACE_CREATE_WALLET_AUTHORITY_CHANGED'; END IF;
END $preflight$;
ALTER TABLE farm_v2_terrace.team_admission_control_v1 ADD COLUMN ordinary_create_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE farm_v2_terrace.approved_team_name_v1 (
 actor_id uuid NOT NULL, display_name text NOT NULL, name_key text NOT NULL CHECK(length(name_key)>0),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)), PRIMARY KEY(actor_id,display_name)
);
CREATE TABLE farm_v2_terrace.ordinary_team_identity_v1 (
 team_id uuid PRIMARY KEY, creator_id uuid NOT NULL, week date NOT NULL, display_name text NOT NULL,
 name_key text NOT NULL UNIQUE, badge smallint NOT NULL CHECK(badge BETWEEN 1 AND 24),
 UNIQUE(week,creator_id), FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1(week,team_id)
);
CREATE TABLE farm_v2_terrace.ordinary_team_purchase_receipt_v1 (
 actor_id uuid NOT NULL, request_id text NOT NULL, team_id uuid NOT NULL UNIQUE
 REFERENCES farm_v2_terrace.ordinary_team_identity_v1,
 wallet_ledger_id uuid NOT NULL UNIQUE REFERENCES farm_v2_bank.ledger(id),
 PRIMARY KEY(actor_id,request_id)
);
ALTER TABLE farm_v2_terrace.approved_team_name_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.ordinary_team_identity_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.ordinary_team_purchase_receipt_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.approved_team_name_v1,farm_v2_terrace.ordinary_team_identity_v1,
 farm_v2_terrace.ordinary_team_purchase_receipt_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER terrace_ordinary_purchase_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.ordinary_team_purchase_receipt_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

CREATE FUNCTION farm_v2_terrace.create_ordinary_team_v1(p_actor uuid,p_attempt uuid,p_request text,p_name text,p_badge smallint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $create$
DECLARE week_ date; closed boolean; team_ uuid; key_ text; lane_ smallint; now_ timestamptz;
 prior farm_v2_terrace.ordinary_team_identity_v1%ROWTYPE;
 balance_ integer; ledger_ uuid; fee constant integer:=88;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_name IS NULL
 OR p_badge IS NULL OR p_badge NOT BETWEEN 1 AND 24
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
  RETURN jsonb_build_object('status','identity_required');
 END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/create','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','identity_required');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT t.* INTO prior FROM farm_v2_terrace.ordinary_team_purchase_receipt_v1 r
 JOIN farm_v2_terrace.ordinary_team_identity_v1 t ON t.team_id=r.team_id
 WHERE (r.actor_id,r.request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF (prior.display_name,prior.badge) IS DISTINCT FROM (p_name,p_badge) THEN RAISE EXCEPTION 'TERRACE_TEAM_INTENT_MISMATCH'; END IF;
  RETURN jsonb_build_object('status','created','teamId',prior.team_id,'week',prior.week,'charged',fee);
 END IF;
 PERFORM FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND ordinary_create_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT c.week,c.weekly_closed INTO week_,closed FROM farm_v2_terrace.week_clock_v1(clock_timestamp()) c;
 IF closed THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 t WHERE (t.week,t.creator_id)=(week_,p_actor)) THEN
  RETURN jsonb_build_object('status','already_created');
 END IF;
 SELECT a.name_key INTO key_ FROM farm_v2_terrace.approved_team_name_v1 a
  WHERE (a.actor_id,a.display_name)=(p_actor,p_name) AND a.expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','name_unverified'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-name/'||key_,0));
 IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 t WHERE t.name_key=key_) THEN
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
 RETURN jsonb_build_object('status','created','teamId',team_,'week',week_,'charged',fee);
END $create$;
REVOKE ALL ON FUNCTION farm_v2_terrace.create_ordinary_team_v1(uuid,uuid,text,text,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.create_ordinary_team_v1(uuid,uuid,text,text,smallint) TO farm_v2_runtime;
COMMIT;
