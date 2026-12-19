-- Synthetic-only Farm QA DDL, migrated from d6c5088. No runtime grants, credentials, actors or live data.
DO $farm_qa_new$
BEGIN
 EXECUTE $owner_ddl$
-- Farm friend-batch owner-only isolated acceptance. Source 3b333386436f1cb866194587d7657ef296c9c8f0.
DO $farm_acceptance$
BEGIN
 PERFORM pg_catalog.set_config('search_path','pg_catalog,public',true);
 PERFORM pg_catalog.set_config('lock_timeout','2s',true);
 IF current_setting('transaction_isolation')<>'read committed' OR NOT (current_database()='farm_friend_trade_qa'
 AND session_user='neondb_owner' AND current_user=session_user
 AND current_setting('server_version_num')::int/10000=18
 AND EXISTS(SELECT FROM pg_database WHERE datname='neondb' AND datallowconn)
 AND EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user)
 AND NOT EXISTS(SELECT FROM pg_database d CROSS JOIN LATERAL
   aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 AND (SELECT count(*) FROM pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='sweet-rain-50764830') OR
        (name='neon.branch_id' AND setting='br-red-pond-bidf0s14')))=2)
 THEN RAISE EXCEPTION 'FARM_FRIEND_ACCEPTANCE_EXACT_TARGET_REQUIRED'; END IF;
 IF EXISTS(SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
 OR EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
 OR length(encode(pg_catalog.sha256(convert_to('abc','UTF8')),'hex')) IS DISTINCT FROM 64
 THEN RAISE EXCEPTION 'FARM_FRIEND_ACCEPTANCE_PRISTINE_REQUIRED'; END IF;
 EXECUTE $ddl$ -- lib/db/migrations/0001_farm_v2_authority_reconciliation.sql
CREATE TABLE public.farm_v2_authorization_attempt (
 id uuid PRIMARY KEY, user_id text NOT NULL, request_id text NOT NULL, action text NOT NULL,
 state text NOT NULL CHECK(state IN ('OPEN','SETTLED','FENCED')), created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz,
 core_settled_at timestamptz
);
CREATE INDEX farm_v2_authorization_outstanding ON public.farm_v2_authorization_attempt(user_id) WHERE core_settled_at IS NULL;
-- lib/db/migrations/0002_farm_v2_game_baseline.sql
CREATE TABLE public.farm_v2_player_state (
 user_id text PRIMARY KEY,
 first_farm_entered_at timestamptz,
 effective_paid_crystals integer NOT NULL DEFAULT 0,
 access_state jsonb NOT NULL,
 warehouse_state jsonb NOT NULL,
 mission_state jsonb NOT NULL,
 pet_state jsonb NOT NULL,
 farmer_state jsonb NOT NULL,
 chaos_seed_state jsonb,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.farm_v2_land (
 user_id text NOT NULL,
 land_id integer NOT NULL,
 lifecycle text NOT NULL,
 access_active boolean NOT NULL,
 planted_quantity integer NOT NULL DEFAULT 0,
 planted_at timestamptz,
 matures_at timestamptz,
 version bigint NOT NULL DEFAULT 0,
 PRIMARY KEY (user_id, land_id)
);
ALTER TABLE public.farm_v2_player_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_land ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.farm_v2_mutation (
 request_id text NOT NULL,
 user_id text NOT NULL,
 action text NOT NULL,
 response jsonb,
 transaction_state text NOT NULL DEFAULT 'PENDING',
 wallet_direction text,
 wallet_currency text,
 wallet_amount integer,
 wallet_transaction jsonb,
 failure_code text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id, request_id)
);
-- qa/farm-friend-core-fence-stage/farm-batch-pair-discovery.review.sql
-- Farm-side review migration. Apply only after role and version review. No grants.
CREATE TABLE public.farm_v2_friend_batch_pair_v1 (
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_authorization_attempt(id),
 target_operation_id uuid UNIQUE NOT NULL REFERENCES public.farm_v2_authorization_attempt(id),
 actor_id uuid NOT NULL, target_id uuid NOT NULL, parent_id uuid NOT NULL,
 request_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
 day_start bigint NOT NULL CHECK(day_start>=0), created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(actor_id<>target_id AND operation_id<>target_operation_id)
);
ALTER TABLE public.farm_v2_friend_batch_pair_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_friend_batch_pair_v1 FROM PUBLIC;
CREATE INDEX ON public.farm_v2_friend_batch_pair_v1(actor_id,request_id);

-- deploy/farm-v2-api/migrations/farm-friend-batch-pair-candidate-v1-up.sql
-- Candidate owner-private lock. Depends on reviewed batch-pair discovery and
-- canonical authorization/mutation tables. No caller/runtime grants or seeds.
CREATE TABLE public.farm_v2_friend_batch_candidate_scope_v1 (
 marker uuid PRIMARY KEY,
 farm_project text NOT NULL CHECK(farm_project='prj_yHLoOaazys2QKouxgRwWox4czYRy'),
 farm_environment text NOT NULL CHECK(farm_environment='env_ipzMyDtOnvju28ePF9cVmgfgchoZ'),
 core_project text NOT NULL CHECK(core_project='prj_0hL06cdlv0cUn60xaEjjWDinuEw0'),
 core_environment text NOT NULL CHECK(core_environment='env_0ynBqxdAfE95jcjJxxEDaJBQaEn7'),
 farm_host text NOT NULL CHECK(farm_host ~ '^[a-z0-9-]+\.vercel\.app$' AND farm_host !~ '(gwim8ol3j|r4kvz0i8s)'),
 core_host text NOT NULL CHECK(core_host ~ '^[a-z0-9-]+\.vercel\.app$' AND core_host !~ '(gwim8ol3j|r4kvz0i8s)'),
 farm_deployment text NOT NULL CHECK(farm_deployment ~ '^dpl_[A-Za-z0-9]+$'),
 core_deployment text NOT NULL CHECK(core_deployment ~ '^dpl_[A-Za-z0-9]+$'),
 farm_source text NOT NULL CHECK(farm_source ~ '^[a-f0-9]{40}$' AND farm_source NOT IN
 ('dffa2e70c4cf82d6cfde19625873ece6ff2aca93','37973daf6ea43e505b72725ee5b2613dad0ce805')),
 core_source text NOT NULL CHECK(core_source ~ '^[a-f0-9]{40}$' AND core_source<>'8a7f21d216fb4f75f75caf5af30994604823cf90'),
 valid_until_ms bigint NOT NULL CHECK(valid_until_ms>0), enabled boolean NOT NULL DEFAULT false,
 CHECK(farm_host<>core_host AND farm_deployment<>core_deployment)
);
-- The release marker is shared for the batch; this owner-only roster has an
-- exact ordered actor/target row for each allowed child. Revoking without
-- deleting the historic row preserves recovery's exact scope join.
CREATE TABLE public.farm_v2_friend_batch_candidate_member_v1 (
 marker uuid NOT NULL REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 actor_id uuid NOT NULL, target_id uuid NOT NULL, enabled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(marker,actor_id,target_id),
 CHECK(actor_id<>target_id),
 CHECK(actor_id NOT IN ('27c600af-0d47-402f-bcb8-ad34679a2acc','8d4355a2-dd91-4392-b1f8-12b9ec52d4fc')
 AND target_id NOT IN ('27c600af-0d47-402f-bcb8-ad34679a2acc','8d4355a2-dd91-4392-b1f8-12b9ec52d4fc'))
);
CREATE TABLE public.farm_v2_friend_batch_candidate_hold_v1 (
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_batch_pair_v1(operation_id),
 target_operation_id uuid UNIQUE NOT NULL, marker uuid NOT NULL REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 actor_id uuid NOT NULL, target_id uuid NOT NULL, parent_id uuid NOT NULL, child_key text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')), day_start bigint NOT NULL,
 farm_deployment text NOT NULL, core_deployment text NOT NULL, farm_source text NOT NULL, core_source text NOT NULL,
 required_members integer NOT NULL CHECK(required_members=CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END),
 signed_grant_digest text NOT NULL UNIQUE CHECK(signed_grant_digest ~ '^[a-f0-9]{64}$'),
 -- Written exclusively by the trusted verifier of an exact Core signed hold;
 -- no default/fallback to the pre-Core local OPEN pair.
 valid_until_ms bigint NOT NULL CHECK(valid_until_ms>0), held boolean NOT NULL,
 FOREIGN KEY(marker,actor_id,target_id) REFERENCES public.farm_v2_friend_batch_candidate_member_v1
);
CREATE TABLE public.farm_v2_friend_batch_candidate_commit_v1 (
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_batch_candidate_hold_v1,
 actor_id uuid NOT NULL, target_id uuid NOT NULL, child_key text NOT NULL, kind text NOT NULL,
 day_start bigint NOT NULL, expires_ms bigint NOT NULL, UNIQUE(actor_id,child_key)
);
ALTER TABLE public.farm_v2_friend_batch_candidate_scope_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_friend_batch_candidate_member_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_friend_batch_candidate_hold_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_friend_batch_candidate_commit_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_friend_batch_candidate_scope_v1,public.farm_v2_friend_batch_candidate_member_v1,
 public.farm_v2_friend_batch_candidate_hold_v1,
 public.farm_v2_friend_batch_candidate_commit_v1 FROM PUBLIC;

CREATE FUNCTION public.farm_v2_friend_batch_candidate_native_target_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $target$
 SELECT current_database()='farm_friend_trade_qa'
 AND session_user='neondb_owner' AND current_user=session_user
 AND current_setting('server_version_num')::int/10000=18
 AND EXISTS(SELECT FROM pg_database WHERE datname='neondb' AND datallowconn)
 AND EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user)
 AND NOT EXISTS(SELECT FROM pg_database d CROSS JOIN LATERAL
   aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 AND (SELECT count(*) FROM pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='sweet-rain-50764830') OR
        (name='neon.branch_id' AND setting='br-red-pond-bidf0s14')))=2
