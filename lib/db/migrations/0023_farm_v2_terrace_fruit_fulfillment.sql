-- Retain the 0021 price, stock and ownership rules. Add only verified native fulfillment; no historical backfill.
BEGIN;
DO $prerequisites$
BEGIN
  IF to_regprocedure('public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer)') IS NULL
    OR NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='farm_v2_runtime' AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
    OR to_regclass('public.farm_v2_player_state') IS NULL
    OR to_regclass('public.farm_v2_consumable_balances') IS NULL
    OR to_regclass('public.farm_v2_consumable_ledger') IS NULL
    OR to_regclass('public.farm_v2_terrace_treasure_ownership') IS NULL
  THEN RAISE EXCEPTION 'FARM_FRUIT_FULFILLMENT_PREREQUISITES'; END IF;
END $prerequisites$;

-- The legacy invoker read saw an empty catalogue behind RLS. Use the same
-- narrow authenticated server role as the order; do not relax table RLS.
CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_shop_view(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $read$
 SELECT CASE WHEN session_user='farm_v2_runtime' THEN jsonb_build_object(
  'balance',public.farm_v2_terrace_fruit_shop_balance_at(p_user,statement_timestamp()),
  'catalog',coalesce(jsonb_agg(jsonb_build_object(
   'ordinal',c.ordinal,'sku',c.sku,'grade',c.grade,'label',c.label,
   'zhu',c.zhu,'bodhi',c.bodhi,'creation',c.creation,'stockPeriod',c.stock_period,'stockCap',c.stock_cap,
   'piece',c.piece,'periodKey',public.farm_v2_terrace_fruit_period_key(c.stock_period,statement_timestamp()),
   'soldInPeriod',coalesce(s.sold,0),'remaining',
   CASE WHEN c.piece IS NOT NULL OR c.sku IN ('spirit-beast-food','spirit-sand','sky-jade',
          'double-harvest-talisman','instant-harvest-talisman','yellow-upgrade-talisman','mystic-upgrade-talisman')
    THEN greatest(0,c.stock_cap-coalesce(s.sold,0)) ELSE 0 END
  ) ORDER BY c.ordinal),'[]'::jsonb)) ELSE NULL END
 FROM public.farm_v2_terrace_fruit_catalog c
 LEFT JOIN LATERAL (
  SELECT coalesce(sum(o.quantity),0) sold FROM public.farm_v2_terrace_fruit_orders o
   WHERE o.user_id=p_user AND o.sku=c.sku AND o.period_key=public.farm_v2_terrace_fruit_period_key(c.stock_period,statement_timestamp())
 ) s ON true;
$read$;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_treasure_snapshot(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $read$
 SELECT CASE WHEN session_user='farm_v2_runtime' THEN jsonb_build_object(
  'status','ok',
  'slots',(SELECT jsonb_agg(item.piece ORDER BY pos.slot) FROM generate_series(1,3) AS pos(slot)
    LEFT JOIN LATERAL(
      SELECT e.piece FROM public.farm_v2_terrace_treasure_edits e
      WHERE e.user_id=p_user AND e.slot=pos.slot AND e.effective_at<=statement_timestamp()
      ORDER BY e.effective_at DESC,e.edit_id DESC LIMIT 1
    ) item ON true),
  'owned',coalesce((SELECT jsonb_agg(o.piece ORDER BY o.piece)
     FROM public.farm_v2_terrace_treasure_ownership o WHERE o.user_id=p_user),'[]'::jsonb),
  'pieces','["01","02","03","04","05","06"]'::jsonb
 ) ELSE NULL END;
$read$;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_shop_order(
  p_user uuid, p_request uuid, p_sku text, p_quantity integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog' AS $$
DECLARE
  v_item public.farm_v2_terrace_fruit_catalog;
  v_order public.farm_v2_terrace_fruit_orders%ROWTYPE;
  v_at timestamptz;
  v_period text;
  v_sold integer;
  v_cost_zhu integer; v_cost_bodhi integer; v_cost_creation integer;
  v_balance jsonb;
  v_receipt jsonb;
  v_storage jsonb;
  v_count numeric;
  v_path text[];
  v_consumable text;
BEGIN
  IF session_user<>'farm_v2_runtime' THEN RAISE EXCEPTION 'FARM_FRUIT_RUNTIME_REQUIRED'; END IF;
  IF p_user IS NULL OR p_request IS NULL OR p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99
  THEN RAISE EXCEPTION 'FARM_FRUIT_QUANTITY'; END IF;

  -- Read Committed is required after the actor lock for a fresh ledger view.
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'FARM_FRUIT_TRANSACTION_ISOLATION';
  END IF;
  -- Resolve only the original approved items and lock the existing warehouse
  -- row before the order ledger. No new grant, price, or generic item writer.
  v_path := CASE p_sku
    WHEN 'spirit-beast-food' THEN ARRAY['workshop','petFood']
    WHEN 'spirit-sand' THEN ARRAY['workshop','materials','蘊靈砂']
    WHEN 'sky-jade' THEN ARRAY['workshop','materials','九霄玉髓']
  END;
  v_consumable := CASE p_sku
    WHEN 'double-harvest-talisman' THEN 'double_harvest'
    WHEN 'instant-harvest-talisman' THEN 'instant_harvest'
    WHEN 'yellow-upgrade-talisman' THEN 'yellow_upgrade'
    WHEN 'mystic-upgrade-talisman' THEN 'mystic_upgrade'
  END;
  IF v_path IS NOT NULL THEN
    SELECT warehouse_state INTO v_storage FROM public.farm_v2_player_state WHERE user_id=p_user::text FOR UPDATE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:' || p_user::text));
  v_at:=clock_timestamp();
  SELECT * INTO v_order FROM public.farm_v2_terrace_fruit_orders
   WHERE user_id = p_user AND request_id = p_request;
  IF FOUND THEN
    IF (v_order.sku,v_order.quantity) IS DISTINCT FROM (p_sku,p_quantity) THEN
      RAISE EXCEPTION 'FARM_FRUIT_REQUEST_CONFLICT';
    END IF;
    IF v_order.receipt->>'fulfilled'='true' THEN RETURN v_order.receipt; END IF;
    IF v_order.piece IS NOT NULL AND EXISTS(SELECT FROM public.farm_v2_terrace_treasure_ownership
          WHERE user_id=p_user AND piece=v_order.piece) THEN RETURN v_order.receipt; END IF;
    RAISE EXCEPTION 'FARM_FRUIT_FULFILLMENT_RECONCILIATION_REQUIRED';
  END IF;

  SELECT * INTO v_item FROM public.farm_v2_terrace_fruit_catalog WHERE sku = p_sku;
  IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_SKU_UNKNOWN'; END IF;
  IF v_item.piece IS NULL AND v_path IS NULL AND v_consumable IS NULL
  THEN RAISE EXCEPTION 'FARM_FRUIT_FULFILLMENT_UNAVAILABLE'; END IF;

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
    'piece',v_item.piece,'requestId',p_request,'orderedAt',to_jsonb(v_at),'fulfilled',true);

  INSERT INTO public.farm_v2_terrace_fruit_orders
    (user_id,request_id,sku,quantity,zhu,bodhi,creation,period_key,piece,ordered_at,receipt)
  VALUES (p_user,p_request,v_item.sku,p_quantity,v_cost_zhu,v_cost_bodhi,v_cost_creation,
    v_period,v_item.piece,v_at,v_receipt);

  IF v_item.piece IS NOT NULL THEN
    INSERT INTO public.farm_v2_terrace_treasure_ownership(user_id,piece,acquired_at)
    VALUES(p_user,v_item.piece,v_at);
  ELSIF v_path IS NOT NULL THEN
    IF jsonb_typeof(v_storage #> v_path) IS DISTINCT FROM 'number'
    THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_UNAVAILABLE'; END IF;
    v_count:=(v_storage #>> v_path)::numeric;
    IF v_count<0 OR v_count<>trunc(v_count) OR v_count+p_quantity>
      (CASE WHEN p_sku='spirit-beast-food' THEN 9007199254740991 ELSE 2147483647 END)
    THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_LIMIT'; END IF;
    UPDATE public.farm_v2_player_state
      SET warehouse_state=jsonb_set(v_storage,v_path,to_jsonb(v_count+p_quantity),false),updated_at=now()
      WHERE user_id=p_user::text;
    IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_UNAVAILABLE'; END IF;
  ELSE
    INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
      VALUES(p_user::text,v_consumable,0) ON CONFLICT DO NOTHING;
    UPDATE public.farm_v2_consumable_balances SET quantity=quantity+p_quantity,updated_at=now()
      WHERE user_id=p_user::text AND item_id=v_consumable AND quantity<=2147483647-p_quantity;
    IF NOT FOUND THEN RAISE EXCEPTION 'FARM_FRUIT_WAREHOUSE_LIMIT'; END IF;
    INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
      VALUES(p_user::text,v_consumable,p_quantity,'fruit_shop',p_request::text);
  END IF;
  RETURN v_receipt;
END; $$;
REVOKE ALL ON FUNCTION public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer),
  public.farm_v2_terrace_fruit_shop_view(uuid),public.farm_v2_terrace_treasure_snapshot(uuid) FROM PUBLIC;
DO $acl$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer), public.farm_v2_terrace_fruit_shop_view(uuid), public.farm_v2_terrace_treasure_snapshot(uuid) FROM %I',r);
    END IF;
  END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer),
 public.farm_v2_terrace_fruit_shop_view(uuid),public.farm_v2_terrace_treasure_snapshot(uuid) TO farm_v2_runtime;

COMMIT;
