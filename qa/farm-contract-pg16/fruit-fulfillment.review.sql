-- Test-session only: no grants, no public route, no new warehouse.
CREATE FUNCTION pg_temp.fruit_fulfillment_proof(p_user uuid,p_request uuid,p_sku text,p_quantity integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  storage jsonb;
  previous public.farm_v2_terrace_fruit_orders%ROWTYPE;
  order_receipt jsonb;
  ordered_piece text;
  inventory_count numeric;
  material_path text[];
  consumable_id text;
BEGIN
  IF current_database() <> 'farm_fruit_fulfillment_pg16'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
  IF p_user IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'FARM_FRUIT_INPUT_INVALID'; END IF;
  SELECT warehouse_state INTO storage FROM public.farm_v2_player_state WHERE user_id=p_user::text FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_PLAYER_STATE_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||p_user::text));
  SELECT * INTO previous FROM public.farm_v2_terrace_fruit_orders WHERE user_id=p_user AND request_id=p_request;
  IF FOUND THEN
    IF (previous.sku,previous.quantity) IS DISTINCT FROM (p_sku,p_quantity)
    THEN RAISE EXCEPTION 'FARM_FRUIT_REQUEST_MISMATCH'; END IF;
    IF previous.receipt->>'fulfilled' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'FARM_FRUIT_FULFILLMENT_RECONCILIATION_REQUIRED'; END IF;
    RETURN previous.receipt;
  END IF;
  SELECT piece INTO ordered_piece FROM public.farm_v2_terrace_fruit_catalog WHERE sku=p_sku;
  IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_SKU_UNKNOWN'; END IF;
  material_path := CASE p_sku
    WHEN 'spirit-sand' THEN ARRAY['workshop','materials','蘊靈砂']
    WHEN 'sky-jade' THEN ARRAY['workshop','materials','九霄玉髓']
  END;
  consumable_id := CASE p_sku
    WHEN 'double-harvest-talisman' THEN 'double_harvest'
    WHEN 'instant-harvest-talisman' THEN 'instant_harvest'
    WHEN 'yellow-upgrade-talisman' THEN 'yellow_upgrade'
    WHEN 'mystic-upgrade-talisman' THEN 'mystic_upgrade'
  END;
  IF p_sku <> 'spirit-beast-food' AND ordered_piece IS NULL AND material_path IS NULL AND consumable_id IS NULL
  THEN RAISE EXCEPTION 'FARM_FRUIT_FULFILLMENT_UNAVAILABLE'; END IF;

  order_receipt := public.farm_v2_terrace_fruit_shop_order(p_user,p_request,p_sku,p_quantity);
  IF p_sku='spirit-beast-food' OR material_path IS NOT NULL THEN
    material_path := coalesce(material_path,ARRAY['workshop','petFood']);
    -- Current workshop feeding and the treasure bag both use this exact field.
    IF jsonb_typeof(storage #> material_path) IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_UNAVAILABLE'; END IF;
    inventory_count := (storage #>> material_path)::numeric;
    IF inventory_count < 0 OR inventory_count <> trunc(inventory_count) OR inventory_count + p_quantity > (CASE WHEN p_sku='spirit-beast-food' THEN 9007199254740991 ELSE 2147483647 END)
    THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_LIMIT'; END IF;
    UPDATE public.farm_v2_player_state
       SET warehouse_state=jsonb_set(storage,material_path,to_jsonb(inventory_count+p_quantity),false),updated_at=now()
     WHERE user_id=p_user::text;
    IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_UNAVAILABLE'; END IF;
  ELSIF consumable_id IS NOT NULL THEN
    -- Use the same balances and unique-source receipt used by existing reward writers.
    INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
      VALUES (p_user::text,consumable_id,0) ON CONFLICT DO NOTHING;
    UPDATE public.farm_v2_consumable_balances SET quantity=quantity+p_quantity,updated_at=now()
      WHERE user_id=p_user::text AND item_id=consumable_id AND quantity<=2147483647-p_quantity;
    IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_LIMIT'; END IF;
    INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
      VALUES(p_user::text,consumable_id,p_quantity,'fruit_shop',p_request::text);
  ELSE
    -- The existing display RPC reads this ownership table directly.
    INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece) VALUES (p_user,ordered_piece);
  END IF;
  order_receipt := order_receipt || jsonb_build_object('fulfilled',true);
  UPDATE public.farm_v2_terrace_fruit_orders SET receipt=order_receipt WHERE user_id=p_user AND request_id=p_request;
  RETURN order_receipt;
END $$;
REVOKE ALL ON FUNCTION pg_temp.fruit_fulfillment_proof(uuid,uuid,text,integer) FROM PUBLIC, farm_v2_runtime;