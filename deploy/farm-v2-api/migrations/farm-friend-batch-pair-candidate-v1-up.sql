-- Candidate owner-private lock. Depends on reviewed batch-pair discovery and
-- canonical authorization/mutation tables. No caller/runtime grants or seeds.
BEGIN;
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
 public.farm_v2_friend_batch_candidate_commit_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION public.farm_v2_friend_batch_candidate_native_target_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $target$
 SELECT current_database()='neondb' AND (SELECT count(*) FROM pg_settings
 WHERE context='postmaster' AND source='configuration file' AND
 ((name='neon.project_id' AND setting='cool-heart-51218275') OR
  (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p'))) = 2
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
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
