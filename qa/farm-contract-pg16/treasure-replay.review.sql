-- Forward-only candidate; not registered for release.
BEGIN;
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

  -- Store the public response, not a different internal receipt shape:
  -- replay must return the same snapshot even after later edits.
  v_receipt := jsonb_set(public.farm_v2_terrace_treasure_snapshot(p_user),
    ARRAY['slots', (p_slot - 1)::text], coalesce(to_jsonb(p_piece), 'null'::jsonb), false);
  INSERT INTO public.farm_v2_terrace_treasure_edits (user_id,request_id,slot,piece,receipt)
  VALUES (p_user,p_request,p_slot,p_piece,v_receipt);
  RETURN v_receipt;
END; $$;
COMMIT;