$target$;
CREATE FUNCTION public.farm_v2_friend_batch_candidate_day_v1(p_at timestamptz) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $clock$
 SELECT (extract(epoch FROM ((date_trunc('day',(p_at AT TIME ZONE 'Asia/Taipei') - interval '5 hours')
 + interval '5 hours') AT TIME ZONE 'Asia/Taipei'))*1000)::bigint
$clock$;

-- Deferred: a fence-only transaction cannot succeed, and waiting across
-- expiry/05:00 after the original lock cannot post any associated mutation.
CREATE FUNCTION public.farm_v2_friend_batch_validate_candidate_commit_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $finish$
DECLARE t timestamptz:=clock_timestamp();
BEGIN
 IF (extract(epoch FROM t)*1000)>=NEW.expires_ms OR public.farm_v2_friend_batch_candidate_day_v1(t)<>NEW.day_start
 OR NOT EXISTS(SELECT 1 FROM public.farm_v2_mutation
 WHERE user_id=NEW.actor_id::text AND request_id=NEW.child_key
 AND action='FRIEND:'||NEW.kind||':'||NEW.target_id::text||':AUTO'
 AND response IS NOT NULL AND transaction_state='COMPLETED')
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_COMMIT_FENCED'; END IF;
 RETURN NULL;
