-- Closed consolidated candidate. No gate activation, no production action.
-- Run once BEFORE #11 native-seat Harmony freeze. This installs actual origin projection only, no qualification/ownership mint.
BEGIN;
SET LOCAL lock_timeout='5s';
-- Exact source: terrace-weekly-identity-live-forward.candidate.sql SHA256 88f9570cda54a0becb29cc0f67b5e11744b65214f6a432e358a80e7190c208c1 (outer tx omitted)
-- Live-forward candidate: retain enabled ordinary creation and extend canonical weekly team rows, not the immutable origin
-- or original purchase receipt. No renewal, wallet debit, name release or grant.

SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 -- Existing live ordinary-create takes FOR SHARE on this same row before work.
 PERFORM FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND ordinary_create_enabled FOR UPDATE;
 IF NOT FOUND
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.ordinary_team_identity_v1'::regclass AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (team_id)')
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_weeks_v1'::regclass AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (week, team_id)')
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
  WHERE has_table_privilege(r.role_name,'farm_v2_terrace.team_weeks_v1','INSERT,UPDATE,DELETE,TRUNCATE'))
 OR EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 w WHERE (w.week,w.team_id)=(i.week,i.team_id)))
 THEN RAISE EXCEPTION 'TERRACE_WEEKLY_IDENTITY_LIVE_BASE_REQUIRED'; END IF;
END $guard$;
ALTER TABLE farm_v2_terrace.team_weeks_v1
 ADD COLUMN week_display_name text,
 ADD COLUMN week_name_key text,
 ADD COLUMN week_badge smallint,
 ADD COLUMN week_identity_actor uuid,
 ADD CONSTRAINT terrace_week_identity_all_or_none CHECK(
  (week_display_name IS NULL AND week_name_key IS NULL AND week_badge IS NULL AND week_identity_actor IS NULL)
  OR (week_display_name IS NOT NULL AND week_name_key IS NOT NULL AND length(week_name_key)>0
      AND week_badge IS NOT NULL AND week_badge BETWEEN 1 AND 24 AND week_identity_actor IS NOT NULL));
-- Exact existing origin rows only. No inferred old names, winners, renewals or
-- historical weeks. The original identity and purchase receipt stay untouched.
UPDATE farm_v2_terrace.team_weeks_v1 w SET
 week_display_name=i.display_name,week_name_key=i.name_key,week_badge=i.badge,week_identity_actor=i.creator_id
 FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (w.week,w.team_id)=(i.week,i.team_id);
CREATE UNIQUE INDEX terrace_week_identity_unique_name_v1
 ON farm_v2_terrace.team_weeks_v1(week,week_name_key) WHERE week_name_key IS NOT NULL;

CREATE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 WHERE week_name_key IS NOT NULL)
  THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE'; END IF;
  RETURN NULL;
 END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.week_name_key IS NOT NULL THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND OLD.week_name_key IS NOT NULL THEN
  IF (OLD.week,OLD.team_id,OLD.week_name_key,OLD.week_display_name,OLD.week_badge,OLD.week_identity_actor)
   IS DISTINCT FROM (NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_display_name,NEW.week_badge,NEW.week_identity_actor)
  THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 -- No arbitrary weekly identities, even by the current owner. Creation rows
 -- have their exact original identity recorded before capture. A future
 -- continuation writer must replace this closed branch with genuine paid
 -- continuation receipt binding; neither a matching name nor captain suffices.
 IF NEW.week_name_key IS NOT NULL AND NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i
  WHERE (i.week,i.team_id,i.name_key,i.display_name,i.badge,i.creator_id)=
   (NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_display_name,NEW.week_badge,NEW.week_identity_actor))
 THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_RECEIPT_REQUIRED'; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER terrace_week_identity_immutable_v1 BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace.team_weeks_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1();
CREATE TRIGGER terrace_week_identity_no_truncate_v1 BEFORE TRUNCATE ON farm_v2_terrace.team_weeks_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1();

-- Capture the existing native create transaction's exact creation identity.
-- This runs inside that transaction; it neither changes the original purchase
-- receipt/replay join nor grants creation/continuation permission.
CREATE FUNCTION farm_v2_terrace.capture_creation_week_identity_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $capture$
BEGIN
 UPDATE farm_v2_terrace.team_weeks_v1 w SET
  week_display_name=NEW.display_name,week_name_key=NEW.name_key,week_badge=NEW.badge,week_identity_actor=NEW.creator_id
 WHERE (w.week,w.team_id)=(NEW.week,NEW.team_id) AND w.week_name_key IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_CREATION_WEEK_IDENTITY_UNVERIFIED'; END IF;
 RETURN NEW;
