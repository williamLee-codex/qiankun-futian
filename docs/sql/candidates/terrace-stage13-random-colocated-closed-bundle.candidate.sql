-- Closed consolidated candidate. No gate activation, no production action.
-- Requires two independently reviewed canonical capacity function SHA256 session pins; never derive from unchecked live source during execution.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $formal$ BEGIN
 IF current_user<>session_user OR current_database()<>'postgres' OR
  to_regclass('public.platform_friendships') IS NULL OR
  NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.platform_friendships'::regclass AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (user_a_id, user_b_id)')
  OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.platform_friendships'::regclass AND NOT attisdropped AND attnum>0 AND attname IN ('user_a_id','user_b_id','status','blocked_by_user_id','created_at','updated_at'))<>6
  OR to_regprocedure('public.farm_v2_assert_friend_capacity(uuid,uuid)') IS NULL
  OR to_regprocedure('public.farm_v2_friend_capacity(uuid)') IS NULL
  OR to_regclass('public.farm_v2_paid_operations') IS NULL
  OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
  OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
  OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass AND conname='team_admission_receipts_v1_admission_kind_check' AND pg_get_expr(conbin,conrelid) IN ('(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text]))','(admission_kind = ANY (ARRAY[''ordinary_create''::text, ''direct_join''::text]))'))
  OR coalesce(current_setting('farm_v2.terrace_core_assert_source_sha256',true),'') !~ '^[0-9a-f]{64}$'
  OR coalesce(current_setting('farm_v2.terrace_core_capacity_source_sha256',true),'') !~ '^[0-9a-f]{64}$'
  OR encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_assert_friend_capacity(uuid,uuid)'::regprocedure),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_assert_source_sha256',true)
  OR encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_friend_capacity(uuid)'::regprocedure),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_capacity_source_sha256',true)
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_FORMAL_CATALOG_ATTESTATION_REQUIRED'; END IF;
END $formal$;
SET LOCAL farm_v2.terrace_random_admission_install='reviewed-candidate';
SET LOCAL farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate';
SET LOCAL farm_v2.terrace_random_friend_install='reviewed-candidate';
-- Exact source: 0013_farm_v2_terrace_native_random_opt_in.candidate.sql SHA256 6906ceb69a38ce70df109e8f6991ad3e63c87f5a3845eba3492bdf41d53dd16a (outer tx omitted)
-- Closed candidate only: no HTTP mount, no random allocation or friendship writes.

