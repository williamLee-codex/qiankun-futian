-- Port the approved display window and first-acquisition rule. Never grants assets.
BEGIN;
CREATE FUNCTION public.farm_v2_terrace_treasure_edit_at(
 p_user uuid,p_request uuid,p_slot integer,p_piece text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $edit$
DECLARE
 wall timestamp; week_key date; opened boolean;
 old public.farm_v2_terrace_treasure_edits%ROWTYPE;
 owned_at timestamptz; slots text[]; answer jsonb;
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 3
    OR p_at IS NULL OR NOT isfinite(p_at) THEN RAISE EXCEPTION 'FARM_TREASURE_SLOT_INVALID'; END IF;
 IF p_piece IS NOT NULL AND p_piece NOT IN ('01','02','03','04','05','06')
  THEN RAISE EXCEPTION 'FARM_TREASURE_PIECE_UNKNOWN'; END IF;
 SELECT * INTO old FROM public.farm_v2_terrace_treasure_edits
 WHERE user_id=p_user AND request_id=p_request;
 IF FOUND THEN
  IF old.slot<>p_slot OR old.piece IS DISTINCT FROM p_piece
   THEN RAISE EXCEPTION 'FARM_TREASURE_REQUEST_CONFLICT'; END IF;
  IF old.receipt->>'status'='ok' THEN RETURN old.receipt; END IF;
  -- Legacy history is immutable; return its point-in-time state.
  p_at:=old.effective_at;
 ELSIF EXISTS(SELECT FROM public.farm_v2_terrace_treasure_edits WHERE user_id=p_user AND effective_at>p_at)
  THEN RAISE EXCEPTION 'FARM_TREASURE_STALE_TIME';
 END IF;
 SELECT ARRAY(SELECT item.piece FROM generate_series(1,3) AS pos(slot)
  LEFT JOIN LATERAL(SELECT e.piece FROM public.farm_v2_terrace_treasure_edits e
   WHERE e.user_id=p_user AND e.slot=pos.slot AND e.effective_at<=p_at
     AND (old.edit_id IS NULL OR (e.effective_at,e.edit_id)<=(old.effective_at,old.edit_id))
   ORDER BY e.effective_at DESC,e.edit_id DESC LIMIT 1) item ON true ORDER BY pos.slot)
 INTO slots;
 IF old.edit_id IS NULL THEN
  IF slots[p_slot] IS NOT DISTINCT FROM p_piece THEN RAISE EXCEPTION 'FARM_TREASURE_UNCHANGED'; END IF;
  IF p_piece IS NOT NULL THEN
   SELECT acquired_at INTO owned_at FROM public.farm_v2_terrace_treasure_ownership
   WHERE user_id=p_user AND piece=p_piece AND acquired_at<=p_at;
   IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TREASURE_NOT_OWNED'; END IF;
   IF p_piece=ANY(slots) THEN RAISE EXCEPTION 'FARM_TREASURE_PIECE_IN_USE'; END IF;
  END IF;
  wall:=p_at AT TIME ZONE 'Asia/Taipei';
  opened:=extract(isodow FROM wall)=1 AND wall::time>=time '05:00' AND wall::time<time '08:00';
  week_key:=date_trunc('week',wall-interval '5 hours')::date;
  IF NOT opened AND (p_piece IS NULL OR slots[p_slot] IS NOT NULL
   OR date_trunc('week',(owned_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours')::date IS DISTINCT FROM week_key
   OR EXISTS(SELECT FROM public.farm_v2_terrace_treasure_edits WHERE user_id=p_user AND piece=p_piece))
  THEN RAISE EXCEPTION 'FARM_TREASURE_LOCKED'; END IF;
  slots[p_slot]:=p_piece;
 END IF;
 answer:=jsonb_build_object('status','ok','slots',slots,
  'owned',coalesce((SELECT jsonb_agg(o.piece ORDER BY o.piece)
      FROM public.farm_v2_terrace_treasure_ownership o WHERE o.user_id=p_user AND o.acquired_at<=p_at),'[]'::jsonb),
  'pieces','["01","02","03","04","05","06"]'::jsonb,'requestId',p_request,'effectiveAt',p_at);
 IF old.edit_id IS NULL THEN
  INSERT INTO public.farm_v2_terrace_treasure_edits(user_id,request_id,slot,piece,effective_at,receipt)
  VALUES (p_user,p_request,p_slot,p_piece,p_at,answer);
 END IF;
 RETURN answer;
END $edit$;

-- Read at the native break receipt time, using the approved six mappings.
-- This does not independently calculate a reward or mutate a rank.
CREATE FUNCTION public.farm_v2_terrace_treasure_effects_at(p_user uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $effects$
 WITH selected AS (
  SELECT DISTINCT ON(e.slot) e.slot,e.piece
  FROM public.farm_v2_terrace_treasure_edits e
  WHERE e.user_id=p_user AND e.effective_at<=p_at AND isfinite(p_at)
  ORDER BY e.slot,e.effective_at DESC,e.edit_id DESC
 ), pieces AS (
  SELECT coalesce(array_agg(s.piece),'{}'::text[]) shown FROM selected s
  WHERE EXISTS (SELECT FROM public.farm_v2_terrace_treasure_ownership o
    WHERE o.user_id=p_user AND o.piece=s.piece AND o.acquired_at<=p_at)
 )
 SELECT CASE WHEN isfinite(p_at) THEN jsonb_build_object(
  'zhuguo_bonus_bps',CASE WHEN '01'=ANY(shown) THEN 500 ELSE 0 END,
  'putiguo_bonus_bps',CASE WHEN '02'=ANY(shown) THEN 500 ELSE 0 END,
  'zaohuaguo_bonus_bps',CASE WHEN '03'=ANY(shown) THEN 500 ELSE 0 END,
  'mark_bonus_bps',CASE WHEN '04'=ANY(shown) THEN 1000 ELSE 0 END,
  'double_damage_chance_bps',CASE WHEN '05'=ANY(shown) THEN 1000 ELSE 0 END,
  'dao_wheel','06'=ANY(shown)) ELSE NULL END
 FROM pieces;
$effects$;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_treasure_display_edit(
 p_user uuid,p_request uuid,p_slot integer,p_piece text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $edit$
BEGIN
 IF session_user<>'farm_v2_runtime' THEN RAISE EXCEPTION 'FARM_TREASURE_RUNTIME_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_user::text,0));
 RETURN public.farm_v2_terrace_treasure_edit_at(p_user,p_request,p_slot,p_piece,clock_timestamp());
END $edit$;

REVOKE ALL ON FUNCTION public.farm_v2_terrace_treasure_edit_at(uuid,uuid,integer,text,timestamptz),
 public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz),
 public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text) FROM PUBLIC;
DO $acl$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','farm_v2_runtime'] LOOP
  IF EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON FUNCTION public.farm_v2_terrace_treasure_edit_at(uuid,uuid,integer,text,timestamptz), public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz), public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text) FROM %I',r);
  END IF;
 END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text) TO farm_v2_runtime;
COMMIT;