END $capture$;
CREATE TRIGGER terrace_capture_creation_week_identity_v1 AFTER INSERT ON farm_v2_terrace.ordinary_team_identity_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.capture_creation_week_identity_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1(),farm_v2_terrace.capture_creation_week_identity_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Owner-only shape, not an eligibility/settlement proof. Existing Harmony and
-- Name Deed readers remain untouched until a real paid continuation transaction
-- and its immutable receipt can authorize cross-week snapshots. Do not wire
-- this view as qualifying history based on existence of rows alone.
CREATE VIEW farm_v2_terrace.weekly_team_identity_v1 AS
 SELECT w.week,w.team_id,w.week_display_name AS display_name,w.week_name_key AS name_key,
  w.week_badge AS badge,w.week_identity_actor AS identity_actor
 FROM farm_v2_terrace.team_weeks_v1 w WHERE w.week_name_key IS NOT NULL;
REVOKE ALL ON farm_v2_terrace.weekly_team_identity_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact source: terrace-name-deed-authority.candidate.sql SHA256 319333a56acd3ca3dddccc7fcac9558bbf0cb29063d07167fc95412b5ba4c832 (outer tx omitted)
-- Candidate ledger only; no issuance, import, backfill, price write, or HTTP.

CREATE TABLE farm_v2_terrace.name_deed_ownership_v1 (
 owner_id uuid PRIMARY KEY,
 name_key text NOT NULL UNIQUE CHECK(length(name_key) BETWEEN 1 AND 120),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120 AND display_name !~ '[[:cntrl:]]'),
 purchase_receipt_id uuid NOT NULL UNIQUE,
 awarded_at timestamptz NOT NULL CHECK(isfinite(awarded_at)),
 UNIQUE(owner_id,name_key)
);
CREATE TABLE farm_v2_terrace.name_deed_week_assignment_v1 (
 week date NOT NULL,team_id uuid NOT NULL,owner_id uuid NOT NULL,name_key text NOT NULL,
 captain_seated_at timestamptz NOT NULL CHECK(isfinite(captain_seated_at)),
 assigned_at timestamptz NOT NULL CHECK(isfinite(assigned_at) AND assigned_at>=captain_seated_at),
 PRIMARY KEY(week,team_id),UNIQUE(week,owner_id),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(owner_id,name_key) REFERENCES farm_v2_terrace.name_deed_ownership_v1(owner_id,name_key)
);
ALTER TABLE farm_v2_terrace.name_deed_ownership_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.name_deed_week_assignment_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.name_deed_ownership_v1,farm_v2_terrace.name_deed_week_assignment_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER name_deed_ownership_immutable_v1
 BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace.name_deed_ownership_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();

-- Only owner-internal reads. Later verified purchase orchestration must prove
-- at least three distinct qualified same-team/same-name podium weeks and bind the 99-crystal
-- receipt before this ledger can be populated; no owner-facing write is granted.
CREATE FUNCTION farm_v2_terrace.read_current_name_deed_v1(p_team uuid,p_week date,p_at timestamptz)
RETURNS TABLE(owner_id uuid,name_key text,display_name text,captain_seated_at timestamptz)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $read$
 SELECT d.owner_id,d.name_key,d.display_name,a.captain_seated_at
 FROM farm_v2_terrace.name_deed_week_assignment_v1 a
 JOIN farm_v2_terrace.name_deed_ownership_v1 d ON (d.owner_id,d.name_key)=(a.owner_id,a.name_key)
 JOIN farm_v2_terrace.team_seats_v1 s
  ON (s.week,s.team_id,s.occupant_id,s.seated_at,s.role,s.role_ordinal)=
     (a.week,a.team_id,a.owner_id,a.captain_seated_at,'captain',1)
 JOIN farm_v2_terrace.week_clock_v1(p_at) c ON c.week=a.week AND NOT c.weekly_closed
 WHERE isfinite(p_at) AND (a.week,a.team_id)=(p_week,p_team) AND d.awarded_at<=a.assigned_at
  AND a.assigned_at<=p_at AND public.farm_v2_identity_active(d.owner_id) IS TRUE
$read$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact source: terrace-name-deed-purchase.candidate.sql SHA256 6be1469f6f07490eead2cb74165944236e23ea0355aa7ec9cafb11dd1cb63c89 (outer tx omitted)
-- Private purchase component. No finalized Harmony producer, routing, or grants.