END $finish$;
CREATE CONSTRAINT TRIGGER farm_v2_friend_candidate_commit_guard
 AFTER INSERT ON public.farm_v2_friend_batch_candidate_commit_v1 DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION public.farm_v2_friend_batch_validate_candidate_commit_v1();

CREATE FUNCTION public.farm_v2_friend_batch_lock_pair_candidate_v1(
 p_marker uuid,p_farm_deployment text,p_core_deployment text,p_actor uuid,p_target uuid,
 p_parent uuid,p_child text,p_kind text,p_day_start bigint,p_actor_permit uuid,p_target_permit uuid,p_expires_ms bigint
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $locked$
DECLARE
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
 h public.farm_v2_friend_batch_candidate_hold_v1%ROWTYPE;
 a public.farm_v2_authorization_attempt%ROWTYPE;
 home text; sem text; child_hash text; child_uuid text; t timestamptz;
BEGIN
 IF NOT public.farm_v2_friend_batch_candidate_native_target_v1()
 OR current_setting('transaction_isolation')<>'read committed'
 OR p_marker IS NULL OR p_farm_deployment IS NULL OR p_core_deployment IS NULL OR p_actor IS NULL OR p_target IS NULL
 OR p_parent IS NULL OR p_child IS NULL OR p_kind IS NULL OR p_kind NOT IN ('ASSIST','BORROW')
 OR p_day_start IS NULL OR p_actor_permit IS NULL OR p_target_permit IS NULL OR p_expires_ms IS NULL
 OR p_actor=p_target OR p_actor_permit=p_target_permit THEN RETURN false; END IF;
 home:=lower(p_kind);
 -- Byte-identical with JSON.stringify([namespace,actor,parent,target]) for normalized UUIDs.
 sem:=format('["farm.v2.%s.all.v1","%s","%s","%s"]',home,p_actor,p_parent,p_target);
 child_hash:=encode(sha256(convert_to(sem,'UTF8')),'hex');
 child_uuid:=substr(child_hash,1,8)||'-'||substr(child_hash,9,4)||'-4'||substr(child_hash,14,3)
 ||'-8'||substr(child_hash,18,3)||'-'||substr(child_hash,21,12);
 IF p_child<>format('farm-%s-all:%s:%s',home,p_day_start,child_uuid) THEN RETURN false; END IF;

 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=p_marker FOR SHARE;
 IF NOT FOUND OR NOT s.enabled OR (s.farm_deployment,s.core_deployment)
 IS DISTINCT FROM (p_farm_deployment,p_core_deployment) THEN RETURN false; END IF;
 PERFORM 1 FROM public.farm_v2_friend_batch_candidate_member_v1
 WHERE (marker,actor_id,target_id)=(p_marker,p_actor,p_target) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.farm_v2_friend_batch_pair_v1 WHERE
 (operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start)=
 (p_actor_permit,p_target_permit,p_actor,p_target,p_parent,p_child,p_kind,p_day_start) FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO h FROM public.farm_v2_friend_batch_candidate_hold_v1 WHERE operation_id=p_actor_permit FOR UPDATE;
 IF NOT FOUND OR NOT h.held OR (h.target_operation_id,h.marker,h.actor_id,h.target_id,h.parent_id,h.child_key,h.kind,h.day_start,
 h.farm_deployment,h.core_deployment,h.farm_source,h.core_source) IS DISTINCT FROM
 (p_target_permit,p_marker,p_actor,p_target,p_parent,p_child,p_kind,p_day_start,
  p_farm_deployment,p_core_deployment,s.farm_source,s.core_source)
 OR p_expires_ms<>least(s.valid_until_ms,h.valid_until_ms) THEN RETURN false; END IF;
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt WHERE id IN(p_actor_permit,p_target_permit)
 ORDER BY user_id,id FOR SHARE LOOP
  IF a.state<>'OPEN' OR a.settled_at IS NOT NULL OR a.core_settled_at IS NOT NULL
  OR a.request_id<>p_child OR a.action<>'FRIEND:'||p_kind
  OR a.user_id<>(CASE WHEN a.id=p_actor_permit THEN p_actor::text ELSE p_target::text END)
  THEN RETURN false; END IF;
 END LOOP;
 -- The durable journal's FKs guarantee both exact rows exist; their locks
 -- prevent release/fencing until the caller's atomic mutation ends.
 -- A pre-existing receipt or out-of-transaction reservation never authorizes
 -- movement. The canonical wrapper inserts this PENDING row before execute.
 PERFORM 1 FROM public.farm_v2_mutation
 WHERE user_id=p_actor::text AND request_id=p_child
 AND action='FRIEND:'||p_kind||':'||p_target::text||':AUTO'
 AND response IS NULL AND transaction_state='PENDING'
 AND xmin::text=(pg_current_xact_id()::text::numeric % 4294967296)::text FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 t:=clock_timestamp();
 IF (extract(epoch FROM t)*1000)>=p_expires_ms OR public.farm_v2_friend_batch_candidate_day_v1(t)<>p_day_start
 THEN RETURN false; END IF;
 INSERT INTO public.farm_v2_friend_batch_candidate_commit_v1
 VALUES(p_actor_permit,p_actor,p_target,p_child,p_kind,p_day_start,p_expires_ms) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $locked$;
REVOKE ALL ON FUNCTION public.farm_v2_friend_batch_candidate_native_target_v1(),
 public.farm_v2_friend_batch_candidate_day_v1(timestamptz),public.farm_v2_friend_batch_validate_candidate_commit_v1(),
 public.farm_v2_friend_batch_lock_pair_candidate_v1(uuid,text,text,uuid,uuid,uuid,text,text,bigint,uuid,uuid,bigint)
 FROM PUBLIC;

-- deploy/farm-v2-api/migrations/farm-friend-batch-held-owner-sink-v1-up.sql
-- Candidate-only exact verified transcript sink. Apply only after the
-- multi-target private lock migration. No hosted keys, rows, roles or grants.
LOCK TABLE public.farm_v2_friend_batch_candidate_hold_v1 IN ACCESS EXCLUSIVE MODE;
DO $upgrade$ BEGIN
 IF EXISTS(SELECT 1 FROM public.farm_v2_friend_batch_candidate_hold_v1)
 THEN RAISE EXCEPTION 'CANDIDATE_PRE_SINK_HOLDS_REQUIRE_REVIEW'; END IF;
END $upgrade$;
CREATE TABLE public.farm_v2_friend_batch_candidate_verifier_v1 (
 marker uuid PRIMARY KEY REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 key_id text NOT NULL CHECK(key_id ~ '^[a-f0-9]{64}$'),
 UNIQUE(marker,key_id)
);
ALTER TABLE public.farm_v2_friend_batch_candidate_verifier_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_friend_batch_candidate_verifier_v1 FROM PUBLIC;
ALTER TABLE public.farm_v2_friend_batch_candidate_hold_v1
 ADD COLUMN signing_key_id text NOT NULL,
 ADD COLUMN signed_issued_at_ms bigint NOT NULL CHECK(signed_issued_at_ms>=0),
 ADD CONSTRAINT candidate_hold_verifier_fk FOREIGN KEY(marker,signing_key_id)
 REFERENCES public.farm_v2_friend_batch_candidate_verifier_v1(marker,key_id);

-- Privileged ingress from the dedicated owner verifier, AFTER signature
-- verification. The SQL does not accept a claim to have verified a signature
-- from an untrusted role and never receives the compact grant or private key.
CREATE FUNCTION public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(
 p_binding jsonb,p_digest text,p_farm_source text,p_core_source text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $bind$
<<hold_binding>>
DECLARE
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
 old public.farm_v2_friend_batch_candidate_hold_v1%ROWTYPE;
 a public.farm_v2_authorization_attempt%ROWTYPE;
 m uuid; actor uuid; peer uuid; parent uuid; first_op uuid; second_op uuid;
 child text; kind text; key_id text; required int; day_start bigint; issued bigint; until_ms bigint;
 h text; child_expected text; sampled timestamptz;
BEGIN
 IF NOT public.farm_v2_friend_batch_candidate_native_target_v1() OR current_user<>session_user
 OR current_user::regrole::oid<>(SELECT relowner FROM pg_class WHERE oid='public.farm_v2_friend_batch_candidate_hold_v1'::regclass)
 OR current_setting('transaction_isolation')<>'read committed'
 OR coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' OR coalesce(p_farm_source,'') !~ '^[a-f0-9]{40}$'
 OR coalesce(p_core_source,'') !~ '^[a-f0-9]{40}$' OR jsonb_typeof(p_binding) IS DISTINCT FROM 'object'
 OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_binding) k) IS DISTINCT FROM
 ARRAY['actorId','audience','coreDeployment','dayStart','farmDeployment','issuedAtMs','issuerOrigin','keyId','kind','marker',
 'operationId','parentId','requestId','required','targetId','targetOperationId','validUntilMs']
 THEN RETURN NULL; END IF;
 BEGIN
  m:=(p_binding->>'marker')::uuid; actor:=(p_binding->>'actorId')::uuid; peer:=(p_binding->>'targetId')::uuid;
  parent:=(p_binding->>'parentId')::uuid; first_op:=(p_binding->>'operationId')::uuid;
  second_op:=(p_binding->>'targetOperationId')::uuid; child:=p_binding->>'requestId';
  kind:=p_binding->>'kind'; key_id:=p_binding->>'keyId'; required:=(p_binding->>'required')::int;
  day_start:=(p_binding->>'dayStart')::bigint; issued:=(p_binding->>'issuedAtMs')::bigint;
  until_ms:=(p_binding->>'validUntilMs')::bigint;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
 END;
 IF m IS NULL OR actor IS NULL OR peer IS NULL OR parent IS NULL OR first_op IS NULL OR second_op IS NULL
 OR actor=peer OR first_op=second_op OR child IS NULL OR kind IS NULL OR kind NOT IN ('ASSIST','BORROW')
 OR key_id IS NULL OR key_id !~ '^[a-f0-9]{64}$'
 OR required IS DISTINCT FROM (CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END)
 OR day_start IS NULL OR day_start<0 OR issued IS NULL OR until_ms IS NULL
 OR issued<day_start OR until_ms<=issued OR until_ms::numeric-issued>60000
 OR until_ms::numeric-day_start>86400000 THEN RETURN NULL; END IF;
 h:=encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',lower(kind),actor,parent,peer),'UTF8')),'hex');
 child_expected:=format('farm-%s-all:%s:%s-%s-4%s-8%s-%s',lower(kind),day_start,substr(h,1,8),substr(h,9,4),
 substr(h,14,3),substr(h,18,3),substr(h,21,12));
 IF child<>child_expected THEN RETURN NULL; END IF;

 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=m FOR SHARE;
 IF NOT FOUND OR NOT s.enabled OR p_binding->>'issuerOrigin' IS DISTINCT FROM 'https://'||s.core_host
 OR p_binding->>'farmDeployment' IS DISTINCT FROM s.farm_deployment OR p_binding->>'audience' IS DISTINCT FROM s.farm_deployment
 OR p_binding->>'coreDeployment' IS DISTINCT FROM s.core_deployment
 OR (s.farm_source,s.core_source) IS DISTINCT FROM (p_farm_source,p_core_source)
 THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.farm_v2_friend_batch_candidate_verifier_v1 v WHERE v.marker=m AND v.key_id=hold_binding.key_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.farm_v2_friend_batch_candidate_member_v1
 WHERE (marker,actor_id,target_id)=(m,actor,peer) AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Serialize signed grants for a child, never another target and never
 -- either of the original cross-service session authorization locks.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-friend-candidate-hold-v1:'||actor::text||':'||child,0));
 PERFORM 1 FROM public.farm_v2_friend_batch_pair_v1
 WHERE (operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,public.farm_v2_friend_batch_pair_v1.kind,public.farm_v2_friend_batch_pair_v1.day_start)=
 (first_op,second_op,actor,peer,parent,child,hold_binding.kind,
  hold_binding.day_start) FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 FOR a IN SELECT * FROM public.farm_v2_authorization_attempt WHERE id IN(first_op,second_op) ORDER BY user_id,id FOR SHARE LOOP
  IF a.state<>'OPEN' OR a.settled_at IS NOT NULL OR a.core_settled_at IS NOT NULL OR a.request_id<>child
  OR a.action<>'FRIEND:'||kind OR a.user_id<>(CASE WHEN a.id=first_op THEN actor::text ELSE peer::text END)
  THEN RETURN NULL; END IF;
 END LOOP;
 sampled:=clock_timestamp();
 IF (extract(epoch FROM sampled)*1000)<issued OR (extract(epoch FROM sampled)*1000)>=least(until_ms,s.valid_until_ms)
 OR public.farm_v2_friend_batch_candidate_day_v1(sampled)<>day_start THEN RETURN NULL; END IF;
 SELECT * INTO old FROM public.farm_v2_friend_batch_candidate_hold_v1 WHERE operation_id=first_op FOR UPDATE;
 IF FOUND THEN
  IF NOT old.held OR (old.signed_grant_digest,old.target_operation_id,old.marker,old.actor_id,old.target_id,
   old.parent_id,old.child_key,old.kind,old.day_start,old.farm_deployment,old.core_deployment,old.farm_source,old.core_source,
   old.required_members,old.valid_until_ms,old.signing_key_id,old.signed_issued_at_ms) IS DISTINCT FROM
   (p_digest,second_op,m,actor,peer,parent,child,kind,day_start,s.farm_deployment,s.core_deployment,p_farm_source,p_core_source,
   required,until_ms,key_id,issued) THEN RETURN NULL; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM public.farm_v2_friend_batch_candidate_hold_v1 x
    JOIN public.farm_v2_authorization_attempt aa ON aa.id=x.operation_id
    JOIN public.farm_v2_authorization_attempt bb ON bb.id=x.target_operation_id
    WHERE x.actor_id=actor AND x.child_key=child
    AND (aa.core_settled_at IS NULL OR bb.core_settled_at IS NULL))
  OR EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=actor::text AND request_id=child
            AND transaction_state='COMPLETED') THEN RETURN NULL; END IF;
  INSERT INTO public.farm_v2_friend_batch_candidate_hold_v1(operation_id,target_operation_id,marker,actor_id,
   target_id,parent_id,child_key,kind,day_start,farm_deployment,core_deployment,farm_source,core_source,required_members,
   signed_grant_digest,valid_until_ms,held,signing_key_id,signed_issued_at_ms)
  VALUES(first_op,second_op,m,actor,peer,parent,child,kind,day_start,s.farm_deployment,s.core_deployment,
   p_farm_source,p_core_source,required,p_digest,until_ms,true,key_id,issued) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 -- This return is provisional until the dedicated connection acknowledges
 -- COMMIT. Only then may the adapter expose a committed receipt internally.
 RETURN jsonb_build_object('digest',p_digest,'operationId',first_op,'validUntilMs',until_ms);
