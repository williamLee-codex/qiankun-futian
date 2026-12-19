-- Synthetic Farm V2 only. Does not touch central currency, native Farm inventory, or production.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.treasure_ownership') IS NULL OR to_regclass('farm_v2_terrace.base_fruit_grants') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_SHOP_SYNTHETIC_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.fruit_shop_catalog (
 ordinal smallint PRIMARY KEY CHECK(ordinal BETWEEN 1 AND 24),
 sku text NOT NULL UNIQUE, grade text NOT NULL CHECK(grade IN ('凡藏','靈藏','玄藏','妙藏','仙藏','御藏','聖藏','道藏')),
 label text NOT NULL,
 zhu smallint NOT NULL CHECK (zhu>=0), bodhi smallint NOT NULL CHECK (bodhi>=0), creation smallint NOT NULL CHECK (creation>=0),
 stock_period text NOT NULL CHECK (stock_period IN ('week','month','season','lifetime')),
 stock_cap smallint NOT NULL CHECK(stock_cap>0),
 piece text UNIQUE CHECK(piece IN ('01','02','03','04','05','06')),
 CHECK (zhu+bodhi+creation>0),
 CHECK (piece IS NULL OR (stock_period='lifetime' AND stock_cap=1))
);
-- Values mirrored from terraceFruitCatalog.ts / approved handoff. The evidence suite checks all values.
INSERT INTO farm_v2_terrace.fruit_shop_catalog VALUES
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
 (24,'dao-wheel','道藏','諸天道輪',4750,2380,790,'lifetime',1,'06');

CREATE TABLE farm_v2_terrace.fruit_shop_orders (
 actor_id uuid NOT NULL, request_id uuid NOT NULL,
 sku text NOT NULL REFERENCES farm_v2_terrace.fruit_shop_catalog(sku),
 quantity smallint NOT NULL CHECK(quantity>0),
 zhu smallint NOT NULL CHECK(zhu>=0), bodhi smallint NOT NULL CHECK(bodhi>=0), creation smallint NOT NULL CHECK(creation>=0),
 ordered_at timestamptz NOT NULL CHECK(isfinite(ordered_at)),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 PRIMARY KEY(actor_id,request_id)
);
CREATE INDEX terrace_fruit_shop_actor_time ON farm_v2_terrace.fruit_shop_orders(actor_id,ordered_at);
ALTER TABLE farm_v2_terrace.fruit_shop_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.fruit_shop_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.fruit_shop_catalog,farm_v2_terrace.fruit_shop_orders FROM PUBLIC,anon,authenticated;

-- Balance derives only from the base-reward receipts and actual successful orders; no editable deposit input.
CREATE FUNCTION farm_v2_terrace.fruit_shop_balance_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH earned AS (
  SELECT coalesce(sum(r.zhu),0) z,coalesce(sum(r.bodhi),0) b,coalesce(sum(r.creation),0) c
  FROM farm_v2_terrace.base_fruit_grants r JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  WHERE r.actor_id=p_actor AND l.cleared_at<=p_at
 ), spent AS (
  SELECT coalesce(sum(o.zhu),0) z,coalesce(sum(o.bodhi),0) b,coalesce(sum(o.creation),0) c
  FROM farm_v2_terrace.fruit_shop_orders o WHERE o.actor_id=p_actor AND o.ordered_at<=p_at
 )
 SELECT jsonb_build_object('zhuguo',earned.z-spent.z,'putiguo',earned.b-spent.b,'zaohuaguo',earned.c-spent.c)
 FROM earned CROSS JOIN spent;
$$;

CREATE FUNCTION farm_v2_terrace.fruit_shop_snapshot_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN jsonb_build_object('status','invalid_input')
 ELSE jsonb_build_object('status','ok','balance',farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at),'items',
  (SELECT jsonb_agg(jsonb_build_object('sku',sku,'name',label,'grade',grade,
    'cost',jsonb_build_object('zhuguo',zhu,'putiguo',bodhi,'zaohuaguo',creation),
    'stock',jsonb_build_object('period',stock_period,'quantity',stock_cap),
    'remaining',CASE WHEN item.piece IS NULL THEN NULL WHEN already_owned THEN 0 ELSE stock_cap END,
    'delivery_bound',item.piece IS NOT NULL) ORDER BY ordinal)
   FROM farm_v2_terrace.fruit_shop_catalog item
   CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM farm_v2_terrace.treasure_ownership own
    WHERE own.actor_id=p_actor AND own.piece=item.piece AND own.acquired_at<=p_at) AS already_owned) ownership)
 ) END;
