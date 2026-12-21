-- 仙果寶閣 (terrace fruit shop). Adapted from the approved release handoff
-- docs/sql/terrace/terrace-fruit-shop.sql: the synthetic-only guard, the
-- farm_v2_terrace schema and the cross-table dependencies are replaced with a
-- self-contained public schema ledger owned by the shop itself.
BEGIN;

CREATE TABLE IF NOT EXISTS public.farm_v2_terrace_fruit_catalog (
  ordinal smallint PRIMARY KEY CHECK (ordinal BETWEEN 1 AND 24),
  sku text NOT NULL UNIQUE,
  grade text NOT NULL CHECK (grade IN ('凡藏','靈藏','玄藏','妙藏','仙藏','御藏','聖藏','道藏')),
  label text NOT NULL,
  zhu integer NOT NULL CHECK (zhu >= 0),
  bodhi integer NOT NULL CHECK (bodhi >= 0),
  creation integer NOT NULL CHECK (creation >= 0),
  stock_period text NOT NULL CHECK (stock_period IN ('week','month','season','lifetime')),
  stock_cap smallint NOT NULL CHECK (stock_cap > 0),
  piece text UNIQUE CHECK (piece IN ('01','02','03','04','05','06')),
  CHECK (zhu + bodhi + creation > 0),
  CHECK (piece IS NULL OR (stock_period = 'lifetime' AND stock_cap = 1))
);

INSERT INTO public.farm_v2_terrace_fruit_catalog
  (ordinal,sku,grade,label,zhu,bodhi,creation,stock_period,stock_cap,piece) VALUES
  (1,'spirit-beast-food','凡藏','百味糧',5,0,0,'week',14,NULL),
  (2,'protection-talisman','凡藏','保護符',15,0,0,'week',7,NULL),
  (3,'random-yellow-planter','凡藏','隨機黃級盆栽',45,0,0,'week',3,NULL),
  (4,'yellow-upgrade-talisman','凡藏','黃級升級符',75,0,0,'week',2,NULL),
  (5,'double-harvest-talisman','靈藏','收成雙倍符',25,5,0,'week',3,NULL),
  (6,'instant-harvest-talisman','靈藏','靈田瞬收符',35,10,0,'week',3,NULL),
  (7,'random-mystic-planter','靈藏','隨機玄級盆栽',100,25,0,'month',4,NULL),
  (8,'mystic-upgrade-talisman','靈藏','玄級升級符',125,35,0,'month',3,NULL),
  (9,'spirit-sand','玄藏','蘊靈砂',0,10,0,'month',40,NULL),
  (10,'sky-jade','玄藏','九霄玉髓',0,15,0,'month',20,NULL),
  (11,'random-earth-planter','玄藏','隨機地級盆栽',160,80,0,'month',3,NULL),
  (12,'earth-upgrade-talisman','玄藏','地級升級符',200,100,0,'month',2,NULL),
  (13,'chaos-crystal','妙藏','混沌晶華',0,0,10,'month',5,NULL),
  (14,'random-heaven-planter','妙藏','隨機天級盆栽',325,160,55,'season',3,NULL),
  (15,'select-heaven-planter','妙藏','自選天級盆栽',540,270,90,'season',2,NULL),
  (16,'random-saint-planter','仙藏','隨機聖級盆栽',770,380,130,'season',2,NULL),
  (17,'amethyst-tree','仙藏','紫晶寶樹',860,430,140,'lifetime',1,'01'),
  (18,'select-saint-planter','御藏','自選聖級盆栽',1260,630,210,'season',1,NULL),
  (19,'nine-dragon-ding','御藏','九龍御鼎',1510,760,250,'lifetime',1,'02'),
  (20,'random-divine-planter','聖藏','隨機神級盆栽',2160,1080,360,'season',1,NULL),
  (21,'cosmic-sacred-tree','聖藏','乾坤聖樹',2590,1300,430,'lifetime',1,'03'),
  (22,'realm-scroll','聖藏','山河社稷圖',2880,1440,480,'lifetime',1,'04'),
  (23,'creation-ding','道藏','造化神鼎',4360,2180,730,'lifetime',1,'05'),
  (24,'dao-wheel','道藏','諸天道輪',4750,2380,790,'lifetime',1,'06')
ON CONFLICT (ordinal) DO NOTHING;

-- Fruit is earned only by an authoritative grant writer (terrace clears).
CREATE TABLE IF NOT EXISTS public.farm_v2_terrace_fruit_grants (
  grant_id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  zhu integer NOT NULL DEFAULT 0 CHECK (zhu >= 0),
  bodhi integer NOT NULL DEFAULT 0 CHECK (bodhi >= 0),
  creation integer NOT NULL DEFAULT 0 CHECK (creation >= 0),
  source text NOT NULL,
  cleared_at timestamptz NOT NULL DEFAULT now(),
  CHECK (zhu + bodhi + creation > 0)
);
CREATE INDEX IF NOT EXISTS farm_v2_terrace_fruit_grants_user_time
  ON public.farm_v2_terrace_fruit_grants (user_id, cleared_at);