END $bind$;
REVOKE ALL ON FUNCTION public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)
 FROM PUBLIC;

ALTER TABLE public.farm_v2_authorization_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_mutation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 $ddl$;
 IF EXISTS(SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a WHERE n.nspname='public' AND a.grantee<>c.relowner)
 OR EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    WHERE n.nspname='public' AND a.grantee<>p.proowner)
 OR NOT public.farm_v2_friend_batch_candidate_native_target_v1()
 THEN RAISE EXCEPTION 'FARM_FRIEND_ACCEPTANCE_OWNER_ONLY_REQUIRED'; END IF;
 IF EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_scope_v1) OR EXISTS(SELECT FROM public.farm_v2_authorization_attempt) OR EXISTS(SELECT FROM public.farm_v2_mutation) THEN RAISE EXCEPTION 'FARM_FRIEND_FIXTURE_MUST_BE_EMPTY'; END IF;
END $farm_acceptance$;

 $owner_ddl$;
 EXECUTE $journal_ddl$
-- Unmounted exact acceptance DB review migration; no roles, grants or seeds.

DO $boundary$
BEGIN
 IF current_database()<>'farm_friend_trade_qa' OR current_user<>'neondb_owner'
 OR session_user<>current_user OR to_regprocedure('public.farm_v2_friend_batch_candidate_native_target_v1()') IS NULL
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_INSTALL_DENIED'; END IF;
 IF public.farm_v2_friend_batch_candidate_native_target_v1() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_INSTALL_DENIED'; END IF;
