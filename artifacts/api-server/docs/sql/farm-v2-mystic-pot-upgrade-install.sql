-- A single additive procedure; its runtime writes only the selected owned pot
-- and one balance/ledger debit within the existing application transaction.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE FUNCTION farm_v2_rewards.upgrade_mystic_pot(p_user text,p_request text,p_pot text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_state jsonb; v_pots jsonb; v_index bigint; v_count bigint; v_selected jsonb; v_at timestamptz;
BEGIN
 IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_pot IS NULL OR p_pot !~ '^[A-Za-z0-9._:-]{1,120}$' THEN
  RAISE EXCEPTION 'INVALID_FARM_MYSTIC_POT_UPGRADE';
 END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN
  RAISE EXCEPTION 'UNVERIFIED_FARM_IDENTITY';
 END IF;
 SELECT warehouse_state INTO v_state FROM public.farm_v2_player_state
 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_PLAYER_STATE_NOT_FOUND'; END IF;
 PERFORM 1 FROM public.farm_v2_mutation m
 WHERE m.user_id=p_user AND m.request_id=p_request
 AND m.action='WORKSHOP:mystic_upgrade:'||p_pot
 AND m.transaction_state='PENDING' AND m.response IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_MUTATION_REQUIRED'; END IF;
 v_pots:=v_state #> '{workshop,pots}';
 IF jsonb_typeof(v_pots) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE'; END IF;
 SELECT min(ord)-1,count(*) INTO v_index,v_count
 FROM jsonb_array_elements(v_pots) WITH ORDINALITY AS pots(pot,ord)
 WHERE pot->>'id'=p_pot;
 IF v_count<>1 THEN RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE'; END IF;
 v_selected:=v_pots->v_index::integer;
 IF coalesce(v_selected->>'grade','') NOT IN (U&'\9EC3',U&'\9EC4')
 OR jsonb_typeof(v_selected->'species') IS DISTINCT FROM 'number'
 OR coalesce(v_selected->>'species','') !~ '^[1-6]$' THEN
  RAISE EXCEPTION 'FARM_MYSTIC_POT_NOT_ELIGIBLE';
 END IF;
 v_at:=clock_timestamp();
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=v_at
 WHERE user_id=p_user AND item_id='mystic_upgrade' AND quantity>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_NO_STOCK'; END IF;
 UPDATE public.farm_v2_player_state
 SET warehouse_state=jsonb_set(v_state,ARRAY['workshop','pots',v_index::text,'grade'],to_jsonb(U&'\7384'::text),false),
 updated_at=v_at WHERE user_id=p_user;
 -- Separate source: do not change the existing weekly talisman scope or
 -- source-policy semantics. Normal synthesis and discovery rewards stay intact.
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_user,'mystic_upgrade',-1,'mystic_pot_upgrade',p_request,v_at);
 RETURN jsonb_build_object('successful',true,'potId',p_pot,'species',(v_selected->>'species')::integer);
END $$;

REVOKE ALL ON FUNCTION farm_v2_rewards.upgrade_mystic_pot(text,text,text) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.upgrade_mystic_pot(text,text,text) TO farm_v2_runtime;
COMMIT;