DO $guard$
BEGIN
 IF to_regclass('farm_v2_terrace.team_weeks_v1') IS NULL
 OR to_regclass('farm_v2_terrace.team_seats_v1') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.week_clock_v1(timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_OPT_IN_AUTHORITY_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.random_opt_in_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.random_opt_in_gate_v1(singleton) VALUES(true);
-- A future reader must join the current captain tuple including seated_at; stale rows are not opt-ins.
CREATE TABLE farm_v2_terrace.random_opt_in_v1(
 week date NOT NULL,team_id uuid NOT NULL,captain_id uuid NOT NULL,seated_at timestamptz NOT NULL CHECK(isfinite(seated_at)),
 enabled boolean NOT NULL,revision int NOT NULL CHECK(revision>0),
 PRIMARY KEY(week,team_id),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE TABLE farm_v2_terrace.random_opt_in_receipt_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,seated_at timestamptz NOT NULL,
 enabled boolean NOT NULL,expected_revision int NOT NULL,revision int NOT NULL,
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
ALTER TABLE farm_v2_terrace.random_opt_in_gate_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.random_opt_in_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.random_opt_in_receipt_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_opt_in_gate_v1,farm_v2_terrace.random_opt_in_v1,farm_v2_terrace.random_opt_in_receipt_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.set_random_opt_in_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_seated_at timestamptz,p_enabled boolean,p_expected_revision int
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $setter$
DECLARE old farm_v2_terrace.random_opt_in_receipt_v1%ROWTYPE; current_revision int; current_week date; closed boolean; now_ timestamptz;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_seated_at IS NULL OR NOT isfinite(p_seated_at) OR p_enabled IS NULL
 OR p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 2147483646
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/random-opt-in','OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO old FROM farm_v2_terrace.random_opt_in_receipt_v1 WHERE (actor_id,request_key)=(p_actor,p_request);
 IF FOUND THEN
  IF (old.week,old.team_id,old.seated_at,old.enabled,old.expected_revision)
   IS DISTINCT FROM (p_week,p_team,p_seated_at,p_enabled,p_expected_revision)
  THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status','ok','enabled',old.enabled,'revision',old.revision);
 END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 s WHERE
  (s.week,s.team_id,s.role,s.role_ordinal,s.occupant_id,s.seated_at)=(p_week,p_team,'captain',1,p_actor,p_seated_at)
  FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','captain_required'); END IF;
 now_:=clock_timestamp();
 SELECT c.week,c.weekly_closed INTO current_week,closed FROM farm_v2_terrace.week_clock_v1(now_) c;
 IF current_week IS DISTINCT FROM p_week OR closed IS DISTINCT FROM false OR p_seated_at>now_
 THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 SELECT revision INTO current_revision FROM farm_v2_terrace.random_opt_in_v1
  WHERE (week,team_id,captain_id,seated_at)=(p_week,p_team,p_actor,p_seated_at);
 IF coalesce(current_revision,0)<>p_expected_revision THEN RETURN jsonb_build_object('status','revision_conflict'); END IF;
 INSERT INTO farm_v2_terrace.random_opt_in_v1 VALUES(p_week,p_team,p_actor,p_seated_at,p_enabled,p_expected_revision+1)
 ON CONFLICT(week,team_id) DO UPDATE
 SET captain_id=excluded.captain_id,seated_at=excluded.seated_at,enabled=excluded.enabled,revision=excluded.revision;
 INSERT INTO farm_v2_terrace.random_opt_in_receipt_v1
 VALUES(p_actor,p_request,p_week,p_team,p_seated_at,p_enabled,p_expected_revision,p_expected_revision+1);
 RETURN jsonb_build_object('status','ok','enabled',p_enabled,'revision',p_expected_revision+1);
END $setter$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_random_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.set_random_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;

-- Exact source: 0015_farm_v2_terrace_random_recovery.candidate.sql SHA256 08f308cd6a72941e4a7b9b99fcd5b92164eaeb22a9de2ffe3e3694584b2f8e33 (outer tx omitted)
-- Private, closed coordinator journal. No upstream mutation or runtime access.

CREATE TABLE farm_v2_terrace.random_recovery_v1(
 operation_id uuid PRIMARY KEY, actor_id uuid NOT NULL,request_key text NOT NULL CHECK(request_key~'^[A-Za-z0-9._:-]{1,120}$'),
 week date NOT NULL,team_id uuid NOT NULL,captain_id uuid NOT NULL CHECK(captain_id<>actor_id),
 captain_seated_at timestamptz NOT NULL CHECK(isfinite(captain_seated_at)),
 state text NOT NULL DEFAULT 'prepared' CHECK(state IN
  ('prepared','farm_reserved','core_existing','core_created','release_required',
   'compensation_required','core_reverted','completed','released')),
 UNIQUE(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1
);
CREATE UNIQUE INDEX random_recovery_one_pending_actor_v1 ON farm_v2_terrace.random_recovery_v1(actor_id)
 WHERE state NOT IN ('completed','released');
CREATE TABLE farm_v2_terrace.random_recovery_step_v1(
 operation_id uuid NOT NULL REFERENCES farm_v2_terrace.random_recovery_v1,
 step text NOT NULL,provider text NOT NULL CHECK(provider IN ('core','farm')),
 receipt_id text NOT NULL CHECK(receipt_id~'^[A-Za-z0-9._:-]{1,120}$'),confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(operation_id,step),UNIQUE(provider,receipt_id)
);
ALTER TABLE farm_v2_terrace.random_recovery_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.random_recovery_step_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_recovery_v1,farm_v2_terrace.random_recovery_step_v1
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Only a future trusted worker that looks up durable, definitive provider
-- receipts may call this. Missing/timeout is never a refusal or compensation
-- receipt. Reservation is not membership and the journal does not grant a seat.
CREATE FUNCTION farm_v2_terrace.record_random_recovery_step_v1(
 p_operation uuid,p_step text,p_provider text,p_receipt text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $record$
DECLARE s text;next_state text; prior record;
BEGIN
 SELECT state INTO s FROM farm_v2_terrace.random_recovery_v1
  WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_RANDOM_UNKNOWN_OPERATION'; END IF;
 SELECT provider,receipt_id INTO prior FROM farm_v2_terrace.random_recovery_step_v1
  WHERE (operation_id,step)=(p_operation,p_step);
 IF FOUND THEN
  IF (prior.provider,prior.receipt_id) IS DISTINCT FROM (p_provider,p_receipt)
   THEN RAISE EXCEPTION 'TERRACE_RANDOM_RECEIPT_CONFLICT'; END IF;
  RETURN s;
 END IF;
 next_state:=CASE
  WHEN s='prepared' AND (p_step,p_provider)=('farm_reserve','farm') THEN 'farm_reserved'
  WHEN s='prepared' AND (p_step,p_provider)=('farm_refuse_reserve','farm') THEN 'released'
  WHEN s='farm_reserved' AND (p_step,p_provider)=('core_existing','core') THEN 'core_existing'
  WHEN s='farm_reserved' AND (p_step,p_provider)=('core_create','core') THEN 'core_created'
  WHEN s='farm_reserved' AND (p_step,p_provider)=('core_refuse','core') THEN 'release_required'
  WHEN s IN ('core_existing','core_created') AND (p_step,p_provider)=('farm_admit','farm') THEN 'completed'
  WHEN s='core_existing' AND (p_step,p_provider)=('farm_refuse_admit','farm') THEN 'release_required'
  WHEN s='core_created' AND (p_step,p_provider)=('farm_refuse_admit','farm') THEN 'compensation_required'
  WHEN s='compensation_required' AND (p_step,p_provider)=('core_revert_created','core') THEN 'core_reverted'
  WHEN s IN ('release_required','core_reverted') AND (p_step,p_provider)=('farm_release','farm') THEN 'released'
 END;
 IF next_state IS NULL THEN RAISE EXCEPTION 'TERRACE_RANDOM_RECOVERY_ORDER'; END IF;
 INSERT INTO farm_v2_terrace.random_recovery_step_v1(operation_id,step,provider,receipt_id)
 VALUES(p_operation,p_step,p_provider,p_receipt);
 UPDATE farm_v2_terrace.random_recovery_v1 SET state=next_state WHERE operation_id=p_operation;
 RETURN next_state;
END $record$;
REVOKE ALL ON FUNCTION farm_v2_terrace.record_random_recovery_step_v1(uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Dispatch hints only: on restart, the same operation ID and provider
-- receipt must be used. The next step is not evidence of completion.
CREATE FUNCTION farm_v2_terrace.next_random_recovery_v1(p_operation uuid)
 RETURNS TABLE(provider text,action text,prerequisite_receipt text)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $next$
 SELECT (CASE WHEN r.state IN ('farm_reserved','compensation_required') THEN 'core' ELSE 'farm' END)::text,
  (CASE r.state
   WHEN 'prepared' THEN 'reserve'
   WHEN 'farm_reserved' THEN 'verify_and_add_friend'
   WHEN 'core_existing' THEN 'admit'
   WHEN 'core_created' THEN 'admit'
   WHEN 'compensation_required' THEN 'revert_created_friend'
   WHEN 'release_required' THEN 'release'
   WHEN 'core_reverted' THEN 'release'
  END)::text, s.receipt_id
 FROM farm_v2_terrace.random_recovery_v1 r
 LEFT JOIN farm_v2_terrace.random_recovery_step_v1 s ON s.operation_id=r.operation_id
 AND s.step=CASE r.state
  WHEN 'farm_reserved' THEN 'farm_reserve'
  WHEN 'core_existing' THEN 'core_existing'
  WHEN 'core_created' THEN 'core_create'
  WHEN 'compensation_required' THEN 'core_create'
  WHEN 'release_required' THEN 'farm_reserve'
  WHEN 'core_reverted' THEN 'farm_reserve' END
 WHERE r.operation_id=p_operation AND r.state NOT IN ('completed','released')
   AND (r.state='prepared' OR s.receipt_id IS NOT NULL);
$next$;
REVOKE ALL ON FUNCTION farm_v2_terrace.next_random_recovery_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact source: 0014_farm_v2_terrace_native_random_roster.candidate.sql SHA256 e7d44446241534340c0fdb7016ce21e56f7d2e067a457d488195b6e6164af769 (outer tx omitted)
-- Candidate only: private roster evidence, not authorization to allocate a seat.
-- No deed, capacity, rank ordering, seat assignment, or friendship writes.

CREATE FUNCTION farm_v2_terrace.random_roster_evidence_v1(p_actor uuid,p_week date,p_at timestamptz)
RETURNS TABLE(team_id uuid,captain_id uuid,captain_seated_at timestamptz,active_count int,free_seats int)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $evidence$
 SELECT tw.team_id,cap.occupant_id,cap.seated_at,r.active_count,r.free_seats
 FROM farm_v2_terrace.week_clock_v1(p_at) c
 JOIN farm_v2_terrace.team_weeks_v1 tw ON tw.week=c.week
 JOIN farm_v2_terrace.team_seats_v1 cap
  ON (cap.week,cap.team_id,cap.role,cap.role_ordinal)=(c.week,tw.team_id,'captain',1)
 JOIN farm_v2_terrace.random_opt_in_v1 o
  ON (o.week,o.team_id,o.captain_id,o.seated_at)=(cap.week,cap.team_id,cap.occupant_id,cap.seated_at)
 CROSS JOIN LATERAL (
  SELECT count(*) FILTER(WHERE s.occupant_id IS NOT NULL AND s.seated_at<=p_at
      AND public.farm_v2_identity_active(s.occupant_id) IS TRUE)::int active_count,
    count(*) FILTER(WHERE s.occupant_id IS NULL)::int free_seats,
    count(*) total_seats
  FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(c.week,tw.team_id)
 ) r
 WHERE isfinite(p_at) AND c.week=p_week AND NOT c.weekly_closed
  AND EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND enabled)
  AND public.farm_v2_identity_active(p_actor) IS TRUE AND public.farm_v2_identity_active(cap.occupant_id) IS TRUE
  AND o.enabled AND cap.occupant_id<>p_actor AND cap.seated_at<=p_at AND r.total_seats=50 AND r.free_seats>0
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s
    WHERE (s.week,s.team_id,s.occupant_id)=(c.week,tw.team_id,p_actor))
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j
    WHERE (j.week,j.team_id,j.actor_id)=(c.week,tw.team_id,p_actor))
  AND NOT EXISTS(SELECT FROM public.platform_friendships f
    WHERE (f.user_a_id,f.user_b_id,f.status)=(least(p_actor,cap.occupant_id),greatest(p_actor,cap.occupant_id),'blocked'));
$evidence$;
-- Even runtime must not call a snapshot as an allocation decision. A later
-- fully authorized allocator must recheck every condition under native locks.
REVOKE ALL ON FUNCTION farm_v2_terrace.random_roster_evidence_v1(uuid,date,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Exact original native identity, or a later immutable weekly snapshot
-- established by the genuine paid continuation receipt. No name inference.
CREATE FUNCTION farm_v2_terrace.native_ordinary_team_identity_exists_v1(p_week date,p_team uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $identity$
DECLARE ok boolean;
BEGIN
 IF p_week IS NULL OR p_team IS NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(p_week,p_team)) THEN RETURN true; END IF;
 IF to_regclass('farm_v2_terrace.weekly_team_identity_v1') IS NULL THEN RETURN false; END IF;
 EXECUTE 'SELECT EXISTS(SELECT FROM farm_v2_terrace.weekly_team_identity_v1 i WHERE (i.week,i.team_id)=($1,$2) AND i.name_key IS NOT NULL)' INTO ok USING p_week,p_team;
 RETURN coalesce(ok,false);
END $identity$;
REVOKE ALL ON FUNCTION farm_v2_terrace.native_ordinary_team_identity_exists_v1(date,uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Approved 2026-12-13 handoff ordering: active Name Deed teams (1–49),
-- ordinary teams (2–49), then fewest active members, random among ties.
-- The trusted caller chooses whether the separately gated Name Deed feature
-- is available. No client-supplied team/time and no friendship mutation here.
CREATE FUNCTION farm_v2_terrace.pick_native_random_candidate_v1(p_actor uuid,p_week date,p_name_deed_enabled boolean)
RETURNS TABLE(team_id uuid,captain_id uuid,captain_seated_at timestamptz,active_count int,free_seats int,is_name_deed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $pick$
DECLARE stamp timestamptz:=clock_timestamp();
BEGIN
 IF p_actor IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR p_name_deed_enabled IS NULL
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 OR to_regclass('farm_v2_terrace.random_recovery_v1') IS NULL THEN RETURN; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.random_recovery_v1 r WHERE r.actor_id=p_actor AND r.state NOT IN ('completed','released'))
 OR NOT EXISTS(SELECT FROM generate_series(1,3) g(lane)
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.week,j.actor_id,j.lane)=(p_week,p_actor,g.lane))
   AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(p_week,p_actor,g.lane))) THEN RETURN; END IF;
 IF to_regprocedure('farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)') IS NULL THEN
  IF p_name_deed_enabled THEN RETURN; END IF;
  RETURN QUERY SELECT r.team_id,r.captain_id,r.captain_seated_at,r.active_count,r.free_seats,false
   FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,stamp) r
   WHERE r.active_count BETWEEN 2 AND 49 AND farm_v2_terrace.native_ordinary_team_identity_exists_v1(p_week,r.team_id)
   ORDER BY r.active_count,random() LIMIT 1;
  RETURN;
 END IF;
 RETURN QUERY SELECT r.team_id,r.captain_id,r.captain_seated_at,r.active_count,r.free_seats,d.owner_id IS NOT NULL
  FROM farm_v2_terrace.random_roster_evidence_v1(p_actor,p_week,stamp) r
  LEFT JOIN LATERAL farm_v2_terrace.read_current_name_deed_v1(r.team_id,p_week,stamp) d
   ON (d.owner_id,d.captain_seated_at)=(r.captain_id,r.captain_seated_at)
  WHERE (p_name_deed_enabled AND d.owner_id IS NOT NULL AND r.active_count BETWEEN 1 AND 49)
   OR (d.owner_id IS NULL AND r.active_count BETWEEN 2 AND 49 AND farm_v2_terrace.native_ordinary_team_identity_exists_v1(p_week,r.team_id))
  ORDER BY (d.owner_id IS NOT NULL) DESC,r.active_count,random() LIMIT 1;