END $boundary$;
CREATE SCHEMA farm_v2_friend_candidate_journal_v1;
CREATE TABLE farm_v2_friend_candidate_journal_v1.batches(
 marker uuid NOT NULL REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 actor uuid NOT NULL, request_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
 plan jsonb NOT NULL, receipt jsonb, work_xid xid8, progress jsonb NOT NULL DEFAULT '{"successful":0,"skipped":0}',
 PRIMARY KEY(marker,actor,request_id),
 CHECK ((plan->>'actorId'=actor::text AND plan->>'requestId'=request_id::text AND
    coalesce(plan->>'kind','BORROW')=kind AND jsonb_typeof(plan->'targets')='array' AND
    jsonb_array_length(plan->'targets') BETWEEN CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END AND 512) IS TRUE),
 CHECK ((jsonb_typeof(progress->'successful')='number' AND jsonb_typeof(progress->'skipped')='number' AND
    (progress->>'successful') ~ '^[0-9]{1,3}$' AND (progress->>'skipped') ~ '^[0-9]{1,3}$' AND
    (progress->>'successful')::int+(progress->>'skipped')::int <= jsonb_array_length(plan->'targets')) IS TRUE),
 CHECK (receipt IS NULL OR ((receipt->>'status'='complete' AND receipt->'pending'='0'::jsonb AND
    jsonb_typeof(receipt->'successful')='number' AND jsonb_typeof(receipt->'skipped')='number' AND
    (receipt->>'successful') ~ '^[0-9]{1,3}$' AND (receipt->>'skipped') ~ '^[0-9]{1,3}$' AND
    (receipt->>'successful')::int+(receipt->>'skipped')::int=jsonb_array_length(plan->'targets')) IS TRUE))
);
ALTER TABLE farm_v2_friend_candidate_journal_v1.batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA farm_v2_friend_candidate_journal_v1 FROM PUBLIC;
REVOKE ALL ON TABLE farm_v2_friend_candidate_journal_v1.batches FROM PUBLIC;


