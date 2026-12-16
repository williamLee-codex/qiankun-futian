-- 站內信: letters with attachments. Reading is a state change, claiming is
-- atomic, and a repeated claim returns the stored receipt instead of granting
-- the attachment twice.
BEGIN;

CREATE TABLE IF NOT EXISTS public.farm_v2_mail_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  read_at timestamptz,
  claimed_at timestamptz,
  claim_request uuid,
  claim_receipt jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT farm_v2_mail_kind CHECK (kind IN ('system','chaos','rank','event')),
  CONSTRAINT farm_v2_mail_title CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT farm_v2_mail_body CHECK (char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT farm_v2_mail_attachments CHECK (jsonb_typeof(attachments) = 'array')
);
CREATE INDEX IF NOT EXISTS farm_v2_mail_letters_owner
  ON public.farm_v2_mail_letters (user_id, created_at DESC);
ALTER TABLE public.farm_v2_mail_letters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_mail_letters FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_mail_enqueue(
  p_user uuid, p_kind text, p_title text, p_body text, p_attachments jsonb DEFAULT '[]'::jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.farm_v2_mail_letters (user_id, kind, title, body, attachments)
  VALUES (p_user, p_kind, p_title, p_body, coalesce(p_attachments, '[]'::jsonb))
  RETURNING id INTO v_id;
  RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_mail_list(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(letter ORDER BY created_at DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', id, 'kind', kind, 'title', title, 'body', body,
      'attachments', attachments,
      'read', read_at IS NOT NULL,
      'claimed', claimed_at IS NOT NULL,
      'createdAt', created_at
    ) AS letter, created_at
    FROM public.farm_v2_mail_letters
    WHERE user_id = p_user
    ORDER BY created_at DESC
    LIMIT 50
  ) listed;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_mail_read(p_user uuid, p_letter uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.farm_v2_mail_letters SET read_at = coalesce(read_at, now())
   WHERE id = p_letter AND user_id = p_user;
  IF FOUND THEN RETURN 'read'; END IF;
  RETURN 'missing';
END; $$;

CREATE OR REPLACE FUNCTION public.farm_v2_mail_claim(p_user uuid, p_letter uuid, p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_letter public.farm_v2_mail_letters;
  v_attachment jsonb;
  v_receipt jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_mail:' || p_letter::text));
  SELECT * INTO v_letter FROM public.farm_v2_mail_letters
   WHERE id = p_letter AND user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  IF v_letter.claimed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status','already_claimed','receipt',v_letter.claim_receipt);
  END IF;
  IF jsonb_array_length(v_letter.attachments) > 0
     AND to_regprocedure('farm_v2_warehouse.grant_item(uuid,text,integer,uuid)') IS NULL
     AND to_regprocedure('farm_v2_warehouse.grant_item(uuid,text,integer)') IS NULL THEN
    RETURN jsonb_build_object('status','warehouse_unavailable');
  END IF;
  BEGIN
    FOR v_attachment IN SELECT * FROM jsonb_array_elements(v_letter.attachments) LOOP
      -- Same warehouse contract as the atomic pot redemption: the four-argument
      -- form carries the request id so a retried grant stays idempotent.
      IF to_regprocedure('farm_v2_warehouse.grant_item(uuid,text,integer,uuid)') IS NOT NULL THEN
        EXECUTE 'SELECT farm_v2_warehouse.grant_item($1,$2,$3,$4)'
          USING p_user, v_attachment->>'item',
                coalesce((v_attachment->>'quantity')::integer, 1), p_request;
      ELSE
        PERFORM farm_v2_warehouse.grant_item(
          p_user, v_attachment->>'item', coalesce((v_attachment->>'quantity')::integer, 1));
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    -- The grants above roll back with this block, so a failed attachment never
    -- leaves a half-credited letter.
    RETURN jsonb_build_object('status','grant_failed');
  END;
  v_receipt := jsonb_build_object(
    'letterId', p_letter, 'items', v_letter.attachments, 'claimedAt', now());
  UPDATE public.farm_v2_mail_letters
     SET claimed_at = now(), claim_request = p_request, claim_receipt = v_receipt,
         read_at = coalesce(read_at, now())
   WHERE id = p_letter AND user_id = p_user;
  RETURN jsonb_build_object('status','claimed','receipt',v_receipt);
END; $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON public.farm_v2_mail_letters TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_mail_enqueue(uuid,text,text,text,jsonb) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_mail_list(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_mail_read(uuid,uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_mail_claim(uuid,uuid,uuid) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
