-- Staging-only bridge. Requires the reviewed native opening receipt and original
-- authoritative fruit economy; never reads terrace_chest.qa_inventory_grants.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT terrace_spirit_qa.isolated()
 OR to_regclass('terrace_chest.native_open_events') IS NULL
 OR to_regclass('farm_v2_terrace.tian_gong_fruit_receipts') IS NULL
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='terrace_chest.native_open_events'::regclass
  AND tgname='verify_native_chest_entitlement' AND tgfoid='terrace_tap_qa.apply_chest_reward()'::regprocedure AND tgenabled IN('O','A'))
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='terrace_chest.native_open_events'::regclass AND tgname='lock_native_open_events' AND tgenabled IN('O','A'))
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('terrace_tap_qa.apply_chest_reward()')
  AND md5(replace(prosrc,chr(13),''))='6527feb905f8bdfd2ae86cdfeab9ff54')
 OR EXISTS(SELECT FROM terrace_chest.qa_inventory_grants)
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='terrace_chest.qa_inventory_grants'::regclass AND tgname='block_legacy_qa_chest_grants' AND tgenabled IN('O','A'))
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('farm_v2_terrace.fruit_shop_balance_at(uuid,timestamptz)')
  AND md5(replace(prosrc,chr(13),'')) IN ('a3067ff87912c2c9adf7ce7cfe2adb5a','144a8784256f273f381c49813722f13d'))
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_FRUIT_STAGE_PREREQUISITE'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION terrace_tap_qa.apply_chest_reward() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE player public.farm_v2_player_state%rowtype; item text; workshop jsonb; path text[]; held text; n int;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_BAG_QA_ONLY'; END IF;
 SELECT * INTO player FROM public.farm_v2_player_state WHERE user_id=NEW.owner_id::text FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_OWNER_MISSING'; END IF;
 IF NEW.reward IN('vermilion_fruit','bodhi_fruit','creation_fruit') THEN
  IF NOT EXISTS(SELECT FROM terrace_chest.awards x
    WHERE x.id=NEW.chest_id AND x.owner_id=NEW.owner_id AND x.tier IN('F','L','X')
      AND x.reward=NEW.reward AND x.amount=NEW.amount)
  THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_FRUIT_RECEIPT_MISMATCH'; END IF;
  -- The immutable opening itself is the first-class credit. No other balance
  -- or receipt is written; the FIFO receipt insertion is in this transaction.
 ELSIF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_catalog WHERE id=NEW.reward) THEN
  item:='farm_tian_gong_'||lower(NEW.reward);
  INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity,updated_at)
  VALUES(NEW.owner_id::text,item,NEW.amount,NEW.granted_at)
  ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=public.farm_v2_consumable_balances.quantity+EXCLUDED.quantity,
   updated_at=greatest(public.farm_v2_consumable_balances.updated_at,EXCLUDED.updated_at)
  WHERE public.farm_v2_consumable_balances.quantity<=2147483647-EXCLUDED.quantity RETURNING quantity INTO n;
  IF NOT FOUND THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_CONSUMABLE_OVERFLOW'; END IF;
  INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
   VALUES(NEW.owner_id::text,item,NEW.amount,'farm_v2_terrace_chest_open',NEW.chest_id::text,NEW.granted_at);
 ELSIF NEW.reward IN('spirit_sand','celestial_jade_marrow') THEN
  IF EXISTS(SELECT FROM public.farm_v2_mutation m WHERE m.user_id=NEW.owner_id::text
     AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
     AND m.wallet_transaction->'assetPlan' IS NOT NULL)
  THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_RECOVERY_REQUIRED'; END IF;
  item:=CASE NEW.reward WHEN 'spirit_sand' THEN '蘊靈砂' ELSE '九霄玉髓' END;
  path:=ARRAY['materials',item];
  workshop:=coalesce(player.warehouse_state->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}');
  held:=workshop#>>path;
  IF jsonb_typeof(player.warehouse_state) IS DISTINCT FROM 'object'
  OR jsonb_typeof(workshop->'materials') IS DISTINCT FROM 'object'
  OR jsonb_typeof(workshop->'pots') IS DISTINCT FROM 'array'
  OR coalesce(held,'') !~ '^[0-9]{1,10}$'
  THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_WAREHOUSE_SHAPE'; END IF;
  IF held::bigint>2147483647-NEW.amount THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_MATERIAL_OVERFLOW'; END IF;
  workshop:=jsonb_set(workshop,path,to_jsonb(held::bigint+NEW.amount),false);
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(player.warehouse_state,'{workshop}',workshop),
   updated_at=greatest(updated_at,NEW.granted_at) WHERE user_id=NEW.owner_id::text;
 ELSE
  RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_UNKNOWN_REWARD';
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.fruit_shop_balance_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH earned AS (
  SELECT coalesce(sum(r.zhu),0) z,coalesce(sum(r.bodhi),0) b,coalesce(sum(r.creation),0) c
  FROM (
   SELECT b.zhu,b.bodhi,b.creation FROM farm_v2_terrace.base_fruit_grants b JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
   WHERE b.actor_id=p_actor AND l.cleared_at<=p_at
   UNION ALL
   SELECT f.zhu,f.bodhi,f.creation FROM farm_v2_terrace.tian_gong_fruit_receipts f JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
   WHERE f.actor_id=p_actor AND l.cleared_at<=p_at
   UNION ALL
   SELECT CASE WHEN g.reward='vermilion_fruit' THEN g.amount ELSE 0 END,
          CASE WHEN g.reward='bodhi_fruit' THEN g.amount ELSE 0 END,
          CASE WHEN g.reward='creation_fruit' THEN g.amount ELSE 0 END
   FROM terrace_chest.native_open_events g
   JOIN terrace_chest.awards a ON (a.id,a.owner_id,a.reward,a.amount)=(g.chest_id,g.owner_id,g.reward,g.amount)
   WHERE g.owner_id=p_actor AND g.granted_at<=p_at AND a.tier IN('F','L','X')
     AND g.reward IN('vermilion_fruit','bodhi_fruit','creation_fruit')
     AND EXISTS(
       SELECT FROM terrace_chest.open_receipts o
       WHERE o.owner_id=g.owner_id AND o.tier=a.tier AND o.receipt->>'status'='opened'
       AND o.receipt->'items' @> jsonb_build_array(jsonb_build_object('chest_id',g.chest_id,'reward',g.reward,'amount',g.amount))
     )
  ) r
 ), spent AS (
  SELECT coalesce(sum(all_spends.zhu),0) z,coalesce(sum(all_spends.bodhi),0) b,coalesce(sum(all_spends.creation),0) c
  FROM (
   SELECT o.zhu,o.bodhi,o.creation FROM farm_v2_terrace.fruit_shop_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
   UNION ALL
   SELECT o.zhu,o.bodhi,0 FROM farm_v2_terrace.tian_gong_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
  ) all_spends
 )
 SELECT jsonb_build_object('zhuguo',earned.z-spent.z,'putiguo',earned.b-spent.b,'zaohuaguo',earned.c-spent.c)
 FROM earned CROSS JOIN spent;
$$;
COMMIT;