-- Identical physical boundary after switching to SECURITY DEFINER. The entry
-- wrapper below authenticates session_user separately; the owner helper and
-- data are never granted to that login.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.target_is_owner_fixture()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $catalog$
 SELECT current_database()='farm_friend_trade_qa' AND current_user='neondb_owner'
 AND current_setting('server_version_num')::int/10000=18
 AND EXISTS(SELECT FROM pg_database WHERE datname='neondb' AND datallowconn)
 AND EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=current_user)
 AND NOT EXISTS(SELECT FROM pg_database d CROSS JOIN LATERAL
   aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 AND (SELECT count(*) FROM pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='sweet-rain-50764830') OR
        (name='neon.branch_id' AND setting='br-red-pond-bidf0s14')))=2
$catalog$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() FROM PUBLIC;

CREATE FUNCTION farm_v2_friend_candidate_journal_v1.apply(
 p_action text,p_marker uuid,p_farm_deployment text,p_core_deployment text,
 p_farm_source text,p_core_source text,p_farm_host text,p_core_host text,
 p_actor uuid,p_request uuid,p_kind text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE
 b farm_v2_friend_candidate_journal_v1.batches%ROWTYPE;
 day_ms bigint; success_count int; skip_count int; prev_success int; prev_skip int;
 locked boolean;
BEGIN
 IF farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() IS DISTINCT FROM true
 OR current_setting('transaction_isolation')<>'read committed'
 OR p_action IS NULL OR p_action NOT IN ('read','put','checkpoint','seal','lock','check-lock')
 OR p_marker IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('ASSIST','BORROW')
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_CLOSED'; END IF;
 IF NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_scope_v1 s
   WHERE (s.marker,s.farm_deployment,s.core_deployment,s.farm_source,s.core_source,s.farm_host,s.core_host)=
   (p_marker,p_farm_deployment,p_core_deployment,p_farm_source,p_core_source,p_farm_host,p_core_host)
   AND s.enabled AND floor(extract(epoch FROM clock_timestamp())*1000)<s.valid_until_ms)
 OR NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 m
   WHERE m.marker=p_marker AND m.actor_id=p_actor AND (p_action='read' OR m.enabled))
 THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_SCOPE'; END IF;
 day_ms:=public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp());
 SELECT * INTO b FROM farm_v2_friend_candidate_journal_v1.batches
 WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request);
 IF b.actor IS NOT NULL AND b.kind<>p_kind THEN RAISE EXCEPTION 'REQUEST_ID_ACTION_MISMATCH'; END IF;
 IF p_action IN ('lock','check-lock','checkpoint','seal') THEN
  IF b.actor IS NULL THEN RAISE EXCEPTION 'INVALID_BORROW_ALL_JOURNAL'; END IF;
  IF p_action='lock' THEN
   BEGIN
    PERFORM 1 FROM farm_v2_friend_candidate_journal_v1.batches
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN 'false'::jsonb; END IF;
    UPDATE farm_v2_friend_candidate_journal_v1.batches SET work_xid=pg_current_xact_id()
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request);
    RETURN 'true'::jsonb;
   EXCEPTION WHEN lock_not_available THEN
    RETURN 'false'::jsonb;
   END;
  END IF;
  -- The transaction's 64-bit XID stamps only via the row lock above; a
  -- later connection or transaction cannot reuse a prior stamp.
  locked:=coalesce(b.work_xid=pg_current_xact_id_if_assigned(),false);
  IF p_action='check-lock' THEN RETURN to_jsonb(locked); END IF;
  IF locked IS DISTINCT FROM true THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_LOCK_REQUIRED'; END IF;
  SELECT * INTO STRICT b FROM farm_v2_friend_candidate_journal_v1.batches
   WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) FOR UPDATE;
 END IF;
 IF p_action='put' AND b.actor IS NULL THEN
  IF p_payload->'dayStart' IS DISTINCT FROM to_jsonb(day_ms) THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
  IF jsonb_typeof(p_payload->'targets') IS DISTINCT FROM 'array' OR EXISTS(
   SELECT FROM jsonb_array_elements(p_payload->'targets') x
    CROSS JOIN LATERAL (SELECT encode(sha256(convert_to(format('["farm.v2.%s.all.v1","%s","%s","%s"]',
       lower(p_kind),p_actor,p_request,x->>'targetId'),'UTF8')),'hex') AS child_hash) h
    WHERE NOT EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_member_v1 m
     WHERE m.marker=p_marker AND m.actor_id=p_actor AND m.target_id::text=x->>'targetId' AND m.enabled)
      OR x->>'requestId' IS DISTINCT FROM format('%s-%s-4%s-8%s-%s',
       substr(h.child_hash,1,8),substr(h.child_hash,9,4),substr(h.child_hash,14,3),substr(h.child_hash,18,3),substr(h.child_hash,21,12))
  ) OR (SELECT count(DISTINCT x->>'targetId') FROM jsonb_array_elements(p_payload->'targets') x)
     <>jsonb_array_length(p_payload->'targets')
  THEN RAISE EXCEPTION 'FARM_FRIEND_CANDIDATE_JOURNAL_SCOPE'; END IF;
  INSERT INTO farm_v2_friend_candidate_journal_v1.batches(marker,actor,request_id,kind,plan)
    VALUES(p_marker,p_actor,p_request,p_kind,p_payload) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT b FROM farm_v2_friend_candidate_journal_v1.batches
    WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request);
  IF b.kind<>p_kind THEN RAISE EXCEPTION 'REQUEST_ID_ACTION_MISMATCH'; END IF;
 ELSIF p_action IN ('checkpoint','seal') THEN
  IF b.receipt IS NULL THEN
   success_count:=(p_payload->>'successful')::int; skip_count:=(p_payload->>'skipped')::int;
   prev_success:=(b.progress->>'successful')::int; prev_skip:=(b.progress->>'skipped')::int;
   IF p_action='checkpoint' THEN
    IF b.plan->'dayStart' IS DISTINCT FROM to_jsonb(day_ms) THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
    IF NOT ((success_count=prev_success+1 AND skip_count=prev_skip) OR
            (success_count=prev_success AND skip_count=prev_skip+1)) IS TRUE
    THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT'; END IF;
    UPDATE farm_v2_friend_candidate_journal_v1.batches SET progress=p_payload
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) RETURNING * INTO b;
   ELSE
    IF NOT (success_count>=prev_success AND skip_count>=prev_skip) IS TRUE THEN RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT'; END IF;
    UPDATE farm_v2_friend_candidate_journal_v1.batches SET receipt=p_payload
     WHERE (marker,actor,request_id)=(p_marker,p_actor,p_request) RETURNING * INTO b;
   END IF;
  ELSIF p_action='checkpoint' THEN
   RAISE EXCEPTION 'FARM_FRIEND_BATCH_CHECKPOINT_CONFLICT';
  END IF;
 END IF;
 IF b.actor IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('plan',b.plan,'progress',b.progress,'receipt',b.receipt);
