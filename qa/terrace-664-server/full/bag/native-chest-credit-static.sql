-- QA candidate only. Existing established talisman and material writers; no fruit sink invented.
BEGIN;
DO $guard$
BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_database()<>'postgres'
 OR current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT terrace_spirit_qa.isolated()
 OR EXISTS(SELECT FROM terrace_chest.qa_inventory_grants)
 OR EXISTS(SELECT FROM terrace_chest.open_receipts)
 THEN RAISE EXCEPTION 'TERRACE_CHEST_NATIVE_QA_ONLY'; END IF;
END $guard$;

-- This table records an opening that already credited an existing store.
-- It is not itself spendable inventory, and does not feed any fruit balance.
CREATE TABLE terrace_chest.native_open_events(
 chest_id uuid PRIMARY KEY, owner_id uuid NOT NULL, reward text NOT NULL,
 amount int NOT NULL CHECK(amount>0), granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 FOREIGN KEY(owner_id,chest_id) REFERENCES terrace_chest.awards(owner_id,id)
);
ALTER TABLE terrace_chest.native_open_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_chest.native_open_events FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
CREATE TRIGGER lock_native_open_events BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.native_open_events
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.immutable();
CREATE TRIGGER block_legacy_qa_chest_grants BEFORE INSERT ON terrace_chest.qa_inventory_grants
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.immutable();

-- Definitions copied from the exact archived bd66102 SQL; privileged changes remain loopback-only.
CREATE OR REPLACE FUNCTION terrace_tap_qa.apply_chest_reward() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE player public.farm_v2_player_state%rowtype; item text; workshop jsonb; path text[]; held text; n int;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_BAG_QA_ONLY'; END IF;
 SELECT * INTO player FROM public.farm_v2_player_state WHERE user_id=NEW.owner_id::text FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_OWNER_MISSING'; END IF;
 IF NEW.reward IN('vermilion_fruit','bodhi_fruit','creation_fruit') THEN
  RAISE SQLSTATE 'P73B1' USING MESSAGE='NATIVE_CHEST_FRUIT_ENTITLEMENT_UNVERIFIED';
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

CREATE OR REPLACE FUNCTION terrace_chest.open_fifo(p_owner uuid,p_request uuid,p_tier text,p_count int)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE previous terrace_chest.open_receipts%rowtype; result jsonb;
BEGIN
 IF p_owner IS NULL OR p_request IS NULL OR p_tier IS NULL OR p_tier NOT IN ('F','L','X') OR p_count<=0
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-chest/owner/'||p_owner,0));
 SELECT * INTO previous FROM terrace_chest.open_receipts WHERE owner_id=p_owner AND request_id=p_request;
 IF FOUND THEN
  IF previous.tier IS DISTINCT FROM p_tier OR previous.requested IS DISTINCT FROM p_count
  THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN previous.receipt;
 END IF;
 WITH todo AS MATERIALIZED (
  SELECT a.id,a.seq,a.reward,a.amount FROM terrace_chest.awards a
  WHERE a.owner_id=p_owner AND a.tier=p_tier
  AND NOT EXISTS(SELECT FROM terrace_chest.native_open_events g WHERE g.chest_id=a.id)
  ORDER BY a.seq LIMIT p_count
 ), grant_rows AS (
  INSERT INTO terrace_chest.native_open_events(chest_id,owner_id,reward,amount)
  SELECT id,p_owner,reward,amount FROM todo
  RETURNING chest_id,reward,amount
 ), totals AS (SELECT reward,sum(amount) qty FROM grant_rows GROUP BY reward)
 SELECT jsonb_build_object('status','opened','items',
 coalesce((SELECT jsonb_agg(jsonb_build_object('chest_id',g.chest_id,'reward',g.reward,'amount',g.amount) ORDER BY t.seq)
 FROM grant_rows g JOIN todo t ON t.id=g.chest_id),'[]'::jsonb),
 'totals',coalesce((SELECT jsonb_object_agg(reward,qty) FROM totals),'{}'::jsonb)) INTO result;
 INSERT INTO terrace_chest.open_receipts VALUES (p_owner,p_request,p_tier,p_count,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION terrace_chest.bag_summary(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
SELECT coalesce(jsonb_object_agg(tier,qty),'{}'::jsonb) FROM (
 SELECT a.tier,count(*) qty FROM terrace_chest.awards a
 WHERE a.owner_id=p_owner AND a.tier IS NOT NULL
 AND NOT EXISTS(SELECT FROM terrace_chest.native_open_events g WHERE g.chest_id=a.id)
 GROUP BY a.tier
) s
$$;
CREATE TRIGGER verify_native_chest_entitlement BEFORE INSERT ON terrace_chest.native_open_events
 FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.apply_chest_reward();

CREATE OR REPLACE FUNCTION terrace_tap_qa.chest_talisman_credit(p_actor uuid,p_id text,p_at timestamptz) RETURNS bigint
 LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(sum(l.quantity),0)
 FROM public.farm_v2_consumable_ledger l
 WHERE l.user_id=p_actor::text AND l.item_id='farm_tian_gong_'||lower(p_id)
 AND l.source_type='farm_v2_terrace_chest_open' AND l.created_at<=p_at
$$;
REVOKE ALL ON FUNCTION terrace_tap_qa.chest_talisman_credit(uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