$$;

-- Authenticated actor and time must be resolved by a future trusted server, not a browser field.
-- Exactly one receipt doubles as the debit; delivery and debit are in the same transaction.
CREATE FUNCTION farm_v2_terrace.redeem_fruit_shop_at(p_actor uuid,p_request uuid,p_sku text,p_quantity int,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 item farm_v2_terrace.fruit_shop_catalog%ROWTYPE;
 prior farm_v2_terrace.fruit_shop_orders%ROWTYPE;
 owned_at timestamptz;
 balances jsonb;
 result jsonb;
BEGIN
 IF p_actor IS NULL OR p_request IS NULL OR p_sku IS NULL OR char_length(p_sku)>60 OR p_quantity IS NULL
  OR p_quantity<1 OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 -- Serialize account-wide spends of all 3 fruits, and keep acquisition ordered with display edits.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
   IF prior.sku=p_sku AND prior.quantity=p_quantity THEN RETURN prior.receipt; END IF;
   RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.fruit_shop_orders WHERE actor_id=p_actor AND ordered_at>p_at)
    OR EXISTS(SELECT 1 FROM farm_v2_terrace.treasure_display_edits WHERE actor_id=p_actor AND effective_at>p_at)
   THEN RETURN jsonb_build_object('status','stale_time'); END IF;
 SELECT * INTO item FROM farm_v2_terrace.fruit_shop_catalog WHERE sku=p_sku;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unknown_sku'); END IF;
 IF item.piece IS NULL THEN RETURN jsonb_build_object('status','delivery_unavailable'); END IF;
 IF p_quantity<>1 THEN RETURN jsonb_build_object('status','stock_unavailable'); END IF;
 SELECT acquired_at INTO owned_at FROM farm_v2_terrace.treasure_ownership WHERE actor_id=p_actor AND piece=item.piece;
 IF FOUND THEN
   IF owned_at>p_at THEN RETURN jsonb_build_object('status','stale_time'); END IF;
   RETURN jsonb_build_object('status','stock_unavailable');
 END IF;
 balances:=farm_v2_terrace.fruit_shop_balance_at(p_actor,p_at);
 IF (balances->>'zhuguo')::bigint<item.zhu OR (balances->>'putiguo')::bigint<item.bodhi
       OR (balances->>'zaohuaguo')::bigint<item.creation THEN RETURN jsonb_build_object('status','insufficient_fruit'); END IF;

 INSERT INTO farm_v2_terrace.treasure_ownership(actor_id,piece,acquired_at) VALUES (p_actor,item.piece,p_at);
 result:=jsonb_build_object('status','ok','order_id',p_request,'sku',item.sku,'quantity',p_quantity,'piece',item.piece,
   'ordered_at',p_at,'remaining',0,'charged',jsonb_build_object('zhuguo',item.zhu,'putiguo',item.bodhi,'zaohuaguo',item.creation),
   'balance',jsonb_build_object('zhuguo',(balances->>'zhuguo')::bigint-item.zhu,
     'putiguo',(balances->>'putiguo')::bigint-item.bodhi,'zaohuaguo',(balances->>'zaohuaguo')::bigint-item.creation));
 INSERT INTO farm_v2_terrace.fruit_shop_orders(actor_id,request_id,sku,quantity,zhu,bodhi,creation,ordered_at,receipt)
 VALUES(p_actor,p_request,item.sku,p_quantity,item.zhu,item.bodhi,item.creation,p_at,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.fruit_shop_balance_at(uuid,timestamptz),
 farm_v2_terrace.fruit_shop_snapshot_at(uuid,timestamptz),
 farm_v2_terrace.redeem_fruit_shop_at(uuid,uuid,text,integer,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
