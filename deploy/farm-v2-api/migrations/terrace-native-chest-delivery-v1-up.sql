-- Depends on approved commerce balance, native talisman bag and locked awards.
-- A request chooses only a tier and single/all; rewards were sealed at award.
BEGIN;
DO $preflight$
BEGIN
 IF to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR to_regclass('farm_v2_terrace_sealed_private.rank_receipt') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_grants') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_orders') IS NULL
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.farm_v2_consumable_balances'::regclass
    AND conname='farm_v2_consumable_balances_item_id_v3_check' AND convalidated)
 THEN RAISE EXCEPTION 'TERRACE_CHEST_NATIVE_DELIVERY_PREREQUISITE'; END IF;
END $preflight$;
CREATE UNIQUE INDEX terrace_fruit_chest_source_once_v1 ON public.farm_v2_terrace_fruit_grants(source)
 WHERE source LIKE 'terrace_chest_open:%';
CREATE FUNCTION terrace_chest.credit_open_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $credit$
DECLARE
 w jsonb; item text; path text[]; held text; quantity_out integer;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards a WHERE (a.id,a.owner_id,a.reward,a.amount)=
   (NEW.chest_id,NEW.owner_id,NEW.reward,NEW.amount) AND a.tier IS NOT NULL AND a.awarded_at<=NEW.granted_at)
 THEN RAISE EXCEPTION 'NATIVE_CHEST_OPEN_DOES_NOT_MATCH_SEAL'; END IF;
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=NEW.owner_id::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CHEST_OWNER_MISSING'; END IF;
 IF NEW.reward IN ('vermilion_fruit','bodhi_fruit','creation_fruit') THEN
  -- Same owner lock as the fruit purchase, no read of provisional inventory.
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||NEW.owner_id::text));
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source,cleared_at)
  VALUES(NEW.owner_id,CASE WHEN NEW.reward='vermilion_fruit' THEN NEW.amount ELSE 0 END,
    CASE WHEN NEW.reward='bodhi_fruit' THEN NEW.amount ELSE 0 END,
    CASE WHEN NEW.reward='creation_fruit' THEN NEW.amount ELSE 0 END,
    'terrace_chest_open:'||NEW.chest_id::text,NEW.granted_at);
 ELSIF NEW.reward IN ('T01','T02','T03','T04','T05','T06','T07','T08','T09','T10','T11','T12') THEN
  item:='farm_tian_gong_'||lower(NEW.reward);
  INSERT INTO public.farm_v2_consumable_balances AS b(user_id,item_id,quantity,updated_at)
  VALUES(NEW.owner_id::text,item,NEW.amount,NEW.granted_at)
  ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=b.quantity+excluded.quantity,updated_at=greatest(b.updated_at,excluded.updated_at)
  WHERE b.quantity<=2147483647-excluded.quantity RETURNING quantity INTO quantity_out;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CHEST_CONSUMABLE_OVERFLOW'; END IF;
  INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
  VALUES(NEW.owner_id::text,item,NEW.amount,'farm_v2_terrace_chest_open',NEW.chest_id::text,NEW.granted_at);
 ELSIF NEW.reward IN ('spirit_sand','celestial_jade_marrow') THEN
  IF EXISTS(SELECT FROM public.farm_v2_mutation m WHERE m.user_id=NEW.owner_id::text
   AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
   AND m.wallet_transaction->'assetPlan' IS NOT NULL)
  THEN RAISE EXCEPTION 'NATIVE_CHEST_WAREHOUSE_RECOVERY_REQUIRED'; END IF;
  item:=CASE NEW.reward WHEN 'spirit_sand' THEN U&'\860A\9748\7802' ELSE U&'\4E5D\9704\7389\9AD3' END;
  path:=ARRAY['workshop','materials',item];
  held:=w#>>path;
  IF jsonb_typeof(w#>path) IS DISTINCT FROM 'number' OR coalesce(held,'') !~ '^[0-9]{1,10}$' OR
     held::bigint>2147483647-NEW.amount THEN RAISE EXCEPTION 'NATIVE_CHEST_MATERIAL_STATE_INVALID'; END IF;
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,path,to_jsonb(held::bigint+NEW.amount),false),
    updated_at=greatest(updated_at,NEW.granted_at) WHERE user_id=NEW.owner_id::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CHEST_OWNER_MISSING'; END IF;
 ELSE RAISE EXCEPTION 'NATIVE_CHEST_REWARD_NOT_APPROVED'; END IF;
 RETURN NEW;
END $credit$;
CREATE TRIGGER terrace_native_chest_credit BEFORE INSERT ON terrace_chest.native_open_events
 FOR EACH ROW EXECUTE FUNCTION terrace_chest.credit_open_v1();

