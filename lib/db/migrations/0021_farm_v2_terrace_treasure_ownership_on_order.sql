-- Terrace lifetime fulfillment only. Apply after 0015 and 0016. No data backfill.
BEGIN;
CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_shop_order(
  p_user uuid, p_request uuid, p_sku text, p_quantity integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_item public.farm_v2_terrace_fruit_catalog;
  v_order public.farm_v2_terrace_fruit_orders%ROWTYPE;
  v_at timestamptz;
  v_period text;
  v_sold integer;
  v_cost_zhu integer; v_cost_bodhi integer; v_cost_creation integer;
  v_balance jsonb;
  v_receipt jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99
  THEN RAISE EXCEPTION 'FARM_FRUIT_QUANTITY'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:' || p_user::text));

  -- Read Committed is required after the actor lock for a fresh ledger view.
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'FARM_FRUIT_TRANSACTION_ISOLATION';
  END IF;
  v_at:=clock_timestamp();
  SELECT * INTO v_order FROM public.farm_v2_terrace_fruit_orders
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN
    IF (v_order.sku,v_order.quantity) IS DISTINCT FROM (p_sku,p_quantity) THEN
      RAISE EXCEPTION 'FARM_FRUIT_REQUEST_CONFLICT';
    END IF;
    RETURN v_order.receipt;
  END IF;

  SELECT * INTO v_item FROM public.farm_v2_terrace_fruit_catalog WHERE sku = p_sku;
  IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_SKU_UNKNOWN'; END IF;

  IF v_item.piece IS NOT NULL THEN
    IF p_quantity<>1 THEN RAISE EXCEPTION 'FARM_FRUIT_PIECE_QUANTITY'; END IF;
    IF v_item.stock_period IS DISTINCT FROM 'lifetime' OR v_item.stock_cap<>1 THEN
      RAISE EXCEPTION 'FARM_FRUIT_STOCK_EXHAUSTED';
    END IF;
    -- A separately delivered ownership row or a historically paid order wins.
    -- Do not charge again, overwrite ownership or backfill historical delivery here.
    IF EXISTS(SELECT FROM public.farm_v2_terrace_treasure_ownership
                WHERE user_id=p_user AND piece=v_item.piece) THEN
      RAISE EXCEPTION 'FARM_FRUIT_PIECE_OWNED';
    END IF;
    IF EXISTS(SELECT FROM public.farm_v2_terrace_fruit_orders
                WHERE user_id=p_user AND piece=v_item.piece) THEN
      RAISE EXCEPTION 'FARM_FRUIT_STOCK_EXHAUSTED';
    END IF;
  END IF;
  v_period := public.farm_v2_terrace_fruit_period_key(v_item.stock_period, v_at);
  SELECT coalesce(sum(quantity),0) INTO v_sold FROM public.farm_v2_terrace_fruit_orders
   WHERE user_id = p_user AND sku = p_sku AND period_key = v_period;
  IF v_sold + p_quantity > v_item.stock_cap THEN RAISE EXCEPTION 'FARM_FRUIT_STOCK_EXHAUSTED'; END IF;

  v_cost_zhu := v_item.zhu * p_quantity;
  v_cost_bodhi := v_item.bodhi * p_quantity;
  v_cost_creation := v_item.creation * p_quantity;
  v_balance := public.farm_v2_terrace_fruit_shop_balance_at(p_user, v_at);
  IF v_cost_zhu > (v_balance->>'zhuguo')::int OR v_cost_bodhi > (v_balance->>'putiguo')::int
     OR v_cost_creation > (v_balance->>'zaohuaguo')::int
  THEN RAISE EXCEPTION 'FARM_FRUIT_BALANCE_INSUFFICIENT'; END IF;

  v_receipt := jsonb_build_object('status','ordered','sku',v_item.sku,'label',v_item.label,
    'grade',v_item.grade,'quantity',p_quantity,'periodKey',v_period,
    'cost',jsonb_build_object('zhu',v_cost_zhu,'bodhi',v_cost_bodhi,'creation',v_cost_creation),
    'balance',jsonb_build_object('zhuguo',(v_balance->>'zhuguo')::int - v_cost_zhu,
      'putiguo',(v_balance->>'putiguo')::int - v_cost_bodhi,
      'zaohuaguo',(v_balance->>'zaohuaguo')::int - v_cost_creation),
    'piece',v_item.piece,'requestId',p_request,'orderedAt',to_jsonb(v_at));

  INSERT INTO public.farm_v2_terrace_fruit_orders
    (user_id,request_id,sku,quantity,zhu,bodhi,creation,period_key,piece,ordered_at,receipt)
  VALUES (p_user,p_request,v_item.sku,p_quantity,v_cost_zhu,v_cost_bodhi,v_cost_creation,
    v_period,v_item.piece,v_at,v_receipt);

  IF v_item.piece IS NOT NULL THEN
    INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece,acquired_at)
    VALUES(p_user,v_item.piece,v_at);
  END IF;
  RETURN v_receipt;
END; $$;

COMMIT;
