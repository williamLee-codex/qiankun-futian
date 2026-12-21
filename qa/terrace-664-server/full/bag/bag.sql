
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT terrace_spirit_qa.isolated()
 OR to_regclass('public.farm_v2_consumable_balances') IS NULL OR to_regclass('terrace_chest.qa_inventory_grants') IS NULL
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='terrace_tap_worker_qa'
  AND NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls))
 THEN RAISE EXCEPTION 'TERRACE_BAG_QA_ONLY'; END IF;
 IF EXISTS(SELECT FROM terrace_chest.qa_inventory_grants) THEN RAISE EXCEPTION 'TERRACE_BAG_REQUIRES_EMPTY_GRANTS'; END IF;
END $guard$;
ALTER TABLE terrace_chest.qa_inventory_grants ADD COLUMN granted_at timestamptz NOT NULL DEFAULT statement_timestamp();
CREATE INDEX terrace_chest_grant_owner_at ON terrace_chest.qa_inventory_grants(owner_id,granted_at);
ALTER TABLE terrace_chest.qa_inventory_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_chest.qa_inventory_grants FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

CREATE FUNCTION terrace_tap_qa.apply_chest_reward() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE player public.farm_v2_player_state%rowtype; item text; workshop jsonb; path text[]; held text; n int;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_BAG_QA_ONLY'; END IF;
 SELECT * INTO player FROM public.farm_v2_player_state WHERE user_id=NEW.owner_id::text FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_OWNER_MISSING'; END IF;
 IF NEW.reward IN('vermilion_fruit','bodhi_fruit','creation_fruit') THEN
  -- The existing fruit balance reader below adds this immutable grant row.
  RETURN NEW;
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
REVOKE ALL ON FUNCTION terrace_tap_qa.apply_chest_reward() FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
CREATE TRIGGER chest_to_native_farm BEFORE INSERT ON terrace_chest.qa_inventory_grants
 FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.apply_chest_reward();

CREATE FUNCTION terrace_tap_qa.chest_talisman_credit(p_actor uuid,p_id text,p_at timestamptz) RETURNS bigint
 LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(sum(amount),0) FROM terrace_chest.qa_inventory_grants WHERE owner_id=p_actor AND reward=p_id AND granted_at<=p_at
$$;
REVOKE ALL ON FUNCTION terrace_tap_qa.chest_talisman_credit(uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;

-- Refuse unknown function revisions rather than silently pointing at a shadow balance.
DO $patch$
DECLARE sql text; mark text; new_piece text;
BEGIN
 SELECT pg_get_functiondef('farm_v2_terrace.fruit_shop_balance_at(uuid,timestamptz)'::regprocedure) INTO sql;
 mark:='SELECT jsonb_build_object(''zhuguo'',earned.z-spent.z,''putiguo'',earned.b-spent.b,''zaohuaguo'',earned.c-spent.c)';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_BAG_UNKNOWN_FRUIT_BALANCE'; END IF;
 new_piece:='SELECT jsonb_build_object(''zhuguo'',earned.z-spent.z+ch.z,''putiguo'',earned.b-spent.b+ch.b,''zaohuaguo'',earned.c-spent.c+ch.c)';
 sql:=replace(sql,mark,new_piece);
 mark:='FROM earned CROSS JOIN spent;';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_BAG_UNKNOWN_FRUIT_JOIN'; END IF;
 new_piece:=$q$FROM earned CROSS JOIN spent CROSS JOIN LATERAL (
  SELECT coalesce(sum(amount) FILTER(WHERE reward='vermilion_fruit'),0) z,
   coalesce(sum(amount) FILTER(WHERE reward='bodhi_fruit'),0) b,
   coalesce(sum(amount) FILTER(WHERE reward='creation_fruit'),0) c
  FROM terrace_chest.qa_inventory_grants WHERE owner_id=p_actor AND granted_at<=p_at
 ) ch;$q$;
 EXECUTE replace(sql,mark,new_piece);
 SELECT pg_get_functiondef('farm_v2_terrace.tian_gong_status_at(uuid,timestamptz)'::regprocedure) INTO sql;
 mark:='coalesce(o.purchased_total,0)-u.used_total';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_BAG_UNKNOWN_TALISMAN_STATUS'; END IF;
 EXECUTE replace(sql,mark,'coalesce(o.purchased_total,0)+terrace_tap_qa.chest_talisman_credit(p_actor,c.id,p_at)-u.used_total');
 SELECT pg_get_functiondef('farm_v2_terrace.tian_gong_debit_proof_at(uuid,uuid,uuid,text,timestamptz)'::regprocedure) INTO sql;
 mark:='IF purchased<=used_total THEN';
 IF cardinality(string_to_array(sql,mark))<>2 THEN RAISE EXCEPTION 'TERRACE_BAG_UNKNOWN_TALISMAN_DEBIT'; END IF;
 EXECUTE replace(sql,mark,'purchased:=purchased+terrace_tap_qa.chest_talisman_credit(p_actor,p_id,p_at); IF purchased<=used_total THEN');
END $patch$;

-- Owner id comes from private gateway control; presentation and unlock remain in client integration.
CREATE FUNCTION terrace_tap_qa.open_into_farm(
 p_actor uuid,p_request uuid,p_tier text,p_count int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RAISE EXCEPTION 'TERRACE_BAG_QA_ONLY'; END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_tier IS NULL OR p_tier NOT IN('F','L','X') OR p_count<=0
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 -- Keep native shop order: player state -> display -> chest ownership.
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_initialized'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 BEGIN
  RETURN terrace_chest.open_fifo(p_actor,p_request,p_tier,p_count);
 EXCEPTION WHEN SQLSTATE 'P73B1' THEN
  RETURN jsonb_build_object('status','inventory_unavailable');
 END;
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.open_into_farm(uuid,uuid,text,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION terrace_tap_qa.open_into_farm(uuid,uuid,text,int) TO terrace_tap_worker_qa;
COMMIT;