CREATE TABLE IF NOT EXISTS public.farm_v2_terrace_fruit_orders (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  sku text NOT NULL REFERENCES public.farm_v2_terrace_fruit_catalog (sku),
  quantity smallint NOT NULL CHECK (quantity > 0),
  zhu integer NOT NULL CHECK (zhu >= 0),
  bodhi integer NOT NULL CHECK (bodhi >= 0),
  creation integer NOT NULL CHECK (creation >= 0),
  period_key text NOT NULL,
  piece text,
  ordered_at timestamptz NOT NULL DEFAULT now(),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS farm_v2_terrace_fruit_orders_user_time
  ON public.farm_v2_terrace_fruit_orders (user_id, ordered_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS farm_v2_terrace_fruit_orders_piece
  ON public.farm_v2_terrace_fruit_orders (user_id, piece) WHERE piece IS NOT NULL;

ALTER TABLE public.farm_v2_terrace_fruit_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_terrace_fruit_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_terrace_fruit_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_terrace_fruit_catalog, public.farm_v2_terrace_fruit_grants,
  public.farm_v2_terrace_fruit_orders FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.farm_v2_terrace_fruit_grants_grant_id_seq FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_period_key(p_period text, p_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT CASE p_period
    WHEN 'lifetime' THEN 'lifetime'
    WHEN 'season' THEN to_char(p_at,'YYYY') || '-S' || (extract(quarter FROM p_at))::int::text
    WHEN 'month' THEN to_char(p_at,'YYYY-MM')
    ELSE 'W' || to_char(date_trunc('week',p_at),'YYYY-MM-DD')
  END;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_shop_balance_at(p_user uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  WITH earned AS (
    SELECT coalesce(sum(zhu),0) z, coalesce(sum(bodhi),0) b, coalesce(sum(creation),0) c
    FROM public.farm_v2_terrace_fruit_grants WHERE user_id = p_user AND cleared_at <= p_at
  ), spent AS (
    SELECT coalesce(sum(zhu),0) z, coalesce(sum(bodhi),0) b, coalesce(sum(creation),0) c
    FROM public.farm_v2_terrace_fruit_orders WHERE user_id = p_user AND ordered_at <= p_at
  )
  SELECT jsonb_build_object('zhuguo', earned.z - spent.z, 'putiguo', earned.b - spent.b,
    'zaohuaguo', earned.c - spent.c) FROM earned CROSS JOIN spent;
$$;

CREATE OR REPLACE FUNCTION public.farm_v2_terrace_fruit_shop_view(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'balance', public.farm_v2_terrace_fruit_shop_balance_at(p_user, now()),
    'catalog', coalesce(jsonb_agg(jsonb_build_object(
      'ordinal', c.ordinal, 'sku', c.sku, 'grade', c.grade, 'label', c.label,
      'zhu', c.zhu, 'bodhi', c.bodhi, 'creation', c.creation,
      'stockPeriod', c.stock_period, 'stockCap', c.stock_cap, 'piece', c.piece,
      'periodKey', public.farm_v2_terrace_fruit_period_key(c.stock_period, now()),
      'soldInPeriod', coalesce(s.sold,0), 'remaining', greatest(0, c.stock_cap - coalesce(s.sold,0))
    ) ORDER BY c.ordinal), '[]'::jsonb)
  )
  FROM public.farm_v2_terrace_fruit_catalog c
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(o.quantity),0) sold FROM public.farm_v2_terrace_fruit_orders o
    WHERE o.user_id = p_user AND o.sku = c.sku
      AND o.period_key = public.farm_v2_terrace_fruit_period_key(c.stock_period, now())
  ) s ON true;
$$;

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

  RETURN v_receipt;
END; $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_v2_runtime') THEN
    GRANT SELECT ON public.farm_v2_terrace_fruit_catalog TO farm_v2_runtime;
    GRANT SELECT, INSERT ON public.farm_v2_terrace_fruit_orders TO farm_v2_runtime;
    GRANT SELECT, INSERT ON public.farm_v2_terrace_fruit_grants TO farm_v2_runtime;
    GRANT USAGE ON SEQUENCE public.farm_v2_terrace_fruit_grants_grant_id_seq TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_fruit_shop_view(uuid) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_fruit_shop_balance_at(uuid,timestamptz) TO farm_v2_runtime;
    GRANT EXECUTE ON FUNCTION public.farm_v2_terrace_fruit_period_key(text,timestamptz) TO farm_v2_runtime;
  END IF;
END $$;

COMMIT;
