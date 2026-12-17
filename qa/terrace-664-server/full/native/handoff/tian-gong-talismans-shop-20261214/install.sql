-- Disposable native PostgreSQL only; no deploy migration or native bag publication.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.fruit_shop_orders') IS NULL
 THEN RAISE EXCEPTION 'TIAN_GONG_SYNTHETIC_ONLY'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace.tian_gong_catalog(
 id text PRIMARY KEY CHECK (id ~ '^T(0[1-9]|1[0-2])$'),
 label text NOT NULL, grade text NOT NULL CHECK(grade IN ('凡藏','靈藏','玄藏')),
 zhu smallint NOT NULL CHECK(zhu>0), bodhi smallint NOT NULL CHECK(bodhi>=0),
 creation smallint NOT NULL DEFAULT 0 CHECK(creation=0),
 weekly_supply smallint NOT NULL CHECK(weekly_supply>0),
 weekly_use_cap smallint NOT NULL CHECK(weekly_use_cap=weekly_supply)
);
INSERT INTO farm_v2_terrace.tian_gong_catalog(id,label,grade,zhu,bodhi,weekly_supply,weekly_use_cap) VALUES
 ('T01','天工保底符','凡藏',8,0,5,5),('T02','天工增擊符','靈藏',12,3,5,5),('T03','天工滿印符','凡藏',5,0,1,1),
 ('T04','天工破岩符','凡藏',6,0,3,3),('T05','天工裂地符','靈藏',8,2,3,3),('T06','天工震山符','靈藏',10,2,2,2),
 ('T07','天工豐收符','玄藏',5,1,3,3),('T08','朱果賜福符','凡藏',5,0,3,3),('T09','菩提賜福符','靈藏',5,2,2,2),
 ('T10','造化賜福符','玄藏',5,3,1,1),('T11','天工感應符','靈藏',8,2,3,3),('T12','天工問道符','玄藏',15,5,1,1);
CREATE TABLE farm_v2_terrace.tian_gong_orders(
 actor_id uuid NOT NULL, request_id uuid NOT NULL, id text NOT NULL REFERENCES farm_v2_terrace.tian_gong_catalog,
 week_key date NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 5),
 zhu integer NOT NULL CHECK(zhu>=0), bodhi integer NOT NULL CHECK(bodhi>=0), ordered_at timestamptz NOT NULL CHECK(isfinite(ordered_at)),
 receipt jsonb NOT NULL, PRIMARY KEY(actor_id,request_id)
);
CREATE INDEX tian_gong_order_actor_sku_week ON farm_v2_terrace.tian_gong_orders(actor_id,id,week_key);
CREATE TABLE farm_v2_terrace.tian_gong_usage(
 actor_id uuid NOT NULL, request_id uuid NOT NULL, id text NOT NULL REFERENCES farm_v2_terrace.tian_gong_catalog,
 team_id uuid NOT NULL, week_key date NOT NULL, used_at timestamptz NOT NULL CHECK(isfinite(used_at)), receipt jsonb NOT NULL,
 PRIMARY KEY(actor_id,request_id), FOREIGN KEY(team_id,week_key,actor_id) REFERENCES farm_v2_terrace.members
);
CREATE INDEX tian_gong_usage_actor_sku_week ON farm_v2_terrace.tian_gong_usage(actor_id,id,week_key);
ALTER TABLE farm_v2_terrace.tian_gong_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.tian_gong_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.tian_gong_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.tian_gong_catalog,farm_v2_terrace.tian_gong_orders,farm_v2_terrace.tian_gong_usage FROM PUBLIC,anon,authenticated;
CREATE FUNCTION farm_v2_terrace.tian_gong_isolated() RETURNS boolean LANGUAGE sql STABLE
SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(current_setting('farm_v2.terrace_isolated',true) = 'synthetic-proof-only'
 AND current_database()='postgres' AND inet_server_addr()='127.0.0.1'::inet,false);
$$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.fruit_shop_balance_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 WITH earned AS (
  SELECT coalesce(sum(r.zhu),0) z,coalesce(sum(r.bodhi),0) b,coalesce(sum(r.creation),0) c
  FROM farm_v2_terrace.base_fruit_grants r JOIN farm_v2_terrace.layer_clears l USING(team_id,week_key,layer)
  WHERE r.actor_id=p_actor AND l.cleared_at<=p_at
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
-- Existing RPCs already take this actor lock. Reject a stale/reused legacy insert at commit boundary,
-- so tentative item grants from the existing RPC are reverted with their order.
CREATE FUNCTION farm_v2_terrace.tian_gong_legacy_order_guard() RETURNS trigger LANGUAGE plpgsql
SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_GONG_SYNTHETIC_ONLY'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||NEW.actor_id::text,0));
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_orders o WHERE o.actor_id=NEW.actor_id AND o.request_id=NEW.request_id)
 THEN RAISE EXCEPTION 'TIAN_GONG_REQUEST_CONFLICT'; END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.tian_gong_orders o WHERE o.actor_id=NEW.actor_id AND o.ordered_at>NEW.ordered_at)
 THEN RAISE EXCEPTION 'TIAN_GONG_STALE_TIME'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tian_gong_legacy_order_guard BEFORE INSERT ON farm_v2_terrace.fruit_shop_orders
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.tian_gong_legacy_order_guard();

CREATE FUNCTION farm_v2_terrace.tian_gong_status_at(p_actor uuid,p_at timestamptz) RETURNS jsonb LANGUAGE plpgsql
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
    'ledger_owned',coalesce(o.purchased_total,0)-u.used_total,'native_bag_connected',false,'effects_enabled',false) ORDER BY c.id)
  FROM farm_v2_terrace.tian_gong_catalog c
  CROSS JOIN LATERAL (SELECT sum(quantity) purchased_total,sum(quantity) FILTER(WHERE week_key=w) purchased_week
    FROM farm_v2_terrace.tian_gong_orders o WHERE o.actor_id=p_actor AND o.id=c.id AND o.ordered_at<=p_at) o
  CROSS JOIN LATERAL (SELECT count(*) used_total,count(*) FILTER(WHERE week_key=w) used_week
    FROM farm_v2_terrace.tian_gong_usage u WHERE u.actor_id=p_actor AND u.id=c.id AND u.used_at<=p_at) u));
END $$;

CREATE FUNCTION farm_v2_terrace.tian_gong_redeem_at(p_actor uuid,p_request uuid,p_id text,p_qty integer,p_week date,p_at timestamptz)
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
 INSERT INTO farm_v2_terrace.tian_gong_orders VALUES(p_actor,p_request,p_id,w,p_qty,z,b,p_at,r);
 RETURN r;
END $$;

-- This is a debit-only internal proof, NOT an enabled activation route. A real effect handler
-- must validate its own pending/slot/effect rules and apply the effect in the same transaction.
CREATE FUNCTION farm_v2_terrace.tian_gong_debit_proof_at(p_actor uuid,p_request uuid,p_team uuid,p_id text,p_at timestamptz)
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
 INSERT INTO farm_v2_terrace.tian_gong_usage VALUES(p_actor,p_request,p_id,p_team,w,p_at,r);
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_gong_isolated(),
 farm_v2_terrace.tian_gong_legacy_order_guard(),
 farm_v2_terrace.tian_gong_status_at(uuid,timestamptz),
 farm_v2_terrace.tian_gong_redeem_at(uuid,uuid,text,integer,date,timestamptz),
 farm_v2_terrace.tian_gong_debit_proof_at(uuid,uuid,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