END $pick$;
REVOKE ALL ON FUNCTION farm_v2_terrace.pick_native_random_candidate_v1(uuid,date,boolean)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact source: Core b50fc0d4:qa/farm-batch-candidate/terrace-random-native-friend-receipt.review.sql SHA256 f3983bd2f9321a59b704a54a3bf53b18a08a6f189ebaea03d04771b6e1dbf1ae (outer tx omitted)
-- Closed owner-review candidate. The Farm-only bridge must verify provider
-- receipts before using these invoker functions. No service/client grants.

DO $install$
BEGIN
 IF current_setting('farm_v2.terrace_random_friend_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('public.farm_v2_assert_friend_capacity(uuid,uuid)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('public.platform_friendships') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_FRIEND_AUTHORITY_REQUIRED'; END IF;
END $install$;
CREATE SCHEMA farm_terrace_random_friend;
REVOKE ALL ON SCHEMA farm_terrace_random_friend FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE farm_terrace_random_friend.gate(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_terrace_random_friend.gate(singleton) VALUES (true);
CREATE TABLE farm_terrace_random_friend.receipt(
 operation_id uuid PRIMARY KEY,actor_id uuid NOT NULL,captain_id uuid NOT NULL CHECK(captain_id<>actor_id),
 team_id uuid NOT NULL,week date NOT NULL,captain_seated_at timestamptz NOT NULL,
 farm_reserve_receipt text NOT NULL UNIQUE,core_receipt uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 state text NOT NULL CHECK(state IN ('existing','created','reverted','confirmed','confirmed_existing','refused')),
 edge_stamp timestamptz,edge_xid xid8,edge_location tid,
 refuse_reason text CHECK(refuse_reason IN ('FRIEND_CAPACITY_FULL','FRIEND_NOT_ELIGIBLE')),
 farm_refuse_receipt text UNIQUE,core_revert_receipt uuid UNIQUE,farm_admit_receipt text UNIQUE,
 CHECK((state IN ('existing','confirmed_existing','refused'))=(edge_xid IS NULL)),
 CHECK((state='refused')=(refuse_reason IS NOT NULL)),
 CHECK((state IN ('confirmed','confirmed_existing'))=(farm_admit_receipt IS NOT NULL)),
 CHECK((state='reverted')=(farm_refuse_receipt IS NOT NULL AND core_revert_receipt IS NOT NULL))
);
ALTER TABLE farm_terrace_random_friend.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_terrace_random_friend.receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_terrace_random_friend FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION farm_terrace_random_friend.ensure_friend(
 p_op uuid,p_actor uuid,p_captain uuid,p_team uuid,p_week date,p_term timestamptz,p_reserve text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $rpc$
DECLARE old farm_terrace_random_friend.receipt%ROWTYPE; a uuid; b uuid; edge record; stamp timestamptz;
BEGIN
 IF p_op IS NULL OR p_actor IS NULL OR p_captain IS NULL OR p_actor=p_captain OR p_team IS NULL
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_term IS NULL OR NOT isfinite(p_term) OR p_term>clock_timestamp()
 OR p_reserve IS NULL OR p_reserve !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace_random_friend/'||p_op::text,0));
 SELECT r.* INTO old FROM farm_terrace_random_friend.receipt r WHERE operation_id=p_op FOR UPDATE;
 IF FOUND THEN
  IF (old.actor_id,old.captain_id,old.team_id,old.week,old.captain_seated_at,old.farm_reserve_receipt)
  IS DISTINCT FROM (p_actor,p_captain,p_team,p_week,p_term,p_reserve)
  THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status',old.state,'receipt',old.core_receipt)||CASE WHEN old.state='refused' THEN jsonb_build_object('reason',old.refuse_reason) ELSE '{}'::jsonb END;
 END IF;
 PERFORM FROM farm_terrace_random_friend.gate WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF public.farm_v2_identity_active(p_actor) IS NOT TRUE OR public.farm_v2_identity_active(p_captain) IS NOT TRUE
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 a:=least(p_actor,p_captain); b:=greatest(p_actor,p_captain);
 -- As in the isolated native transaction: legacy inserts do not take
 -- the same capacity lock, so fail fast rather than count stale pairs.
 BEGIN
  LOCK TABLE public.platform_friendships IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('status','retryable_busy');
 END;
 SELECT f.status,f.blocked_by_user_id INTO edge FROM public.platform_friendships f
 WHERE (f.user_a_id,f.user_b_id)=(a,b) FOR UPDATE;
 IF FOUND THEN
  IF edge.status<>'active' OR edge.blocked_by_user_id IS NOT NULL THEN
   INSERT INTO farm_terrace_random_friend.receipt(operation_id,actor_id,captain_id,team_id,week,captain_seated_at,farm_reserve_receipt,state,refuse_reason)
   VALUES(p_op,p_actor,p_captain,p_team,p_week,p_term,p_reserve,'refused','FRIEND_NOT_ELIGIBLE') RETURNING * INTO old;
   RETURN jsonb_build_object('status','refused','receipt',old.core_receipt,'reason',old.refuse_reason);
  END IF;
  -- Another unfinished operation's provisional edge is not a preexisting friend.
  IF EXISTS(SELECT FROM farm_terrace_random_friend.receipt q WHERE q.state='created'
    AND (least(q.actor_id,q.captain_id),greatest(q.actor_id,q.captain_id))=(a,b))
  THEN RETURN jsonb_build_object('status','retryable_busy'); END IF;
  INSERT INTO farm_terrace_random_friend.receipt(operation_id,actor_id,captain_id,team_id,week,captain_seated_at,farm_reserve_receipt,state)
  VALUES(p_op,p_actor,p_captain,p_team,p_week,p_term,p_reserve,'existing') RETURNING * INTO old;
 ELSE
  BEGIN
   PERFORM public.farm_v2_assert_friend_capacity(a,b);
  EXCEPTION WHEN raise_exception THEN
   -- Only the existing authority's definitive capacity rejection becomes a
   -- durable refusal. Other SQL/transport/source failures remain uncertain.
   IF SQLERRM IS DISTINCT FROM 'FRIEND_CAPACITY_FULL' THEN RAISE; END IF;
   INSERT INTO farm_terrace_random_friend.receipt(operation_id,actor_id,captain_id,team_id,week,captain_seated_at,farm_reserve_receipt,state,refuse_reason)
   VALUES(p_op,p_actor,p_captain,p_team,p_week,p_term,p_reserve,'refused','FRIEND_CAPACITY_FULL') RETURNING * INTO old;
   RETURN jsonb_build_object('status','refused','receipt',old.core_receipt,'reason',old.refuse_reason);
  END;
  stamp:=clock_timestamp();
  INSERT INTO public.platform_friendships(user_a_id,user_b_id,status,created_at,updated_at)
  VALUES(a,b,'active',stamp,stamp) RETURNING ctid INTO edge;
  INSERT INTO farm_terrace_random_friend.receipt(operation_id,actor_id,captain_id,team_id,week,captain_seated_at,farm_reserve_receipt,state,edge_stamp,edge_xid,edge_location)
  VALUES(p_op,p_actor,p_captain,p_team,p_week,p_term,p_reserve,'created',stamp,pg_current_xact_id(),edge.ctid) RETURNING * INTO old;
 END IF;
 RETURN jsonb_build_object('status',old.state,'receipt',old.core_receipt)||CASE WHEN old.state='refused' THEN jsonb_build_object('reason',old.refuse_reason) ELSE '{}'::jsonb END;
END $rpc$;

-- The authenticated Farm bridge must attest the exact definitive Farm refusal,
-- not a network error. No generic delete, and no compensating an existing edge.
CREATE FUNCTION farm_terrace_random_friend.revert_created(
 p_op uuid,p_core uuid,p_farm_refuse text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $rpc$
DECLARE r farm_terrace_random_friend.receipt%ROWTYPE; removed integer; current_fuid numeric; origin_fuid numeric;
BEGIN
 IF p_op IS NULL OR p_core IS NULL OR p_farm_refuse IS NULL OR p_farm_refuse !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace_random_friend/'||p_op::text,0));
 SELECT q.* INTO r FROM farm_terrace_random_friend.receipt q WHERE operation_id=p_op FOR UPDATE;
 IF NOT FOUND OR r.core_receipt<>p_core OR r.state NOT IN ('created','reverted') OR p_farm_refuse=r.farm_reserve_receipt
 THEN RETURN jsonb_build_object('status','not_owned'); END IF;
 IF r.state='reverted' THEN
  IF r.farm_refuse_receipt<>p_farm_refuse THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  RETURN jsonb_build_object('status','reverted','receipt',r.core_revert_receipt);
 END IF;
 current_fuid:=pg_current_xact_id()::text::numeric; origin_fuid:=r.edge_xid::text::numeric;
 IF current_fuid<origin_fuid OR current_fuid-origin_fuid>=2147483648
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- xmin + physical row location + original timestamps/status all have to
 -- match the owned write. Freeze/rewrites/changes are uncertainty, not deletion.
 DELETE FROM public.platform_friendships f WHERE
 (f.user_a_id,f.user_b_id)=(least(r.actor_id,r.captain_id),greatest(r.actor_id,r.captain_id))
 AND f.status='active' AND f.blocked_by_user_id IS NULL AND f.created_at=r.edge_stamp AND f.updated_at=r.edge_stamp
 AND f.xmin::text=mod(origin_fuid,4294967296)::text AND f.ctid=r.edge_location;
 GET DIAGNOSTICS removed=ROW_COUNT;
 IF removed<>1 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 UPDATE farm_terrace_random_friend.receipt q SET state='reverted',farm_refuse_receipt=p_farm_refuse,
  core_revert_receipt=gen_random_uuid() WHERE q.operation_id=p_op RETURNING q.* INTO r;
 RETURN jsonb_build_object('status','reverted','receipt',r.core_revert_receipt);
END $rpc$;
-- Trusted coordinator only: first read the exact durable Farm native admission
-- AND its provider ACK through its protected identity. The deterministic ACK
-- string is a correlation value, not an authentication credential.
CREATE FUNCTION farm_terrace_random_friend.confirm_admitted(
 p_op uuid,p_core uuid,p_farm_admit text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $rpc$
DECLARE r farm_terrace_random_friend.receipt%ROWTYPE;
BEGIN
 IF p_op IS NULL OR p_core IS NULL OR p_farm_admit IS DISTINCT FROM 'admit:'||p_op::text
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace_random_friend/'||p_op::text,0));
 SELECT q.* INTO r FROM farm_terrace_random_friend.receipt q WHERE q.operation_id=p_op FOR UPDATE;
 IF NOT FOUND OR r.core_receipt<>p_core OR r.state IN ('reverted','refused') THEN RETURN jsonb_build_object('status','not_owned'); END IF;
 IF r.state IN ('created','existing') THEN
  UPDATE farm_terrace_random_friend.receipt q
  SET state=CASE r.state WHEN 'created' THEN 'confirmed' ELSE 'confirmed_existing' END,farm_admit_receipt=p_farm_admit
  WHERE q.operation_id=p_op RETURNING q.* INTO r;
 END IF;
 IF r.farm_admit_receipt IS DISTINCT FROM p_farm_admit THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
 RETURN jsonb_build_object('status','confirmed','receipt',r.core_receipt,'farmReceipt',r.farm_admit_receipt);
END $rpc$;
REVOKE ALL ON FUNCTION farm_terrace_random_friend.ensure_friend(uuid,uuid,uuid,uuid,date,timestamptz,text),
 farm_terrace_random_friend.revert_created(uuid,uuid,text), farm_terrace_random_friend.confirm_admitted(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Exact source: farm-terrace-random-dual-db-admission.candidate.sql SHA256 74fef5bcda9e4767d8c331eb19bbef4b4b99d4aa925d7c7e5532eba189cd3703 (outer tx omitted)
-- Closed owner-review candidate. No runtime grant, HTTP mount or friendship write.

DO $install$
BEGIN
 IF current_setting('farm_v2.terrace_random_admission_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_terrace.next_random_recovery_v1(uuid)') IS NULL
 OR to_regprocedure('farm_v2_terrace.week_clock_v1(timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_ADMISSION_OWNER_REVIEW_REQUIRED'; END IF;
END $install$;
CREATE TABLE farm_v2_terrace.random_dual_db_admission_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
INSERT INTO farm_v2_terrace.random_dual_db_admission_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.random_dual_db_admission_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_dual_db_admission_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Same approved class at selection, reservation and final seat lock. A Name Deed
-- team with just its active captain is admissible; ordinary teams still require
-- two active members. A disabled Name Deed gate never silently downgrades an
-- already-assigned Name Deed team into the ordinary class.
CREATE FUNCTION farm_v2_terrace.random_admission_member_floor_v1(p_team uuid,p_week date,p_captain uuid,p_term timestamptz,p_at timestamptz)
 RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $floor$
DECLARE deed boolean; gate boolean;
BEGIN
 IF to_regprocedure('farm_v2_terrace.read_current_name_deed_v1(uuid,date,timestamptz)') IS NULL THEN RETURN 2; END IF;
 EXECUTE 'select exists(select from farm_v2_terrace.read_current_name_deed_v1($1,$2,$3) d where (d.owner_id,d.captain_seated_at)=($4,$5))' INTO deed USING p_team,p_week,p_at,p_captain,p_term;
 IF deed IS DISTINCT FROM true THEN RETURN 2; END IF;
 IF to_regclass('farm_v2_terrace.name_deed_purchase_gate_v1') IS NULL THEN RETURN 50; END IF;
 EXECUTE 'select enabled from farm_v2_terrace.name_deed_purchase_gate_v1 where singleton for share' INTO gate;
 RETURN CASE WHEN gate IS TRUE THEN 1 ELSE 50 END;
END $floor$;
REVOKE ALL ON FUNCTION farm_v2_terrace.random_admission_member_floor_v1(uuid,date,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Trusted coordinator prep only: accepts a server-selected exact roster tuple,
-- never a player-selected team. The existing auth permit, captain tenure, opt-in,
-- open week, native seat and lane checks all run before the durable receipt.
-- This is only a reserved intent, never a seat or a Core friendship success.
CREATE FUNCTION farm_v2_terrace.reserve_random_dual_db_intent_v1(
 p_operation uuid,p_actor uuid,p_attempt uuid,p_request text,p_week date,p_team uuid,p_captain uuid,p_term timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $reserve$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; stamp timestamptz; w record; receipt text; state_ text; identity_ok boolean;
BEGIN
 IF p_operation IS NULL OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL OR p_captain IS NULL OR p_captain=p_actor
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_week IS NULL OR NOT isfinite(p_week)
 OR p_term IS NULL OR NOT isfinite(p_term) OR current_setting('transaction_isolation')<>'read committed'
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
 (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r WHERE (r.actor_id,r.request_key)=(p_actor,p_request) FOR UPDATE;
 IF FOUND THEN
  SELECT j.receipt_id INTO receipt FROM farm_v2_terrace.random_recovery_step_v1 j WHERE (j.operation_id,j.step,j.provider)=(op.operation_id,'farm_reserve','farm');
  IF NOT FOUND OR receipt IS DISTINCT FROM 'reserve:'||op.operation_id::text THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','reserved_intent','operationId',op.operation_id,'receipt',receipt,'teamId',op.team_id,'captainId',op.captain_id,'week',op.week,'captainSeatedAt',op.captain_seated_at,'state',op.state);
 END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.random_recovery_v1 r WHERE r.actor_id=p_actor AND r.state NOT IN ('completed','released'))
 THEN RETURN jsonb_build_object('status','pending'); END IF;
 PERFORM FROM farm_v2_terrace.random_dual_db_admission_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_available'); END IF;
 PERFORM FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(p_week,p_team) FOR SHARE;
 IF NOT FOUND THEN
  IF to_regprocedure('farm_v2_terrace.native_ordinary_team_identity_exists_v1(date,uuid)') IS NULL THEN RETURN jsonb_build_object('status','not_available'); END IF;
  EXECUTE 'select farm_v2_terrace.native_ordinary_team_identity_exists_v1($1,$2)' INTO identity_ok USING p_week,p_team;
  IF identity_ok IS NOT TRUE THEN RETURN jsonb_build_object('status','not_available'); END IF;
 END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 c WHERE (c.week,c.team_id,c.role,c.role_ordinal,c.occupant_id,c.seated_at)=(p_week,p_team,'captain',1,p_captain,p_term) FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_captain) IS NOT TRUE THEN RETURN jsonb_build_object('status','not_available'); END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_v1 o WHERE (o.week,o.team_id,o.captain_id,o.seated_at)=(p_week,p_team,p_captain,p_term) AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_available'); END IF;
 stamp:=clock_timestamp(); SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);
 IF w.week IS DISTINCT FROM p_week OR w.weekly_closed IS DISTINCT FROM false OR p_term>stamp
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(p_week,p_team,p_actor))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.week,r.team_id,r.actor_id)=(p_week,p_team,p_actor) OR (r.actor_id,r.request_id)=(p_actor,p_request))
 OR (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_week,p_team))<>50
 OR (SELECT count(*) FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NOT NULL AND s.seated_at<=stamp AND public.farm_v2_identity_active(s.occupant_id) IS TRUE) NOT BETWEEN farm_v2_terrace.random_admission_member_floor_v1(p_team,p_week,p_captain,p_term,stamp) AND 49
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(p_week,p_team) AND s.occupant_id IS NULL)
 OR NOT EXISTS(SELECT FROM generate_series(1,3) g(lane)
  WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 r WHERE (r.week,r.actor_id,r.lane)=(p_week,p_actor,g.lane))
  AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(p_week,p_actor,g.lane)))
 THEN RETURN jsonb_build_object('status','not_available'); END IF;
 INSERT INTO farm_v2_terrace.random_recovery_v1(operation_id,actor_id,request_key,week,team_id,captain_id,captain_seated_at)
 VALUES(p_operation,p_actor,p_request,p_week,p_team,p_captain,p_term);
 receipt:='reserve:'||p_operation::text;
 state_:=farm_v2_terrace.record_random_recovery_step_v1(p_operation,'farm_reserve','farm',receipt);
 IF state_ IS DISTINCT FROM 'farm_reserved' THEN RAISE EXCEPTION 'TERRACE_RANDOM_PROVIDER_RECEIPT_MISMATCH'; END IF;
 RETURN jsonb_build_object('status','reserved_intent','operationId',p_operation,'receipt',receipt,'teamId',p_team,'captainId',p_captain,'week',p_week,'captainSeatedAt',p_term,'state',state_);