END $fn$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.apply(text,uuid,text,text,text,text,text,text,uuid,uuid,text,jsonb) FROM PUBLIC;

-- Owner-issued, temporary capability; never feed a Core token/session here.
-- No role, seed or permission changes are part of this review migration.
CREATE FUNCTION farm_v2_friend_candidate_journal_v1.scope_fingerprint(
 p public.farm_v2_friend_batch_candidate_scope_v1
) RETURNS bytea LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $pins$
 SELECT sha256(convert_to(jsonb_build_array('qiankun-futian','fixed664-qa',p.marker,
  p.farm_project,p.core_project,p.farm_environment,p.core_environment,p.farm_host,p.core_host,
  p.farm_deployment,p.core_deployment,p.farm_source,p.core_source)::text,'UTF8'))
$pins$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.scope_fingerprint(
 public.farm_v2_friend_batch_candidate_scope_v1) FROM PUBLIC;


CREATE TABLE farm_v2_friend_candidate_journal_v1.capabilities(
 digest bytea PRIMARY KEY CHECK(octet_length(digest)=32),
 marker uuid NOT NULL REFERENCES public.farm_v2_friend_batch_candidate_scope_v1,
 actor uuid NOT NULL, request_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
 login_oid oid NOT NULL,
 scope_digest bytea NOT NULL CHECK(octet_length(scope_digest)=32),
 issued_at_ms bigint NOT NULL,
 expires_at_ms bigint NOT NULL CHECK(expires_at_ms>issued_at_ms AND expires_at_ms::numeric-issued_at_ms<=120000),
 revoked boolean NOT NULL DEFAULT false
);
ALTER TABLE farm_v2_friend_candidate_journal_v1.capabilities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_friend_candidate_journal_v1.capabilities FROM PUBLIC;

