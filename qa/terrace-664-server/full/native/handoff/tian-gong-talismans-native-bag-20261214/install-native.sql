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
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_gong_status_at(p_actor uuid,p_at timestamptz) RETURNS jsonb LANGUAGE plpgsql
STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE w date;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT c.week_key INTO w FROM farm_v2_terrace.clock_at(p_at) c;
 RETURN jsonb_build_object('status','ok','week_key',w,'balance',farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at),
  'items',(SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.label,'grade',c.grade,
    'cost',jsonb_build_object('zhuguo',c.zhu,'putiguo',c.bodhi,'zaohuaguo',c.creation),
    'weekly_supply',c.weekly_supply,'weekly_use_cap',c.weekly_use_cap,
    'remaining_supply',c.weekly_supply-coalesce(o.purchased_week,0),'remaining_use',c.weekly_use_cap-u.used_week,
    'ledger_owned',coalesce(o.purchased_total,0)-u.used_total,'native_bag_connected',true,
    'native_item','farm_tian_gong_'||lower(c.id),'native_owned',coalesce(n.quantity,0),'effects_enabled',false) ORDER BY c.id)
  FROM farm_v2_terrace.tian_gong_catalog c
  LEFT JOIN public.farm_v2_consumable_balances n ON n.user_id=p_actor::text AND n.item_id='farm_tian_gong_'||lower(c.id)
  CROSS JOIN LATERAL (SELECT sum(quantity) purchased_total,sum(quantity) FILTER(WHERE week_key=w) purchased_week
    FROM farm_v2_terrace.tian_gong_orders o WHERE o.actor_id=p_actor AND o.id=c.id AND o.ordered_at<=p_at) o
  CROSS JOIN LATERAL (SELECT count(*) used_total,count(*) FILTER(WHERE week_key=w) used_week
    FROM farm_v2_terrace.tian_gong_usage u WHERE u.actor_id=p_actor AND u.id=c.id AND u.used_at<=p_at) u));
END $$;

CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_gong_redeem_at(p_actor uuid,p_request uuid,p_id text,p_qty integer,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c farm_v2_terrace.tian_gong_catalog%ROWTYPE; prior farm_v2_terrace.tian_gong_orders%ROWTYPE;
 w date; used bigint; wallet jsonb; z integer; b integer; r jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_id IS NULL OR length(p_id)<>3 OR p_qty IS NULL OR p_qty NOT BETWEEN 1 AND 5
 OR p_week IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 PERFORM 1 FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_initialized'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF prior.id=p_id AND prior.quantity=p_qty AND prior.week_key=p_week THEN RETURN prior.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND request_id=p_request)
  OR EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND ordered_at>p_at)
  OR EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=p_actor AND ordered_at>p_at)
  OR EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND used_at>p_at)
 THEN RETURN jsonb_build_object('status','stale_time'); END IF;
 SELECT c0.week_key INTO w FROM farm_v2_terrace.clock_at(p_at) c0;
 IF w<>p_week THEN RETURN jsonb_build_object('status','period_changed'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.tian_gong_catalog WHERE id=p_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_sku'); END IF;
 SELECT coalesce(sum(quantity),0) INTO used FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=p_actor AND id=p_id AND week_key=w;
 IF p_qty>c.weekly_supply-used THEN RETURN jsonb_build_object('status','stock_unavailable'); END IF;
 z:=c.zhu*p_qty; b:=c.bodhi*p_qty;
 wallet:=farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at);
 IF (wallet->>'zhuguo')::bigint<z OR (wallet->>'putiguo')::bigint<b THEN RETURN jsonb_build_object('status','insufficient_fruit'); END IF;
 r:=jsonb_build_object('status','ok','id',p_id,'order_id',p_request,'week_key',w,'quantity',p_qty,
 'charged',jsonb_build_object('zhuguo',z,'putiguo',b,'zaohuaguo',0),'remaining_supply',c.weekly_supply-used-p_qty,
 'native_bag_connected',false,'effects_enabled',false);
 INSERT INTO farm_v2_terrace.tian_gong_orders VALUES(p_actor,p_request,p_id,w,p_qty,z,b,p_at,r) RETURNING receipt INTO r;
 RETURN r;
END $$;

-- This is a debit-only internal proof, NOT an enabled activation route. A real effect handler
-- must validate its own pending/slot/effect rules and apply the effect in the same transaction.
CREATE OR REPLACE FUNCTION farm_v2_terrace.tian_gong_debit_proof_at(p_actor uuid,p_request uuid,p_team uuid,p_id text,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c farm_v2_terrace.tian_gong_catalog%ROWTYPE; prior farm_v2_terrace.tian_gong_usage%ROWTYPE;
 w date; opened boolean; week_used bigint; used_total bigint; purchased bigint; r jsonb;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_id IS NULL OR length(p_id)<>3 OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT c0.week_key,c0.opens INTO w,opened FROM farm_v2_terrace.clock_at(p_at) c0;
 -- Maintain actual team-first lock order used by canonical hit handler.
 PERFORM 1 FROM farm_v2_terrace.week_runs WHERE team_id=p_team AND week_key=w AND sealed FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF prior.id=p_id AND prior.team_id=p_team THEN RETURN prior.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF NOT opened THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM 1 FROM farm_v2_terrace.week_runs r JOIN farm_v2_terrace.members m USING (team_id,week_key)
 WHERE r.team_id=p_team AND r.week_key=w AND r.sealed AND m.actor_id=p_actor AND m.active AND m.joined_at<=p_at FOR UPDATE OF m;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','membership_required'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND request_id=p_request)
 OR EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=p_actor AND request_id=p_request)
 THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=p_actor AND ordered_at>p_at)
 OR EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND used_at>p_at)
 THEN RETURN jsonb_build_object('status','stale_time'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.tian_gong_catalog WHERE id=p_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_sku'); END IF;
 SELECT count(*) FILTER(WHERE week_key=w),count(*) INTO week_used,used_total FROM farm_v2_terrace.tian_gong_usage WHERE actor_id=p_actor AND id=p_id;
 IF week_used>=c.weekly_use_cap THEN RETURN jsonb_build_object('status','weekly_use_unavailable'); END IF;
 SELECT coalesce(sum(quantity),0) INTO purchased FROM farm_v2_terrace.tian_gong_orders WHERE actor_id=p_actor AND id=p_id;
 IF purchased<=used_total THEN RETURN jsonb_build_object('status','no_inventory'); END IF;
 r:=jsonb_build_object('status','ok','request_id',p_request,'id',p_id,'team_id',p_team,'week_key',w,
 'remaining_use',c.weekly_use_cap-week_used-1,'ledger_owned',purchased-used_total-1,'effects_enabled',false);
 INSERT INTO farm_v2_terrace.tian_gong_usage VALUES(p_actor,p_request,p_id,p_team,w,p_at,r) RETURNING receipt INTO r;
 RETURN r;
END $$;

COMMIT;