END $reserve$;
REVOKE ALL ON FUNCTION farm_v2_terrace.reserve_random_dual_db_intent_v1(uuid,uuid,uuid,text,date,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Trusted final admission code must call this in its actual seat transaction;
-- these locks last to COMMIT. The receipt claim is never accepted from a player.
-- Returns only a locked seat candidate, not an admission or success receipt.
CREATE FUNCTION farm_v2_terrace.lock_random_dual_db_seat_v1(p_operation uuid,p_core_receipt text)
RETURNS TABLE(week date,team_id uuid,actor_id uuid,request_key text,lane smallint,seat_no smallint)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $lock$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; w record; stamp timestamptz; lane_ smallint; seat_ smallint; seats integer; members integer; identity_ok boolean;
BEGIN
 IF p_operation IS NULL OR p_core_receipt IS NULL OR length(p_core_receipt)>120
 OR current_setting('transaction_isolation')<>'read committed' THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.random_dual_db_admission_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_gate_v1 g WHERE g.singleton AND g.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r WHERE r.operation_id=p_operation;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||op.actor_id::text,0));
 SELECT r.* INTO op FROM farm_v2_terrace.random_recovery_v1 r WHERE r.operation_id=p_operation FOR UPDATE;
 IF NOT FOUND OR op.state NOT IN ('core_existing','core_created') THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.next_random_recovery_v1(p_operation) n
  WHERE (n.provider,n.action,n.prerequisite_receipt)=('farm','admit',p_core_receipt);
 IF NOT FOUND OR public.farm_v2_identity_active(op.actor_id) IS NOT TRUE
 OR public.farm_v2_identity_active(op.captain_id) IS NOT TRUE THEN RETURN; END IF;

 PERFORM FROM farm_v2_terrace.team_weeks_v1 t WHERE (t.week,t.team_id)=(op.week,op.team_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (i.week,i.team_id)=(op.week,op.team_id) FOR SHARE;
 IF NOT FOUND THEN
  IF to_regprocedure('farm_v2_terrace.native_ordinary_team_identity_exists_v1(date,uuid)') IS NULL THEN RETURN; END IF;
  EXECUTE 'select farm_v2_terrace.native_ordinary_team_identity_exists_v1($1,$2)' INTO identity_ok USING op.week,op.team_id;
  IF identity_ok IS NOT TRUE THEN RETURN; END IF;
 END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 c WHERE
  (c.week,c.team_id,c.role,c.role_ordinal,c.occupant_id,c.seated_at)=(op.week,op.team_id,'captain',1,op.captain_id,op.captain_seated_at) FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM farm_v2_terrace.random_opt_in_v1 o WHERE
  (o.week,o.team_id,o.captain_id,o.seated_at)=(op.week,op.team_id,op.captain_id,op.captain_seated_at) AND o.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 stamp:=clock_timestamp();
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);
 IF w.week IS DISTINCT FROM op.week OR w.weekly_closed IS DISTINCT FROM false OR op.captain_seated_at>stamp THEN RETURN; END IF;

 IF EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(op.week,op.team_id,op.actor_id))
 OR EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE
  (j.week,j.team_id,j.actor_id)=(op.week,op.team_id,op.actor_id) OR (j.actor_id,j.request_id)=(op.actor_id,op.request_key))
 THEN RETURN; END IF;
 SELECT count(*)::int,count(*) FILTER (WHERE s.occupant_id IS NOT NULL AND s.seated_at<=stamp
  AND public.farm_v2_identity_active(s.occupant_id) IS TRUE)::int INTO seats,members
 FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id)=(op.week,op.team_id);
 IF seats<>50 OR members NOT BETWEEN farm_v2_terrace.random_admission_member_floor_v1(op.team_id,op.week,op.captain_id,op.captain_seated_at,stamp) AND 49 THEN RETURN; END IF;

 SELECT g.lane INTO lane_ FROM generate_series(1,3) g(lane)
 WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_admission_receipts_v1 j WHERE (j.week,j.actor_id,j.lane)=(op.week,op.actor_id,g.lane))
 AND NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.occupant_id,s.occupant_team_lane)=(op.week,op.actor_id,g.lane))
 ORDER BY g.lane LIMIT 1;
 IF lane_ IS NULL THEN RETURN; END IF;
 SELECT s.seat_no INTO seat_ FROM farm_v2_terrace.team_seats_v1 s
 WHERE (s.week,s.team_id)=(op.week,op.team_id) AND s.occupant_id IS NULL
 ORDER BY s.seat_no LIMIT 1 FOR UPDATE;
 IF seat_ IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT op.week,op.team_id,op.actor_id,op.request_key,lane_,seat_;
