-- Farm server adapter for the authoritative inbox (core.mail_*).
--
-- The inbox already exists: platform migration
-- 20261210000100_core_inbox_foundation.sql owns core.mail_messages,
-- core.mail_attachments, the asset catalog and the read/claim state machine,
-- exposed as public.inbox_read / public.inbox_action for roles carrying
-- auth.uid(). The farm server has no JWT, only its verified launch identity, so
-- these two wrappers set that identity for the call and delegate. No table,
-- ledger or mailbox state is created here.
BEGIN;

CREATE OR REPLACE FUNCTION public.farm_v2_inbox_read(
  p_actor uuid, p_view text DEFAULT 'all', p_id uuid DEFAULT NULL, p_before text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_actor IS NULL THEN RETURN jsonb_build_object('status','invalid'); END IF;
  IF to_regprocedure('public.inbox_read(text,uuid,text)') IS NULL THEN
    RETURN jsonb_build_object('status','inbox_unavailable');
  END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_actor)::text, true);
  RETURN public.inbox_read(p_view, p_id, p_before);
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_inbox_action(
  p_actor uuid, p_action text, p_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_actor IS NULL THEN RETURN jsonb_build_object('status','invalid'); END IF;
  IF to_regprocedure('public.inbox_action(text,uuid)') IS NULL THEN
    RETURN jsonb_build_object('status','inbox_unavailable');
  END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_actor)::text, true);
  RETURN public.inbox_action(p_action, p_id);
END; $$;

REVOKE ALL ON FUNCTION public.farm_v2_inbox_read(uuid,text,uuid,text), public.farm_v2_inbox_action(uuid,text,uuid)
  FROM PUBLIC;

-- Browser roles exist on Supabase but not in a plain PostgreSQL test database.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.farm_v2_inbox_read(uuid,text,uuid,text), public.farm_v2_inbox_action(uuid,text,uuid) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.farm_v2_inbox_read(uuid,text,uuid,text), public.farm_v2_inbox_action(uuid,text,uuid) FROM authenticated';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.farm_v2_inbox_read(uuid,text,uuid,text) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_inbox_action(uuid,text,uuid) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