CREATE FUNCTION farm_v2_friend_candidate_journal_v1.invoke_capability(
 opaque text,p_action text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $cap$
DECLARE actor_role pg_roles%ROWTYPE; v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
 s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE; ms bigint;
BEGIN
 IF farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() IS DISTINCT FROM true
 OR current_setting('transaction_isolation')<>'read committed'
 OR session_user=current_user OR session_user::text !~ '^farm_v2_qa_[a-z0-9_]{2,36}$'
 OR opaque IS NULL OR opaque !~ '^[A-Za-z0-9_-]{43}$'
 OR p_action IS NULL OR p_action NOT IN ('read','put','lock','check-lock','checkpoint','seal')
 OR (p_action IN ('read','lock','check-lock') AND p_payload IS NOT NULL)
 OR (p_action IN ('put','checkpoint','seal') AND (jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
     OR octet_length(p_payload::text)>98304))
 THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 SELECT * INTO actor_role FROM pg_roles WHERE rolname=session_user;
 IF NOT FOUND OR NOT actor_role.rolcanlogin OR actor_role.rolsuper OR actor_role.rolbypassrls
 OR actor_role.rolcreaterole OR actor_role.rolcreatedb OR actor_role.rolreplication
 OR pg_has_role(session_user,current_user,'MEMBER')
 OR pg_has_role(session_user,'pg_read_all_data','MEMBER')
 OR pg_has_role(session_user,'pg_write_all_data','MEMBER')
 OR pg_has_role(session_user,'pg_execute_server_program','MEMBER')
 THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
  WHERE c.digest=sha256(convert_to(opaque,'UTF8')) AND c.login_oid=actor_role.oid AND NOT c.revoked FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 r WHERE r.marker=v.marker AND r.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s)
 OR ms<v.issued_at_ms OR ms>=least(s.valid_until_ms,v.expires_at_ms)
 OR (p_action='put' AND (p_payload->>'actorId',p_payload->>'requestId',coalesce(p_payload->>'kind','BORROW'))
   IS DISTINCT FROM (v.actor::text,v.request_id::text,v.kind))
 THEN RAISE EXCEPTION 'FARM_FRIEND_JOURNAL_CAPABILITY_DENIED'; END IF;
 -- No marker, actor, kind, request, origin or deployment accepted from the app.
 RETURN farm_v2_friend_candidate_journal_v1.apply(p_action,v.marker,s.farm_deployment,s.core_deployment,
   s.farm_source,s.core_source,s.farm_host,s.core_host,v.actor,v.request_id,v.kind,p_payload);
END $cap$;
REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.invoke_capability(text,text,jsonb) FROM PUBLIC;



 $journal_ddl$;
END $farm_qa_new$;
