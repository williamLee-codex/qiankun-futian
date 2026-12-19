BEGIN;
DO $guard$
DECLARE actual text; old_name text; expected5 text; expected6 text;
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.tian_gong_orders') IS NULL
 THEN RAISE EXCEPTION 'TIAN_GONG_NATIVE_BAG_SYNTHETIC_ONLY'; END IF;
 CREATE TEMP TABLE tian_gong_check_reference(
  item_id text CONSTRAINT proof5 CHECK(item_id in ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade')),
  CONSTRAINT proof6 CHECK(item_id in ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade','earth_upgrade'))) ON COMMIT DROP;
 SELECT pg_get_constraintdef(oid) INTO expected5 FROM pg_constraint WHERE conrelid='pg_temp.tian_gong_check_reference'::regclass AND conname='proof5';
 SELECT pg_get_constraintdef(oid) INTO expected6 FROM pg_constraint WHERE conrelid='pg_temp.tian_gong_check_reference'::regclass AND conname='proof6';
 IF (SELECT count(*) FROM pg_constraint q JOIN pg_attribute a ON a.attrelid=q.conrelid AND a.attnum=ANY(q.conkey)
   WHERE q.conrelid='public.farm_v2_consumable_balances'::regclass AND q.contype='c' AND a.attname='item_id')<>1
 THEN RAISE EXCEPTION 'TIAN_GONG_UNKNOWN_NATIVE_CONSTRAINT'; END IF;
 SELECT conname,pg_get_constraintdef(oid) INTO old_name,actual FROM pg_constraint WHERE conrelid='public.farm_v2_consumable_balances'::regclass
  AND conname IN ('farm_v2_consumable_balances_item_id_check','farm_v2_consumable_balances_item_id_v2_check')
  AND contype='c' AND convalidated AND NOT connoinherit;
 IF actual IS NULL OR (old_name='farm_v2_consumable_balances_item_id_check' AND actual<>expected5)
 OR (old_name='farm_v2_consumable_balances_item_id_v2_check' AND actual<>expected6)
 THEN RAISE EXCEPTION 'TIAN_GONG_UNKNOWN_NATIVE_CONSTRAINT'; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.tian_gong_orders) OR EXISTS(SELECT FROM farm_v2_terrace.tian_gong_usage)
 THEN RAISE EXCEPTION 'TIAN_GONG_NATIVE_BAG_REQUIRES_EMPTY_FIXTURE'; END IF;
 EXECUTE format('ALTER TABLE public.farm_v2_consumable_balances DROP CONSTRAINT %I',old_name);
 EXECUTE format('ALTER TABLE public.farm_v2_consumable_balances ADD CONSTRAINT %I CHECK (',old_name)||
  regexp_replace(actual,'^CHECK \((.*)\)$','\1')||
  ' OR item_id IN (''farm_tian_gong_t01'',''farm_tian_gong_t02'',''farm_tian_gong_t03'',''farm_tian_gong_t04'',''farm_tian_gong_t05'',''farm_tian_gong_t06'',
    ''farm_tian_gong_t07'',''farm_tian_gong_t08'',''farm_tian_gong_t09'',''farm_tian_gong_t10'',''farm_tian_gong_t11'',''farm_tian_gong_t12''))';
END $guard$;

CREATE FUNCTION farm_v2_terrace.tian_gong_native_bag_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE item text; delta int; ts timestamptz; origin text; owned int;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_GONG_NATIVE_BAG_SYNTHETIC_ONLY'; END IF;
 item:='farm_tian_gong_'||lower(NEW.id);
 IF TG_TABLE_NAME='tian_gong_orders' THEN
  delta:=NEW.quantity;ts:=NEW.ordered_at;origin:='farm_v2_terrace_tian_gong_buy';
  INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity,updated_at)
   VALUES(NEW.actor_id::text,item,delta,ts)
   ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=public.farm_v2_consumable_balances.quantity+excluded.quantity,
    updated_at=greatest(public.farm_v2_consumable_balances.updated_at,excluded.updated_at)
   WHERE public.farm_v2_consumable_balances.quantity<=2147483647-excluded.quantity RETURNING quantity INTO owned;
  IF NOT FOUND THEN RAISE EXCEPTION 'TIAN_GONG_NATIVE_BAG_OVERFLOW'; END IF;
 ELSE
  delta:=-1;ts:=NEW.used_at;origin:='farm_v2_terrace_tian_gong_use';
  UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,ts)
   WHERE user_id=NEW.actor_id::text AND item_id=item AND quantity>0 RETURNING quantity INTO owned;
  IF NOT FOUND THEN RAISE EXCEPTION 'TIAN_GONG_NATIVE_BAG_UNAVAILABLE'; END IF;
 END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
  VALUES(NEW.actor_id::text,item,delta,origin,NEW.request_id::text,ts);
 NEW.receipt:=NEW.receipt||jsonb_build_object('native_bag_connected',true,'native_item',item,'native_owned',owned);
 RETURN NEW;
END $$;
CREATE TRIGGER tian_gong_native_buy BEFORE INSERT ON farm_v2_terrace.tian_gong_orders
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.tian_gong_native_bag_apply();
CREATE TRIGGER tian_gong_native_use BEFORE INSERT ON farm_v2_terrace.tian_gong_usage
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.tian_gong_native_bag_apply();
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_gong_native_bag_apply() FROM PUBLIC,anon,authenticated;

-- Same row source as the native inventory, including the preserved legacy IDs.
-- Caller must resolve authenticated owner, never pass a client-selected actor.
CREATE FUNCTION farm_v2_terrace.tian_gong_native_bag(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=p_actor::text)
 THEN RETURN jsonb_build_object('status','not_initialized'); END IF;
 RETURN jsonb_build_object('status','ok','items',coalesce((SELECT jsonb_object_agg(item_id,quantity)
   FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text),'{}'::jsonb));
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_gong_native_bag(uuid) FROM PUBLIC,anon,authenticated;
