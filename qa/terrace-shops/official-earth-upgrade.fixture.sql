-- Byte-preserved body of the existing official 0027 consumer.
-- This loopback test captures no production rows, identity, or credentials.
CREATE SCHEMA farm_v2_rewards;
CREATE OR REPLACE FUNCTION farm_v2_rewards.upgrade_planter_pot(p_user text, p_request text, p_pot text, p_item text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_state jsonb; v_pots jsonb; v_index bigint; v_count bigint; v_selected jsonb;
 v_at timestamptz; v_from text; v_to text; v_source text; v_receipt jsonb; v_action text;
BEGIN
 IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_pot IS NULL OR p_pot !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
  RAISE EXCEPTION 'INVALID_FARM_MYSTIC_POT_UPGRADE';
 END IF;
 CASE p_item
 WHEN 'yellow_upgrade' THEN v_from:=U&'\9EC3'; v_to:=U&'\7384'; v_source:='yellow_pot_upgrade';
 WHEN 'mystic_upgrade' THEN v_from:=U&'\7384'; v_to:=U&'\5730'; v_source:='mystic_pot_upgrade';
 WHEN 'earth_upgrade' THEN v_from:=U&'\5730'; v_to:=U&'\5929'; v_source:='earth_pot_upgrade';
 ELSE RAISE EXCEPTION 'INVALID_FARM_MYSTIC_POT_UPGRADE';
 END CASE;
 v_action:='WORKSHOP:'||p_item||':'||p_pot;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN
  RAISE EXCEPTION 'UNVERIFIED_FARM_IDENTITY';
 END IF;
 SELECT warehouse_state INTO v_state FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_PLAYER_STATE_NOT_FOUND'; END IF;
 -- Re-use exactly the old Mystic action and receipt. No rewriting old results.
 SELECT m.response INTO v_receipt FROM public.farm_v2_mutation m
 WHERE m.user_id=p_user AND m.request_id=p_request AND m.action=v_action AND m.transaction_state='COMPLETED'
 AND m.response IS NOT NULL FOR UPDATE;
 IF FOUND THEN RETURN v_receipt; END IF;
 PERFORM 1 FROM public.farm_v2_mutation m WHERE m.user_id=p_user AND m.request_id=p_request
 AND m.action=v_action AND m.transaction_state='PENDING' AND m.response IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_MUTATION_REQUIRED'; END IF;
 v_pots:=v_state #> '{workshop,pots}';
 IF jsonb_typeof(v_pots) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE'; END IF;
 SELECT min(ord)-1,count(*) INTO v_index,v_count
 FROM jsonb_array_elements(v_pots) WITH ORDINALITY AS pots(pot,ord) WHERE pot->>'id'=p_pot;
 IF v_count<>1 THEN RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE'; END IF;
 v_selected:=v_pots->v_index::integer;
 IF replace(coalesce(v_selected->>'grade',''),U&'\9EC4',U&'\9EC3') <> v_from
 OR jsonb_typeof(v_selected->'species') IS DISTINCT FROM 'number'
 OR coalesce(v_selected->>'species','') !~ '^[1-6]$' THEN
  RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE';
 END IF;
 v_at:=clock_timestamp();
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=v_at
 WHERE user_id=p_user AND item_id=p_item AND quantity>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_NO_STOCK'; END IF;
 UPDATE public.farm_v2_player_state
 SET warehouse_state=jsonb_set(v_state,ARRAY['workshop','pots',v_index::text,'grade'],to_jsonb(v_to),false),
 updated_at=v_at WHERE user_id=p_user;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_user,p_item,-1,v_source,p_request,v_at);
 RETURN jsonb_build_object('successful',true,'potId',p_pot,'species',(v_selected->>'species')::integer,
  'itemId',p_item,'fromGrade',v_from,'toGrade',v_to);
END $function$;
ALTER TABLE public.farm_v2_consumable_balances
  DROP CONSTRAINT farm_v2_consumable_balances_item_id_check,
  ADD CONSTRAINT farm_v2_consumable_balances_item_id_v2_check CHECK ((item_id = ANY (ARRAY['instant_harvest'::text, 'double_harvest'::text, 'farm_protection_1h'::text, 'yellow_upgrade'::text, 'mystic_upgrade'::text, 'earth_upgrade'::text])));
