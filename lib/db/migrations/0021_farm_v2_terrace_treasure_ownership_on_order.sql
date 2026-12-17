-- 仙緣珍藏 ownership: a lifetime piece order must grant what it charges for.
-- 0015 recorded the order and debited the wallet but never wrote
-- farm_v2_terrace_treasure_ownership, so a purchased piece never showed up in
-- 仙緣珍藏. Backfill what was already paid for, then keep both writes in the
-- same transaction as the charge.
BEGIN;

INSERT INTO public.farm_v2_terrace_treasure_ownership (user_id, piece, acquired_at)
SELECT o.user_id, o.piece, min(o.ordered_at)
  FROM public.farm_v2_terrace_fruit_orders o
 WHERE o.piece IS NOT NULL
 GROUP BY o.user_id, o.piece
ON CONFLICT (user_id, piece) DO NOTHING;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_shop_order(
  p_user uuid, p_request uuid, p_sku text, p_quantity integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_item public.farm_v2_terrace_fruit_catalog;
  v_replay jsonb;
  v_period text;
  v_sold integer;
  v_cost_zhu integer; v_cost_bodhi integer; v_cost_creation integer;
  v_balance jsonb;
  v_receipt jsonb;
BEGIN
  IF p_user IS NULL OR p_request IS NULL OR p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99
  THEN RAISE EXCEPTION 'FARM_FRUIT_QUANTITY'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:' || p_user::text));

  SELECT receipt INTO v_replay FROM public.farm_v2_terrace_fruit_orders
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN RETURN v_replay; END IF;

  SELECT * INTO v_item FROM public.farm_v2_terrace_fruit_catalog WHERE sku = p_sku;
  IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_SKU_UNKNOWN'; END IF;

  -- A piece is a one-off collection item: one per account, and the ledger row
  -- it grants is unique on (user_id, piece).
  IF v_item.piece IS NOT NULL THEN
    IF p_quantity <> 1 THEN RAISE EXCEPTION 'FARM_FRUIT_PIECE_QUANTITY'; END IF;
    IF EXISTS (SELECT 1 FROM public.farm_v2_terrace_treasure_ownership
                WHERE user_id = p_user AND piece = v_item.piece)
    THEN RAISE EXCEPTION 'FARM_FRUIT_PIECE_OWNED'; END IF;
  END IF;

  v_period := public.farm_v2_terrace_fruit_period_key(v_item.stock_period, now());
  SELECT coalesce(sum(quantity),0) INTO v_sold FROM public.farm_v2_terrace_fruit_orders
   WHERE user_id = p_user AND sku = p_sku AND period_key = v_period;
  IF v_sold + p_quantity > v_item.stock_cap THEN RAISE EXCEPTION 'FARM_FRUIT_STOCK_EXHAUSTED'; END IF;

  v_cost_zhu := v_item.zhu * p_quantity;
  v_cost_bodhi := v_item.bodhi * p_quantity;
  v_cost_creation := v_item.creation * p_quantity;
  v_balance := public.farm_v2_terrace_fruit_shop_balance_at(p_user, now());
  IF v_cost_zhu > (v_balance->>'zhuguo')::int OR v_cost_bodhi > (v_balance->>'putiguo')::int
     OR v_cost_creation > (v_balance->>'zaohuaguo')::int
  THEN RAISE EXCEPTION 'FARM_FRUIT_BALANCE_INSUFFICIENT'; END IF;

  v_receipt := jsonb_build_object('status','ordered','sku',v_item.sku,'label',v_item.label,
    'grade',v_item.grade,'quantity',p_quantity,'periodKey',v_period,
    'cost',jsonb_build_object('zhu',v_cost_zhu,'bodhi',v_cost_bodhi,'creation',v_cost_creation),
    'balance',jsonb_build_object('zhuguo',(v_balance->>'zhuguo')::int - v_cost_zhu,
      'putiguo',(v_balance->>'putiguo')::int - v_cost_bodhi,
      'zaohuaguo',(v_balance->>'zaohuaguo')::int - v_cost_creation),
    'piece',v_item.piece,'requestId',p_request,'orderedAt',to_jsonb(now()));

  INSERT INTO public.farm_v2_terrace_fruit_orders
    (user_id,request_id,sku,quantity,zhu,bodhi,creation,period_key,piece,receipt)
  VALUES (p_user,p_request,v_item.sku,p_quantity,v_cost_zhu,v_cost_bodhi,v_cost_creation,
    v_period,v_item.piece,v_receipt);

  IF v_item.piece IS NOT NULL THEN
    INSERT INTO public.farm_v2_terrace_treasure_ownership (user_id,piece)
    VALUES (p_user,v_item.piece)
    ON CONFLICT (user_id,piece) DO NOTHING;
  END IF;

  RETURN v_receipt;
END; $$;

-- 0015 and 0016 enable RLS on these five tables without a runtime policy, so a
-- non-owner LOGIN role is denied even with the table grants. The API connects as
-- farm_v2_runtime, so the shops could never reach their own tables. Policies
-- mirror 0012: the server role only, never a browser role, and no new privilege.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = 'farm_v2_terrace_fruit_catalog'
                     AND policyname = 'farm_v2_terrace_fruit_catalog_runtime') THEN
      CREATE POLICY farm_v2_terrace_fruit_catalog_runtime ON public.farm_v2_terrace_fruit_catalog
        FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = 'farm_v2_terrace_fruit_grants'
                     AND policyname = 'farm_v2_terrace_fruit_grants_runtime') THEN
      CREATE POLICY farm_v2_terrace_fruit_grants_runtime ON public.farm_v2_terrace_fruit_grants
        FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = 'farm_v2_terrace_fruit_orders'
                     AND policyname = 'farm_v2_terrace_fruit_orders_runtime') THEN
      CREATE POLICY farm_v2_terrace_fruit_orders_runtime ON public.farm_v2_terrace_fruit_orders
        FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = 'farm_v2_terrace_treasure_ownership'
                     AND policyname = 'farm_v2_terrace_treasure_ownership_runtime') THEN
      CREATE POLICY farm_v2_terrace_treasure_ownership_runtime ON public.farm_v2_terrace_treasure_ownership
        FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = 'farm_v2_terrace_treasure_edits'
                     AND policyname = 'farm_v2_terrace_treasure_edits_runtime') THEN
      CREATE POLICY farm_v2_terrace_treasure_edits_runtime ON public.farm_v2_terrace_treasure_edits
        FOR ALL TO farm_v2_runtime USING (true) WITH CHECK (true);
    END IF;

    GRANT SELECT, INSERT ON public.farm_v2_terrace_treasure_ownership TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