END $lock$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_random_dual_db_seat_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact source: farm-terrace-native-random-confirmed-admit.candidate.sql SHA256 5c42fd93ccae15c084220d28d34d42edd133513c747873f8832e6d1760615580 (outer tx omitted)
-- Owner-review only. Existing ordinary create/direct join functions are untouched.
-- The trusted paired coordinator alone may confirm a definitive Core provider
-- receipt in the existing journal. Never substitute a request header or timeout.

DO $install$
BEGIN
 IF current_setting('farm_v2.terrace_random_confirmed_admit_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR to_regprocedure('farm_v2_terrace.lock_random_dual_db_seat_v1(uuid,text)') IS NULL
 OR to_regprocedure('farm_v2_terrace.record_random_recovery_step_v1(uuid,text,text,text)') IS NULL
 OR to_regclass('public.farm_v2_authorization_attempt') IS NULL
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass
   AND conname='team_admission_receipts_v1_admission_kind_check' AND contype='c'
   AND pg_get_expr(conbin,conrelid) IN (
    '(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text]))',
    '(admission_kind = ANY (ARRAY[''ordinary_create''::text, ''direct_join''::text]))',
    '(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text, ''ordinary_renewal''::text]))'))
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_NATIVE_ADMIT_BASELINE_REQUIRED'; END IF;
END $install$;

