-- Farm friend-batch owner-only isolated acceptance. Source 3b333386436f1cb866194587d7657ef296c9c8f0.
DO $farm_acceptance$
BEGIN
 PERFORM pg_catalog.set_config('search_path','pg_catalog,public',true);
 PERFORM pg_catalog.set_config('lock_timeout','2s',true);
 IF current_setting('transaction_isolation')<>'read committed' OR NOT (current_database()='farm_v2_acceptance_20261217'
 AND session_user='neondb_owner' AND current_user=session_user
 AND current_setting('server_version_num')::int/10000=18
 AND EXISTS(SELECT FROM pg_database WHERE datname='neondb' AND datallowconn)
 AND EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user)
 AND NOT EXISTS(SELECT FROM pg_database d CROSS JOIN LATERAL
   aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 AND (SELECT count(*) FROM pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='cool-heart-51218275') OR
        (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))=2)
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
 SELECT current_database()='farm_v2_acceptance_20261217'
 AND session_user='neondb_owner' AND current_user=session_user
 AND current_setting('server_version_num')::int/10000=18
 AND EXISTS(SELECT FROM pg_database WHERE datname='neondb' AND datallowconn)
 AND EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=session_user)
 AND NOT EXISTS(SELECT FROM pg_database d CROSS JOIN LATERAL
   aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY'))
 AND (SELECT count(*) FROM pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='cool-heart-51218275') OR
        (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))=2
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
 EXECUTE $probe$ DO $sanity$
DECLARE
 m uuid:='55777777-aaaa-4aaa-8777-222222222222';
 a uuid:='55111111-aaaa-4aaa-8111-111111111111';
 t uuid:='55333333-aaaa-4aaa-8333-222222222222';
 p uuid:='55444444-aaaa-4aaa-8444-222222222222';
 o uuid:='55555555-aaaa-4aaa-8555-222222222222';
 u uuid:='55666666-aaaa-4aaa-8666-222222222222';
 fa text:='dpl_qaFarmTestFixture012345678';
 co text:='dpl_qaCoreTestFixture012345678';
 fsrc text:=repeat('a',40); csrc text:=repeat('b',40);
 ki text:=repeat('e',64); dg text:=repeat('c',64);
 n bigint:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 d bigint:=public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp());
 until_ms bigint:=least(n+45000,d+86400000);
 ch text; s text; h text; payload jsonb; owner_result jsonb;
BEGIN
 h:=encode(sha256(convert_to(format('["farm.v2.assist.all.v1","%s","%s","%s"]',a,p,t),'UTF8')),'hex');
 ch:=format('farm-assist-all:%s:%s-%s-4%s-8%s-%s',d,substr(h,1,8),substr(h,9,4),substr(h,14,3),substr(h,18,3),substr(h,21,12));
 s:='FRIEND:ASSIST:'||t::text||':AUTO';
 INSERT INTO public.farm_v2_friend_batch_candidate_scope_v1 VALUES
  (m,'prj_yHLoOaazys2QKouxgRwWox4czYRy','env_ipzMyDtOnvju28ePF9cVmgfgchoZ',
   'prj_0hL06cdlv0cUn60xaEjjWDinuEw0','env_0ynBqxdAfE95jcjJxxEDaJBQaEn7',
   'farm-synthetic-fixture.vercel.app','core-synthetic-fixture.vercel.app',fa,co,fsrc,csrc,until_ms,true);
 INSERT INTO public.farm_v2_friend_batch_candidate_verifier_v1 VALUES(m,ki);
 INSERT INTO public.farm_v2_friend_batch_candidate_member_v1 VALUES(m,a,t,true);
 INSERT INTO public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) VALUES
  (o,a::text,ch,'FRIEND:ASSIST','OPEN'),(u,t::text,ch,'FRIEND:ASSIST','OPEN');
 INSERT INTO public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start)
  VALUES(o,u,a,t,p,ch,'ASSIST',d);
 -- Synthetic owner input only; this does not claim a real signature or Core settlement.
 payload:=jsonb_build_object('actorId',a,'targetId',t,'marker',m,'audience',fa,'coreDeployment',co,'farmDeployment',fa,
  'dayStart',d,'issuedAtMs',n,'validUntilMs',until_ms,'issuerOrigin','https://core-synthetic-fixture.vercel.app',
  'keyId',ki,'kind','ASSIST','operationId',o,'targetOperationId',u,'parentId',p,'requestId',ch,'required',30);
 IF public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(payload,'wrong',fsrc,csrc) IS NOT NULL
 THEN RAISE EXCEPTION 'EXPECT_INVALID_DIGEST_DENIED'; END IF;
 owner_result:=public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(payload,dg,fsrc,csrc);
 IF owner_result->>'operationId' IS DISTINCT FROM o::text OR owner_result->>'digest' IS DISTINCT FROM dg
 THEN RAISE EXCEPTION 'EXPECT_OWNER_BOUND_HOLD'; END IF;
 IF public.farm_v2_friend_batch_lock_pair_candidate_v1(m,fa,co,a,t,p,ch,'ASSIST',d,o,u,until_ms)
 THEN RAISE EXCEPTION 'EXPECT_MISSING_PENDING_DENIED'; END IF;
 -- Top-level PENDING is essential: canonical guard verifies exact database xmin.
 INSERT INTO public.farm_v2_mutation (request_id,user_id,action) VALUES(ch,a::text,s);
 BEGIN
  IF NOT public.farm_v2_friend_batch_lock_pair_candidate_v1(m,fa,co,a,t,p,ch,'ASSIST',d,o,u,until_ms)
  THEN RAISE EXCEPTION 'EXPECT_NESTED_PROBE_LOCK'; END IF;
  SET CONSTRAINTS public.farm_v2_friend_candidate_commit_guard IMMEDIATE;
  RAISE EXCEPTION 'MISSING_DEFERRED_FAILURE';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'FARM_FRIEND_CANDIDATE_COMMIT_FENCED' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM public.farm_v2_friend_batch_candidate_commit_v1 WHERE operation_id=o)
 THEN RAISE EXCEPTION 'DEFERRED_ABORT_LEFT_FENCE'; END IF;
 IF NOT public.farm_v2_friend_batch_lock_pair_candidate_v1(m,fa,co,a,t,p,ch,'ASSIST',d,o,u,until_ms)
 THEN RAISE EXCEPTION 'EXPECT_GUARDED_LOCK'; END IF;
 UPDATE public.farm_v2_mutation SET response='{"fixture":"no-domain-effects"}',transaction_state='COMPLETED'
 WHERE request_id=ch AND user_id=a::text AND action=s;
 SET CONSTRAINTS public.farm_v2_friend_candidate_commit_guard IMMEDIATE;
 IF (SELECT count(*) FROM public.farm_v2_friend_batch_candidate_commit_v1 WHERE operation_id=o)<>1 OR
    (SELECT count(*) FROM public.farm_v2_authorization_attempt WHERE id IN(o,u) AND state='OPEN')<>2
 THEN RAISE EXCEPTION 'EXPECT_EXACT_COMPLETED_FENCE'; END IF;
END $sanity$;
 $probe$;
 RAISE SQLSTATE 'ZP952' USING MESSAGE='FARM_FRIEND_ACCEPTANCE_ROLLBACK_PASS exact_owner=1 denied_bad_digest=1 holder=1 pending_guard=1 deferred_abort=1 committed_shape=1';
END $farm_acceptance$;