CREATE TABLE farm_v2_terrace.name_deed_finalized_harmony_evidence_v1(
 week date NOT NULL,team_id uuid NOT NULL,name_key text NOT NULL CHECK(length(name_key) BETWEEN 1 AND 120),
 place smallint NOT NULL CHECK(place BETWEEN 1 AND 3),
 board text NOT NULL CHECK(board='harmony'), settlement_sha text NOT NULL CHECK(settlement_sha~'^[0-9a-f]{64}$'),
 finalized_at timestamptz NOT NULL CHECK(isfinite(finalized_at)),
 PRIMARY KEY(week,team_id),UNIQUE(week,board,place),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.name_deed_finalized_harmony_evidence_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER name_deed_podium_immutable_v1 BEFORE UPDATE OR DELETE OR TRUNCATE
 ON farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 FOR EACH STATEMENT
 EXECUTE FUNCTION farm_v2_terrace.break_snapshot_no_edit_v1();
ALTER TABLE farm_v2_terrace.name_deed_ownership_v1 ADD CONSTRAINT name_deed_wallet_transaction_fk
 FOREIGN KEY(purchase_receipt_id) REFERENCES public.core_wallet_ledger(id);

CREATE FUNCTION farm_v2_terrace.purchase_name_deed_v1(
 p_actor uuid,p_team uuid,p_week date,p_tenure timestamptz,p_name_key text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $buy$
DECLARE name_ text; saved record; receipt jsonb; tx jsonb; wallet_state text; c record; at_ timestamptz; count_ int; id_ uuid;
 reason constant text := 'farm_terrace_name_deed_purchase';
 purchase_key constant text := 'farm-v2:terrace:name-deed:v1';
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week)
 OR p_tenure IS NULL OR NOT isfinite(p_tenure) OR p_name_key IS NULL
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT d.name_key,d.purchase_receipt_id INTO saved FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE owner_id=p_actor;
 IF FOUND THEN
  IF saved.name_key<>p_name_key THEN RETURN jsonb_build_object('status','already_owns_another_name'); END IF;
  RETURN jsonb_build_object('status','already_owned','transactionId',saved.purchase_receipt_id);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-name/'||p_name_key,0));
 IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_ownership_v1 d WHERE d.name_key=p_name_key)
 THEN RETURN jsonb_build_object('status','name_already_owned'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE
  (week,team_id,role,role_ordinal,occupant_id,seated_at)=(p_week,p_team,'captain',1,p_actor,p_tenure) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 SELECT t.display_name INTO name_ FROM farm_v2_terrace.ordinary_team_identity_v1 t
 WHERE (t.week,t.team_id,t.name_key)=(p_week,p_team,p_name_key) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_eligible'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_actor::text,0));
 SELECT status INTO wallet_state FROM public.core_wallets WHERE owner_id=p_actor FOR UPDATE;
 at_:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.week_clock_v1(at_);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed IS DISTINCT FROM false OR p_tenure>at_
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 SELECT count(*) INTO count_ FROM farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 e
 WHERE (e.team_id,e.name_key)=(p_team,p_name_key) AND e.week<p_week
   AND e.finalized_at>=((e.week+7+time '05:00') AT TIME ZONE 'Asia/Taipei') AND e.finalized_at<=at_;
 IF count_<3 THEN RETURN jsonb_build_object('status','finalized_evidence_required'); END IF;
 IF wallet_state IS NULL THEN RETURN jsonb_build_object('status','insufficient_funds'); END IF;
 IF wallet_state IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('status','wallet_not_active'); END IF;
 receipt:=public.core_wallet_spend_crystals(p_actor,99,purchase_key,reason,p_name_key,reason);
 IF receipt->>'result_status' IN ('insufficient_funds','wallet_not_active') THEN
   RETURN jsonb_build_object('status',receipt->>'result_status');
 END IF;
 tx:=receipt->'transaction';
 IF receipt->>'result_status' IS DISTINCT FROM 'created'
 OR tx->>'owner_id' IS DISTINCT FROM p_actor::text OR tx->>'amount' IS DISTINCT FROM '99'
 OR tx->>'currency' IS DISTINCT FROM 'crystal' OR tx->>'direction' IS DISTINCT FROM 'debit'
 OR tx->>'reason' IS DISTINCT FROM reason OR tx->>'reference_type' IS DISTINCT FROM reason
 OR tx->>'reference_id' IS DISTINCT FROM p_name_key OR tx->>'idempotency_key' IS DISTINCT FROM purchase_key
 OR tx->>'reversal_of' IS NOT NULL
 OR coalesce((tx->>'free_crystal_amount')::int,-1) NOT BETWEEN 0 AND 99
 OR coalesce((tx->>'paid_crystal_amount')::int,-1) NOT BETWEEN 0 AND 99
 OR ((tx->>'free_crystal_amount')::int+(tx->>'paid_crystal_amount')::int) IS DISTINCT FROM 99
 THEN RAISE EXCEPTION 'NAME_DEED_CENTRAL_RECEIPT_UNCONFIRMED'; END IF;
 id_:=(tx->>'id')::uuid;
 INSERT INTO farm_v2_terrace.name_deed_ownership_v1(owner_id,name_key,display_name,purchase_receipt_id,awarded_at)
 VALUES(p_actor,p_name_key,name_,id_,at_);
 RETURN jsonb_build_object('status','purchased','transactionId',id_);
END $buy$;
REVOKE ALL ON FUNCTION farm_v2_terrace.purchase_name_deed_v1(uuid,uuid,date,timestamptz,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;


DO $closed$ BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace.name_deed_ownership_v1) OR EXISTS(SELECT FROM farm_v2_terrace.name_deed_finalized_harmony_evidence_v1)
 THEN RAISE EXCEPTION 'TERRACE_DEED_NO_HISTORY_IMPORT'; END IF; END $closed$;
COMMIT;