DO $kinds$ DECLARE prior_ text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO prior_ FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass AND conname='team_admission_receipts_v1_admission_kind_check' AND contype='c';
 ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 DROP CONSTRAINT team_admission_receipts_v1_admission_kind_check;
 IF prior_='(admission_kind = ANY (ARRAY[''direct_join''::text, ''ordinary_create''::text, ''ordinary_renewal''::text]))' THEN
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ADD CONSTRAINT team_admission_receipts_v1_admission_kind_check CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_random','ordinary_renewal'));
 ELSE
  ALTER TABLE farm_v2_terrace.team_admission_receipts_v1 ADD CONSTRAINT team_admission_receipts_v1_admission_kind_check CHECK(admission_kind IN ('direct_join','ordinary_create','ordinary_random'));
 END IF;
END $kinds$;

CREATE FUNCTION farm_v2_terrace.admit_confirmed_random_pair_v1(p_operation uuid,p_actor uuid,p_attempt uuid,p_core_receipt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='250ms' AS $admit$
DECLARE op farm_v2_terrace.random_recovery_v1%ROWTYPE; r farm_v2_terrace.team_admission_receipts_v1%ROWTYPE;
 s record; farm_receipt text; final_state text;
BEGIN
 IF p_operation IS NULL OR p_actor IS NULL OR p_attempt IS NULL OR p_core_receipt IS NULL
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT q.* INTO op FROM farm_v2_terrace.random_recovery_v1 q
  WHERE (q.operation_id,q.actor_id)=(p_operation,p_actor) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 -- The provider receipt is first recorded by the trusted dual-store caller;
 -- querying the journal here does not manufacture a friend confirmation.
 PERFORM FROM farm_v2_terrace.random_recovery_step_v1 j WHERE j.operation_id=p_operation
  AND j.step IN ('core_create','core_existing') AND (j.provider,j.receipt_id)=('core',p_core_receipt::text);
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT j.* INTO r FROM farm_v2_terrace.team_admission_receipts_v1 j
 WHERE (j.actor_id,j.request_id)=(p_actor,op.request_key);
 IF FOUND THEN
  IF op.state<>'completed' OR r.admission_kind<>'ordinary_random' OR (r.week,r.team_id) IS DISTINCT FROM (op.week,op.team_id)
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  SELECT j.receipt_id INTO farm_receipt FROM farm_v2_terrace.random_recovery_step_v1 j
   WHERE (j.operation_id,j.step,j.provider)=(p_operation,'farm_admit','farm');
  IF NOT FOUND OR farm_receipt IS DISTINCT FROM 'admit:'||p_operation::text
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','joined','operationId',p_operation,'receipt',farm_receipt,'teamId',r.team_id,'week',r.week,'seat',r.seat_no);
 END IF;

 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,op.request_key,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT seat.* INTO s FROM farm_v2_terrace.lock_random_dual_db_seat_v1(p_operation,p_core_receipt::text) seat;
 -- A closed gate, stale week, unavailable seat, or ambiguous provider result
 -- never creates a definitive refusal/compensation authorization.
 IF NOT FOUND OR (s.week,s.team_id,s.actor_id,s.request_key) IS DISTINCT FROM (op.week,op.team_id,p_actor,op.request_key)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 UPDATE farm_v2_terrace.team_seats_v1 t SET occupant_id=p_actor,occupant_team_lane=s.lane,seated_at=clock_timestamp()
  WHERE (t.week,t.team_id,t.seat_no)=(s.week,s.team_id,s.seat_no) AND t.occupant_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_RANDOM_SEAT_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no,admission_kind)
 VALUES (p_actor,op.request_key,s.week,s.team_id,s.lane,s.seat_no,'ordinary_random');
 farm_receipt:='admit:'||p_operation::text;
 final_state:=farm_v2_terrace.record_random_recovery_step_v1(p_operation,'farm_admit','farm',farm_receipt);
 IF final_state IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'TERRACE_RANDOM_PROVIDER_RECEIPT_MISMATCH'; END IF;
 RETURN jsonb_build_object('status','joined','operationId',p_operation,'receipt',farm_receipt,'teamId',s.team_id,'week',s.week,'seat',s.seat_no);
