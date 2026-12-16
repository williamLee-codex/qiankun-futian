-- Only the loopback-socket disposable test baseline created by run-local.sh.
DO $$ BEGIN
  IF current_database() <> 'farm_core_session_proof' OR inet_server_addr() IS NOT NULL
  THEN RAISE EXCEPTION 'disposable socket database required'; END IF;
END $$;

BEGIN;
INSERT INTO auth.users(id) VALUES ('40000000-0000-4000-8000-000000000001'), ('40000000-0000-4000-8000-000000000002');
INSERT INTO core.users(auth_user_id) SELECT id FROM auth.users;
INSERT INTO public.launch_tokens(token_hash,user_id,app_id,expires_at)
VALUES
 (repeat('a',64),'40000000-0000-4000-8000-000000000001','qiankun-futian',now()+interval '4 minutes'),
 (repeat('b',64),'40000000-0000-4000-8000-000000000001','qiankun-futian',now()+interval '4 minutes'),
 (repeat('c',64),'40000000-0000-4000-8000-000000000001','outside-farm-fixture',now()+interval '4 minutes'),
 (repeat('d',64),'40000000-0000-4000-8000-000000000001','qiankun-futian',now()-interval '1 minute');

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','farm_v2_runtime'] LOOP
    IF has_function_privilege(role_name,'public.farm_v2_exchange_session(uuid,text,text)','EXECUTE')
       OR has_function_privilege(role_name,'public.farm_v2_use_session(text,boolean)','EXECUTE')
       OR has_table_privilege(role_name,'public.farm_v2_sessions','SELECT,INSERT,UPDATE')
    THEN RAISE EXCEPTION 'unexpected session access for %',role_name; END IF;
  END LOOP;
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE owner_id constant uuid := '40000000-0000-4000-8000-000000000001';
        other_id constant uuid := '40000000-0000-4000-8000-000000000002';
        first jsonb; again jsonb; checked jsonb;
BEGIN
  first := public.farm_v2_exchange_session(owner_id,repeat('a',64),repeat('e',64));
  again := public.farm_v2_exchange_session(owner_id,repeat('a',64),repeat('e',64));
  checked := public.farm_v2_use_session(repeat('e',64),false);
  IF first->>'userId' IS DISTINCT FROM owner_id::text OR first->>'appId' IS DISTINCT FROM 'qiankun-futian'
     OR first->>'expiresAt' IS NULL OR first IS DISTINCT FROM again
     OR checked->>'userId' IS DISTINCT FROM owner_id::text
  THEN RAISE EXCEPTION 'stable scoped identity failed'; END IF;
  IF public.farm_v2_exchange_session(other_id,repeat('a',64),repeat('e',64))->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
     OR public.farm_v2_exchange_session(owner_id,repeat('a',64),repeat('f',64))->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
     OR public.farm_v2_exchange_session(owner_id,repeat('c',64),repeat('f',64))->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
     OR public.farm_v2_exchange_session(owner_id,repeat('d',64),repeat('f',64))->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
     OR public.farm_v2_use_session(repeat('f',64),false)->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
  THEN RAISE EXCEPTION 'principal, fallback, application, expiry, or unknown credential accepted'; END IF;
  IF public.farm_v2_use_session(repeat('e',64),true)->>'revoked' IS DISTINCT FROM 'true'
     OR public.farm_v2_use_session(repeat('e',64),false)->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
     OR public.farm_v2_exchange_session(owner_id,repeat('a',64),repeat('e',64))->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
  THEN RAISE EXCEPTION 'revoked session could be used or revived'; END IF;
  IF public.farm_v2_exchange_session(owner_id,repeat('b',64),repeat('1',64))->>'userId' IS DISTINCT FROM owner_id::text
  THEN RAISE EXCEPTION 'second session could not be created'; END IF;
END $$;
RESET ROLE;
UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id='40000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$
BEGIN
 IF public.farm_v2_identity_active('40000000-0000-4000-8000-000000000001')
    OR public.farm_v2_use_session(repeat('1',64),false)->>'error' IS DISTINCT FROM 'FARM_SESSION_NOT_ACTIVE'
 THEN RAISE EXCEPTION 'suspension did not invalidate identity and session'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
 IF (SELECT count(*) FROM public.farm_v2_sessions) <> 2
    OR EXISTS (SELECT 1 FROM public.farm_v2_sessions WHERE revoked_at IS NULL)
    OR (SELECT count(*) FROM public.farm_v2_session_revocations WHERE reason='account_disabled') <> 1
 THEN RAISE EXCEPTION 'session row or suspension audit mismatch'; END IF;
END $$;
ROLLBACK;
SELECT 'ORIGINAL_CORE_SESSION_LIFECYCLE_AND_ACL_OK' AS result;