CREATE FUNCTION farm_v2_terrace_chest_delivery.actor_native_v1(p_actor uuid) RETURNS uuid
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $actor$
 SELECT CASE WHEN session_user='farm_v2_runtime'
  AND EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND enabled)
  THEN public.farm_v2_resolve_verified_wallet_owner(p_actor::text) END
$actor$;
CREATE FUNCTION farm_v2_terrace_chest_delivery.read_mine(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $mine$
DECLARE a uuid:=farm_v2_terrace_chest_delivery.actor_native_v1(p_actor); sealed jsonb;
BEGIN
 IF a IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT coalesce(jsonb_object_agg(tier,n),'{}'::jsonb) INTO sealed FROM (
  SELECT x.tier,count(*) n FROM farm_v2_terrace_sealed_private.awards x WHERE x.owner_id=a AND x.tier IS NOT NULL
    AND NOT EXISTS(SELECT FROM terrace_chest.native_open_events e WHERE e.chest_id=x.id) GROUP BY x.tier
 ) s;
 RETURN jsonb_build_object('status','ok','sealed',sealed);
END $mine$;
CREATE FUNCTION farm_v2_terrace_chest_delivery.open_mine(p_actor uuid,p_request uuid,p_tier text,p_count int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $mine$
DECLARE a uuid:=farm_v2_terrace_chest_delivery.actor_native_v1(p_actor);
 old terrace_chest.open_receipts%ROWTYPE; opened jsonb; atime timestamptz;
BEGIN
 IF a IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_request IS NULL OR p_tier IS NULL OR p_tier NOT IN ('F','L','X') OR
    p_count IS NULL OR p_count NOT IN (1,2147483647) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'TERRACE_CHEST_READ_COMMITTED_REQUIRED'; END IF;
 -- Align the native pot/fruit/warehouse lock order; repeat calls serialize.
 PERFORM FROM public.farm_v2_player_state WHERE user_id=a::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||a::text,0));
 SELECT * INTO old FROM terrace_chest.open_receipts WHERE (owner_id,request_id)=(a,p_request);
 IF FOUND THEN
  IF (old.tier,old.requested) IS DISTINCT FROM (p_tier,p_count) THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN old.receipt;
 END IF;
 atime:=clock_timestamp();
 WITH todo AS MATERIALIZED(
  SELECT x.id,x.seq,x.awarded_at,x.reward,x.amount FROM farm_v2_terrace_sealed_private.awards x
  WHERE x.owner_id=a AND x.tier=p_tier AND x.awarded_at<=atime
   AND NOT EXISTS(SELECT FROM terrace_chest.native_open_events e WHERE e.chest_id=x.id)
  ORDER BY x.awarded_at,x.seq LIMIT p_count
 ), granted AS(
  INSERT INTO terrace_chest.native_open_events(chest_id,owner_id,reward,amount,granted_at)
   SELECT id,a,reward,amount,atime FROM todo ORDER BY awarded_at,seq
  RETURNING chest_id,reward,amount
 ), totals AS(SELECT reward,sum(amount) qty FROM granted GROUP BY reward)
 SELECT jsonb_build_object('status','opened','items',coalesce((
  SELECT jsonb_agg(jsonb_build_object('chest_id',g.chest_id,'reward',g.reward,'amount',g.amount) ORDER BY t.awarded_at,t.seq)
  FROM granted g JOIN todo t ON t.id=g.chest_id),'[]'::jsonb),
 'totals',coalesce((SELECT jsonb_object_agg(reward,qty) FROM totals),'{}'::jsonb))
 INTO opened;
 INSERT INTO terrace_chest.open_receipts(owner_id,request_id,tier,requested,receipt)
 VALUES(a,p_request,p_tier,p_count,opened);
 -- Evidence mirrors the sealed award ID and transaction receipt; this never
 -- credits inventory or issues a second award.
 INSERT INTO farm_v2_terrace_sealed_private.opened_evidence(chest_id,owner_id,source_kind,native_receipt,receipt_ordinal,opened_at)
 SELECT x.id,a,x.source_kind,p_request,e.ordinal::integer,atime
 FROM jsonb_array_elements(opened->'items') WITH ORDINALITY e(item,ordinal)
 JOIN farm_v2_terrace_sealed_private.awards x ON x.id=(e.item->>'chest_id')::uuid AND x.owner_id=a;
 RETURN opened;
END $mine$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_chest FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace_chest_delivery FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT USAGE ON SCHEMA farm_v2_terrace_chest_delivery TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace_chest_delivery.read_mine(uuid),
 farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer) TO farm_v2_runtime;
COMMIT;
