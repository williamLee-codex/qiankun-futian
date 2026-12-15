-- Guarded synthetic integration only: native Farm table shapes, disposable data.
-- Stock rollover is not scheduled here. A future authority must register confirmed ranges.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.fruit_shop_orders') IS NULL OR to_regclass('public.farm_v2_consumable_balances') IS NULL
 OR to_regclass('public.farm_v2_consumable_ledger') IS NULL OR to_regclass('public.farm_v2_player_state') IS NULL
 OR to_regclass('public.farm_v2_mutation') IS NULL
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S')
     AND c.relname NOT IN ('farm_v2_player_state','farm_v2_land','farm_v2_mutation','farm_v2_consumable_balances','farm_v2_consumable_ledger'))
 OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
    AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_PERIODIC_SHOP_SYNTHETIC_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.fruit_shop_periods (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN('week','month','season')),
 span tstzrange NOT NULL CHECK (NOT isempty(span) AND lower_inc(span) AND NOT upper_inc(span)
   AND NOT lower_inf(span) AND NOT upper_inf(span) AND isfinite(lower(span)) AND isfinite(upper(span))),
 EXCLUDE USING gist (span WITH &&) WHERE(kind='week'),
 EXCLUDE USING gist (span WITH &&) WHERE(kind='month'),
 EXCLUDE USING gist (span WITH &&) WHERE(kind='season')
);
ALTER TABLE farm_v2_terrace.fruit_shop_orders ADD COLUMN stock_epoch uuid REFERENCES farm_v2_terrace.fruit_shop_periods(id);
ALTER TABLE farm_v2_terrace.fruit_shop_orders ADD COLUMN selected_species integer[],
 ADD CONSTRAINT terrace_choice_matches_sku CHECK (selected_species IS NULL OR (
   stock_epoch IS NOT NULL AND sku='select-heaven-planter' AND quantity BETWEEN 1 AND 2
   AND array_ndims(selected_species)=1 AND array_lower(selected_species,1)=1
   AND cardinality(selected_species)=quantity AND selected_species<@ARRAY[1,2,3,4,5,6]));
CREATE INDEX terrace_fruit_period_orders ON farm_v2_terrace.fruit_shop_orders(actor_id,sku,stock_epoch) WHERE stock_epoch IS NOT NULL;
ALTER TABLE farm_v2_terrace.fruit_shop_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.fruit_shop_periods FROM PUBLIC,anon,authenticated;

CREATE FUNCTION farm_v2_terrace.fruit_shop_period_at(k text,t timestamptz) RETURNS uuid
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT id FROM farm_v2_terrace.fruit_shop_periods WHERE kind=k AND span @> t;
$$;

-- Existing Farm grants: task/sign-in native consumables, workshop food/material paths,
-- and the existing sign-in random pot format. Ambiguous/unwired SKUs remain unavailable.
CREATE FUNCTION farm_v2_terrace.periodic_delivery_bindings()
RETURNS TABLE(sku text,kind text,native_item text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT v.sku,v.kind,v.native_item FROM (VALUES
 ('protection-talisman','consumable','farm_protection_1h'),
 ('double-harvest-talisman','consumable','double_harvest'),
 ('instant-harvest-talisman','consumable','instant_harvest'),
 ('yellow-upgrade-talisman','consumable','yellow_upgrade'),
 ('mystic-upgrade-talisman','consumable','mystic_upgrade'),
 ('spirit-sand','material','蘊靈砂'),('sky-jade','material','九霄玉髓'),
 ('spirit-beast-food','food','petFood'),('random-yellow-planter','planter','黃'),
 ('random-mystic-planter','planter','玄'),('random-earth-planter','planter','地'),('random-heaven-planter','planter','天'),
 ('select-heaven-planter','planter_choice','天')) AS v(sku,kind,native_item)
 UNION ALL
 -- Only after the existing Farm 0027 native consumer and validated allowlist are both present.
 SELECT 'earth-upgrade-talisman','consumable','earth_upgrade'
 WHERE to_regprocedure('farm_v2_rewards.upgrade_planter_pot(text,text,text,text)') IS NOT NULL
 AND EXISTS (
   SELECT 1 FROM pg_constraint
   WHERE conrelid=to_regclass('public.farm_v2_consumable_balances')
     AND conname='farm_v2_consumable_balances_item_id_v2_check'
     AND contype='c' AND convalidated
     AND pg_get_constraintdef(oid) LIKE '%''earth_upgrade''%'
 );
$$;

CREATE FUNCTION farm_v2_terrace.periodic_fruit_snapshot_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN jsonb_build_object('status','invalid_input')
 ELSE jsonb_build_object('status','ok','balance',farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at),'items',
 (SELECT jsonb_agg(jsonb_build_object(
  'sku',c.sku,'name',c.label,'grade',c.grade,'period_id',per.id,
  'cost',jsonb_build_object('zhuguo',c.zhu,'putiguo',c.bodhi,'zaohuaguo',c.creation),
  'stock',jsonb_build_object('period',c.stock_period,'quantity',c.stock_cap),
  'remaining',CASE WHEN bind.sku IS NOT NULL AND per.id IS NOT NULL THEN greatest(0,c.stock_cap-coalesce(used.n,0)) END,
  'delivery_bound',bind.sku IS NOT NULL,
  'choice_species',CASE WHEN bind.kind='planter_choice' THEN ARRAY[1,2,3,4,5,6] END) ORDER BY c.ordinal)
  FROM farm_v2_terrace.fruit_shop_catalog c
  LEFT JOIN farm_v2_terrace.periodic_delivery_bindings() bind USING(sku)
  CROSS JOIN LATERAL (SELECT farm_v2_terrace.fruit_shop_period_at(c.stock_period,p_at) id) per
  CROSS JOIN LATERAL (SELECT sum(o.quantity) n FROM farm_v2_terrace.fruit_shop_orders o
   WHERE o.actor_id=p_actor AND o.sku=c.sku AND o.stock_epoch=per.id AND o.ordered_at<=p_at) used
  WHERE c.stock_period<>'lifetime')
 ) END;