END $admit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.admit_confirmed_random_pair_v1(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact source: terrace-native-colocated-random-release.candidate.sql SHA256 540f16476fab4058620557e1eaf472377f658f2e4872b1c7fd9557b52bc1c28a (outer tx omitted)
-- Closed exact same-database adapter. Install only after catalog proves BOTH
-- native Farm and canonical Core friendship capacity/edge authority are colocated.
-- No provider is exposed; each existing owner-only receipt executes in ONE tx.

DO $guard$
DECLARE cap regprocedure:=to_regprocedure('public.farm_v2_assert_friend_capacity(uuid,uuid)');
  cap_read regprocedure:=to_regprocedure('public.farm_v2_friend_capacity(uuid)'); owner_ oid;
BEGIN
 SELECT oid INTO owner_ FROM pg_roles WHERE rolname=current_user;
 IF current_user<>session_user OR owner_ IS NULL OR cap IS NULL OR cap_read IS NULL
 OR coalesce(current_setting('farm_v2.terrace_core_assert_source_sha256',true),'') !~ '^[0-9a-f]{64}$'
 OR coalesce(current_setting('farm_v2.terrace_core_capacity_source_sha256',true),'') !~ '^[0-9a-f]{64}$'
 OR encode(sha256(convert_to(pg_get_functiondef(cap),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_assert_source_sha256',true)
 OR encode(sha256(convert_to(pg_get_functiondef(cap_read),'UTF8')),'hex') IS DISTINCT FROM current_setting('farm_v2.terrace_core_capacity_source_sha256',true)
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN(cap,cap_read) AND proowner<>owner_)
 OR to_regclass('public.platform_friendships') IS NULL OR to_regclass('public.farm_v2_paid_operations') IS NULL
 OR to_regprocedure('farm_v2_terrace.pick_native_random_candidate_v1(uuid,date,boolean)') IS NULL
 OR to_regprocedure('farm_v2_terrace.reserve_random_dual_db_intent_v1(uuid,uuid,uuid,text,date,uuid,uuid,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.admit_confirmed_random_pair_v1(uuid,uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('farm_terrace_random_friend.ensure_friend(uuid,uuid,uuid,uuid,date,timestamptz,text)') IS NULL
 OR to_regprocedure('farm_terrace_random_friend.confirm_admitted(uuid,uuid,text)') IS NULL
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_dual_db_admission_gate_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_terrace_random_friend.gate WHERE singleton AND NOT enabled)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 THEN RAISE EXCEPTION 'TERRACE_COLOCATED_RANDOM_CLOSED_AUTHORITY_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.random_colocated_gate_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.random_colocated_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.random_colocated_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.random_colocated_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.match_native_colocated_team_v1(p_actor uuid,p_attempt uuid,p_request text,p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='250ms' AS $match$
DECLARE prior farm_v2_terrace.team_admission_receipts_v1%ROWTYPE; picked record; w record; deed_on boolean:=false;
 reserved jsonb; friend jsonb; admitted jsonb; confirmed jsonb; core_id uuid; result_state text;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_week IS NULL OR NOT isfinite(p_week)
 OR extract(isodow FROM p_week)<>1 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE (a.id,a.user_id,a.request_id,a.action,a.state)=
  (p_attempt,p_actor::text,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE (p.id,p.user_id,p.request_id,p.action,p.state)=
  (p_attempt,p_actor,p_request,'POST:/farm/v2/terrace/team/match','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/team-admission/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.team_admission_receipts_v1 WHERE (actor_id,request_id)=(p_actor,p_request);
 IF FOUND THEN
  IF prior.week<>p_week OR prior.admission_kind<>'ordinary_random' THEN RETURN jsonb_build_object('status','intent_conflict'); END IF;
  -- For this adapter, success must prove the exact committed Core+Farm receipt.
  IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_recovery_v1 r JOIN farm_terrace_random_friend.receipt f ON f.operation_id=r.operation_id
     WHERE (r.actor_id,r.request_key,r.week,r.team_id,r.state)=(p_actor,p_request,p_week,prior.team_id,'completed')
       AND (f.actor_id,f.week,f.team_id)=(p_actor,p_week,prior.team_id) AND f.state IN ('confirmed','confirmed_existing')
       AND f.farm_admit_receipt='admit:'||r.operation_id::text)
  THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
  RETURN jsonb_build_object('status','joined','teamId',prior.team_id,'week',prior.week,'seat',prior.seat_no);
 END IF;
 PERFORM FROM farm_v2_terrace.random_colocated_gate_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(clock_timestamp());
 IF w.week IS DISTINCT FROM p_week OR w.weekly_closed IS DISTINCT FROM false THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 IF to_regclass('farm_v2_terrace.name_deed_purchase_gate_v1') IS NOT NULL THEN
   EXECUTE 'SELECT enabled FROM farm_v2_terrace.name_deed_purchase_gate_v1 WHERE singleton FOR SHARE' INTO deed_on;
 END IF;
 SELECT * INTO picked FROM farm_v2_terrace.pick_native_random_candidate_v1(p_actor,p_week,coalesce(deed_on,false));
 IF NOT FOUND THEN RETURN jsonb_build_object('status','no_candidate'); END IF;
 -- The prior Farm reservation takes the native team lock, exact captain tenure,
 -- opt-in and free seat lane checks. Core capacity/edge authority is unchanged.
 -- Any nonconfirmed result AFTER preparation rolls back every local provider
 -- write in this subtransaction. No compensation or timeout-driven deletes.
 BEGIN
  reserved:=farm_v2_terrace.reserve_random_dual_db_intent_v1(p_attempt,p_actor,p_attempt,p_request,p_week,picked.team_id,picked.captain_id,picked.captain_seated_at);
  IF reserved->>'status' IS DISTINCT FROM 'reserved_intent' OR reserved->>'operationId' IS DISTINCT FROM p_attempt::text
     OR reserved->>'receipt' IS DISTINCT FROM ('reserve:'||p_attempt::text) THEN RAISE EXCEPTION 'RESERVATION_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  friend:=farm_terrace_random_friend.ensure_friend(p_attempt,p_actor,picked.captain_id,picked.team_id,p_week,picked.captain_seated_at,reserved->>'receipt');
  IF friend->>'status'='refused' AND friend->>'reason' IN ('FRIEND_CAPACITY_FULL','FRIEND_NOT_ELIGIBLE') THEN
   RAISE EXCEPTION '%',friend->>'reason' USING ERRCODE='P0002'; END IF;
  IF friend->>'status' NOT IN ('created','existing') OR friend->>'receipt' IS NULL THEN RAISE EXCEPTION 'CORE_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  core_id:=(friend->>'receipt')::uuid;
  result_state:=farm_v2_terrace.record_random_recovery_step_v1(p_attempt,CASE WHEN friend->>'status'='created' THEN 'core_create' ELSE 'core_existing' END,'core',core_id::text);
  IF result_state IS DISTINCT FROM (CASE WHEN friend->>'status'='created' THEN 'core_created' ELSE 'core_existing' END) THEN RAISE EXCEPTION 'CORE_RECEIPT_NOT_CONFIRMED'; END IF;
  admitted:=farm_v2_terrace.admit_confirmed_random_pair_v1(p_attempt,p_actor,p_attempt,core_id);
  IF admitted->>'status' IS DISTINCT FROM 'joined' OR admitted->>'operationId' IS DISTINCT FROM p_attempt::text
     OR admitted->>'receipt' IS DISTINCT FROM 'admit:'||p_attempt::text OR admitted->>'teamId' IS DISTINCT FROM picked.team_id::text
     OR admitted->>'week' IS DISTINCT FROM p_week::text THEN RAISE EXCEPTION 'FARM_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  confirmed:=farm_terrace_random_friend.confirm_admitted(p_attempt,core_id,admitted->>'receipt');
  IF confirmed->>'status' IS DISTINCT FROM 'confirmed' OR confirmed->>'receipt' IS DISTINCT FROM core_id::text OR confirmed->>'farmReceipt' IS DISTINCT FROM admitted->>'receipt'
  THEN RAISE EXCEPTION 'CORE_FINAL_NOT_CONFIRMED' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('status','joined','teamId',admitted->'teamId','week',admitted->'week','seat',admitted->'seat');
 EXCEPTION WHEN no_data_found THEN
  IF SQLERRM='FRIEND_CAPACITY_FULL' THEN RETURN jsonb_build_object('status','friend_capacity_full');
  ELSIF SQLERRM='FRIEND_NOT_ELIGIBLE' THEN RETURN jsonb_build_object('status','friend_not_eligible');
  ELSE RETURN jsonb_build_object('status','unconfirmed'); END IF;
 END;
END $match$;
REVOKE ALL ON FUNCTION farm_v2_terrace.match_native_colocated_team_v1(uuid,uuid,text,date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.match_native_colocated_team_v1(uuid,uuid,text,date) TO farm_v2_runtime;
-- Runtime can only read its own captain tenure(s), never a roster, and the
-- raw opt-in setter is replaced by one narrow permit-bound wrapper.
CREATE FUNCTION farm_v2_terrace.read_native_random_status_v1(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $status$
DECLARE w record; stamp timestamptz:=statement_timestamp(); captains jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.random_colocated_gate_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.random_dual_db_admission_gate_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_terrace_random_friend.gate WHERE singleton AND enabled) THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO w FROM farm_v2_terrace.week_clock_v1(stamp);
 IF w.weekly_closed IS DISTINCT FROM false OR w.week IS NULL THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('teamId',s.team_id,'seatedAt',s.seated_at,'enabled',coalesce(o.enabled,false),'revision',coalesce(o.revision,0)) ORDER BY s.team_id),'[]') INTO captains
 FROM farm_v2_terrace.team_seats_v1 s LEFT JOIN farm_v2_terrace.random_opt_in_v1 o ON (o.week,o.team_id,o.captain_id,o.seated_at)=(s.week,s.team_id,s.occupant_id,s.seated_at)
 WHERE (s.week,s.occupant_id,s.role,s.role_ordinal)=(w.week,p_actor,'captain',1) AND s.seated_at<=stamp;
 RETURN jsonb_build_object('status','ok','week',w.week,'captains',captains);
END $status$;
CREATE FUNCTION farm_v2_terrace.set_native_random_opt_in_with_attempt_v1(p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_tenure timestamptz,p_enabled boolean,p_revision int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $setter$
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE (p.id,p.user_id,p.request_id,p.action,p.state)=(p_attempt,p_actor,p_request,'POST:/farm/v2/terrace/team/random-opt-in','OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 -- Existing setter validates authorization attempt, actor, current captain seat,
 -- exact scope, revision, request key, and preserves replay before gating.
 RETURN farm_v2_terrace.set_random_opt_in_v1(p_actor,p_attempt,p_request,p_team,p_week,p_tenure,p_enabled,p_revision);
END $setter$;
REVOKE ALL ON FUNCTION farm_v2_terrace.set_random_opt_in_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_random_status_v1(uuid),farm_v2_terrace.set_native_random_opt_in_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_random_status_v1(uuid),farm_v2_terrace.set_native_random_opt_in_with_attempt_v1(uuid,uuid,text,uuid,date,timestamptz,boolean,int) TO farm_v2_runtime;


DO $closed$ BEGIN
 IF EXISTS(SELECT FROM farm_v2_terrace.random_colocated_gate_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace.random_opt_in_gate_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace.random_dual_db_admission_gate_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_terrace_random_friend.gate WHERE enabled)
 THEN RAISE EXCEPTION 'TERRACE_RANDOM_INSTALL_MUST_REMAIN_CLOSED'; END IF;
END $closed$;
COMMIT;
