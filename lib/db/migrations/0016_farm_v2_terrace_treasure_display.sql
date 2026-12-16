-- 仙緣珍藏 display (three dedicated slots). Adapted from the approved handoff
-- docs/sql/terrace/terrace-treasure-display.sql: the synthetic-only guard and
-- the farm_v2_terrace schema are replaced with a self-contained public ledger.
BEGIN;

CREATE TABLE IF NOT EXISTS public.farm_v2_terrace_treasure_ownership (
  user_id uuid NOT NULL,
  piece text NOT NULL CHECK (piece IN ('01','02','03','04','05','06')),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, piece)
);

CREATE TABLE IF NOT EXISTS public.farm_v2_terrace_treasure_edits (
  edit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 3),
  piece text CHECK (piece IN ('01','02','03','04','05','06')),
  effective_at timestamptz NOT NULL DEFAULT now(),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS farm_v2_terrace_treasure_edits_user_time
  ON public.farm_v2_terrace_treasure_edits (user_id, effective_at DESC, edit_id DESC);

ALTER TABLE public.farm_v2_terrace_treasure_ownership ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_terrace_treasure_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_terrace_treasure_ownership, public.farm_v2_terrace_treasure_edits FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.farm_v2_terrace_treasure_edits_edit_id_seq FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_treasure_snapshot(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'status','ok',
    'slots', (SELECT jsonb_agg(item.piece ORDER BY pos.slot) FROM generate_series(1,3) AS pos(slot)
      LEFT JOIN LATERAL (
        SELECT e.piece FROM public.farm_v2_terrace_treasure_edits e
        WHERE e.user_id = p_user AND e.effective_at <= now() AND e.slot = pos.slot
        ORDER BY e.effective_at DESC, e.edit_id DESC LIMIT 1
      ) item ON true),
    'owned', coalesce((SELECT jsonb_agg(piece ORDER BY piece) FROM public.farm_v2_terrace_treasure_ownership
      WHERE user_id = p_user), '[]'::jsonb),
    'pieces', '["01","02","03","04","05","06"]'::jsonb
  );
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_treasure_display_edit(
  p_user uuid, p_request uuid, p_slot integer, p_piece text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_replay jsonb;
  v_receipt jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_slot IS NULL OR p_slot < 1 OR p_slot > 3
  THEN RAISE EXCEPTION 'FARM_TREASURE_SLOT_INVALID'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_treasure:' || p_user::text));

  SELECT receipt INTO v_replay FROM public.farm_v2_terrace_treasure_edits
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN RETURN v_replay; END IF;

  IF p_piece IS NOT NULL THEN
    IF p_piece NOT IN ('01','02','03','04','05','06') THEN RAISE EXCEPTION 'FARM_TREASURE_PIECE_UNKNOWN'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.farm_v2_terrace_treasure_ownership
                   WHERE user_id = p_user AND piece = p_piece) THEN RAISE EXCEPTION 'FARM_TREASURE_NOT_OWNED'; END IF;
    IF EXISTS (SELECT 1 FROM (
        SELECT DISTINCT ON (slot) slot, piece FROM public.farm_v2_terrace_treasure_edits
        WHERE user_id = p_user AND effective_at <= now() ORDER BY slot, effective_at DESC, edit_id DESC
      ) current WHERE current.slot <> p_slot AND current.piece = p_piece)
    THEN RAISE EXCEPTION 'FARM_TREASURE_PIECE_IN_USE'; END IF;
  END IF;

  v_receipt := jsonb_build_object('status','edited','slot',p_slot,'piece',p_piece,
    'requestId',p_request,'effectiveAt',to_jsonb(now()));
  INSERT INTO public.farm_v2_terrace_treasure_edits (user_id,request_id,slot,piece,receipt)
  VALUES (p_user,p_request,p_slot,p_piece,v_receipt);
  RETURN public.farm_v2_terrace_treasure_snapshot(p_user);
END; $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT SELECT, INSERT ON public.farm_v2_terrace_treasure_ownership TO farm_v2_runtime;
    GRANT SELECT, INSERT ON public.farm_v2_terrace_treasure_edits TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_treasure_snapshot(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