$$;

CREATE FUNCTION farm_v2_terrace.redeem_periodic_fruit_choice_at(
 p_actor uuid,p_request uuid,p_sku text,p_quantity int,p_expected_period uuid,p_at timestamptz,p_species integer[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 item farm_v2_terrace.fruit_shop_catalog%ROWTYPE;
 prior farm_v2_terrace.fruit_shop_orders%ROWTYPE;
 actor public.farm_v2_player_state%ROWTYPE;
 binding record; period_id uuid;
 used bigint; charge_z int; charge_b int; charge_c int;
 balances jsonb; wh jsonb; workshop jsonb; path text[]; old_amount text;
 grant_receipt jsonb; pots jsonb; res jsonb;
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_actor IS NULL OR p_request IS NULL OR p_sku IS NULL OR char_length(p_sku)>60 OR p_quantity IS NULL
 OR p_quantity<1 OR p_expected_period IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 -- Follow native Farm's player row first; every boutique debit also shares one actor lock.
 SELECT * INTO actor FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_initialized'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF prior.sku=p_sku AND prior.quantity=p_quantity AND prior.stock_epoch=p_expected_period
   AND prior.selected_species IS NOT DISTINCT FROM p_species THEN RETURN prior.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND ordered_at>p_at)
  THEN RETURN jsonb_build_object('status','stale_time'); END IF;
 SELECT * INTO item FROM farm_v2_terrace.fruit_shop_catalog WHERE sku=p_sku;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_sku'); END IF;
 SELECT * INTO binding FROM farm_v2_terrace.periodic_delivery_bindings() WHERE sku=p_sku;
 IF NOT FOUND OR item.stock_period='lifetime' THEN RETURN jsonb_build_object('status','delivery_unavailable'); END IF;
 IF binding.kind='planter_choice' THEN
  IF p_species IS NULL OR p_quantity>item.stock_cap OR array_ndims(p_species) IS DISTINCT FROM 1
   OR array_lower(p_species,1) IS DISTINCT FROM 1 OR cardinality(p_species)<>p_quantity
   OR EXISTS(SELECT 1 FROM unnest(p_species) AS choice(species) WHERE species IS NULL OR species NOT BETWEEN 1 AND 6)
   THEN RETURN jsonb_build_object('status','invalid_choice'); END IF;
 ELSIF p_species IS NOT NULL THEN RETURN jsonb_build_object('status','invalid_choice'); END IF;
 period_id:=farm_v2_terrace.fruit_shop_period_at(item.stock_period,p_at);
 IF period_id IS NULL THEN RETURN jsonb_build_object('status','period_unconfigured'); END IF;
 IF period_id<>p_expected_period THEN RETURN jsonb_build_object('status','period_changed'); END IF;
 SELECT coalesce(sum(quantity),0) INTO used FROM farm_v2_terrace.fruit_shop_orders
  WHERE actor_id=p_actor AND sku=p_sku AND stock_epoch=period_id;
 IF p_quantity>item.stock_cap-used THEN RETURN jsonb_build_object('status','stock_unavailable'); END IF;
 charge_z:=item.zhu*p_quantity;charge_b:=item.bodhi*p_quantity;charge_c:=item.creation*p_quantity;
 balances:=farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at);
 IF (balances->>'zhuguo')::bigint<charge_z OR (balances->>'putiguo')::bigint<charge_b OR (balances->>'zaohuaguo')::bigint<charge_c
 THEN RETURN jsonb_build_object('status','insufficient_fruit'); END IF;
 grant_receipt:=jsonb_build_object('item',binding.native_item,'quantity',p_quantity);
 IF binding.kind='consumable' THEN
  INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity,updated_at)
  VALUES(p_actor::text,binding.native_item,p_quantity,p_at)
  ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=public.farm_v2_consumable_balances.quantity+excluded.quantity,
     updated_at=greatest(public.farm_v2_consumable_balances.updated_at,excluded.updated_at)
  WHERE public.farm_v2_consumable_balances.quantity<=2147483647-excluded.quantity;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','inventory_overflow'); END IF;
  INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
  VALUES(p_actor::text,binding.native_item,p_quantity,'farm_v2_terrace_shop',p_request::text,p_at);
 ELSE
  IF EXISTS(SELECT 1 FROM public.farm_v2_mutation m WHERE m.user_id=p_actor::text
    AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
    AND m.wallet_transaction->'assetPlan' IS NOT NULL)
   THEN RETURN jsonb_build_object('status','recovery_required'); END IF;
  wh:=actor.warehouse_state;
  workshop:=coalesce(wh->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}');
  IF jsonb_typeof(wh) IS DISTINCT FROM 'object' OR jsonb_typeof(workshop->'materials') IS DISTINCT FROM 'object'
   OR jsonb_typeof(workshop->'pots') IS DISTINCT FROM 'array'
   THEN RETURN jsonb_build_object('status','inventory_shape_invalid'); END IF;
  IF binding.kind IN ('planter','planter_choice') THEN
   SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),
    'species',CASE WHEN binding.kind='planter_choice' THEN p_species[slot.n] ELSE 1+floor(random()*6)::int END,
    'grade',binding.native_item,'displayed',false,'acquiredAt',floor(extract(epoch FROM p_at)*1000)::bigint) ORDER BY slot.n)
   INTO pots FROM generate_series(1,p_quantity) AS slot(n);
   workshop:=jsonb_set(workshop,'{pots}',(workshop->'pots')||pots);
   grant_receipt:=grant_receipt||jsonb_build_object('pots',pots);
  ELSE
   path:=CASE WHEN binding.kind='food' THEN ARRAY['petFood'] ELSE ARRAY['materials',binding.native_item] END;
   old_amount:=workshop#>>path;
   IF binding.kind='food' AND old_amount IS NULL THEN old_amount:='0'; END IF;
   IF coalesce(old_amount,'') !~ '^[0-9]{1,10}$'
    THEN RETURN jsonb_build_object('status','inventory_shape_invalid'); END IF;
   IF old_amount::bigint>2147483647-p_quantity THEN RETURN jsonb_build_object('status','inventory_overflow'); END IF;
   workshop:=jsonb_set(workshop,path,to_jsonb(old_amount::bigint+p_quantity));
  END IF;
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(wh,'{workshop}',workshop),
    updated_at=greatest(updated_at,p_at) WHERE user_id=p_actor::text;
 END IF;
 res:=jsonb_build_object('status','ok','order_id',p_request,'sku',p_sku,'quantity',p_quantity,
  'period_id',period_id,'remaining',item.stock_cap-used-p_quantity,'delivery',grant_receipt,
  'charged',jsonb_build_object('zhuguo',charge_z,'putiguo',charge_b,'zaohuaguo',charge_c),
  'balance',jsonb_build_object('zhuguo',(balances->>'zhuguo')::bigint-charge_z,
   'putiguo',(balances->>'putiguo')::bigint-charge_b,'zaohuaguo',(balances->>'zaohuaguo')::bigint-charge_c));
 INSERT INTO farm_v2_terrace.fruit_shop_orders(actor_id,request_id,sku,quantity,zhu,bodhi,creation,ordered_at,receipt,stock_epoch,selected_species)
 VALUES(p_actor,p_request,p_sku,p_quantity,charge_z,charge_b,charge_c,p_at,res,period_id,p_species);
 RETURN res;
END $$;
-- Existing periodic clients keep the order shape; chosen SKUs must send an explicit choice.
CREATE FUNCTION farm_v2_terrace.redeem_periodic_fruit_at(
 p_actor uuid,p_request uuid,p_sku text,p_quantity int,p_expected_period uuid,p_at timestamptz
) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT farm_v2_terrace.redeem_periodic_fruit_choice_at(p_actor,p_request,p_sku,p_quantity,p_expected_period,p_at,NULL::int[]);
$$;
REVOKE ALL ON FUNCTION farm_v2_terrace.redeem_periodic_fruit_choice_at(uuid,uuid,text,integer,uuid,timestamptz,integer[])
 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION farm_v2_terrace.fruit_shop_period_at(text,timestamptz), farm_v2_terrace.periodic_delivery_bindings(),
 farm_v2_terrace.periodic_fruit_snapshot_at(uuid,timestamptz),farm_v2_terrace.redeem_periodic_fruit_at(uuid,uuid,text,integer,uuid,timestamptz)
 FROM PUBLIC,anon,authenticated;
COMMIT;
