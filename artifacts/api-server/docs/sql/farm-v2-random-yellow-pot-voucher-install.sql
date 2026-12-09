BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $guard$
BEGIN
 IF COALESCE((SELECT md5(replace(prosrc,chr(13),'')) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('farm_v2_rewards.read_consumables(text)')),'') <> '70f48dda8be4c10ae6bd891b18de4204' THEN RAISE EXCEPTION 'FARM_VOUCHER_ROUTINE_DRIFT: farm_v2_rewards.read_consumables(text)'; END IF;
END $guard$;

-- Add a Farm-only signed receipt journal, retaining the existing consumables and claim ledgers as-is.
CREATE TABLE farm_v2_rewards.random_yellow_pot_ledger (
 user_id text NOT NULL,
 event_kind text NOT NULL,
 event_key text NOT NULL,
 delta smallint NOT NULL,
 receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,event_kind,event_key),
 CHECK ((event_kind='weekly' AND delta=2) OR (event_kind='daily' AND delta=1) OR (event_kind='redeem' AND delta=-1))
);
ALTER TABLE farm_v2_rewards.random_yellow_pot_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_rewards.random_yellow_pot_ledger FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.redeem_random_yellow_pot(p_user text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $redeem$
DECLARE p public.farm_v2_player_state%ROWTYPE;
  receipt jsonb; w jsonb; workshop jsonb; at_time timestamptz;
BEGIN
 IF p_request IS NULL THEN RAISE EXCEPTION 'FARM_RANDOM_POT_REQUEST_REQUIRED'; END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 -- Shared player lock serializes both reward grants and all redemptions, including separate request IDs.
 SELECT * INTO p FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 SELECT l.receipt INTO receipt FROM farm_v2_rewards.random_yellow_pot_ledger l
   WHERE l.user_id=p_user AND l.event_kind='redeem' AND l.event_key=p_request::text;
 IF FOUND THEN RETURN jsonb_build_object('status','already_redeemed','reward',receipt); END IF;
 IF (SELECT COALESCE(sum(l.delta),0) FROM farm_v2_rewards.random_yellow_pot_ledger l WHERE l.user_id=p_user)<=0
   THEN RETURN jsonb_build_object('status','missing_item'); END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_mutation m
   WHERE m.user_id=p_user AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
     AND m.wallet_transaction->'assetPlan' IS NOT NULL) THEN RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED'; END IF;
 w:=p.warehouse_state;
 IF jsonb_typeof(w) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_RANDOM_POT_INVALID_WORKSHOP'; END IF;
 workshop:=COALESCE(w->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}'::jsonb);
 IF jsonb_typeof(workshop) IS DISTINCT FROM 'object' OR jsonb_typeof(workshop->'pots') IS DISTINCT FROM 'array'
     OR jsonb_typeof(workshop->'materials') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_RANDOM_POT_INVALID_WORKSHOP'; END IF;
 at_time:=clock_timestamp();
 receipt:=jsonb_build_object('id',gen_random_uuid(),'species',1+floor(random()*6)::integer,
   'grade','黃','displayed',false,'acquiredAt',floor(extract(epoch FROM at_time)*1000)::bigint);
 INSERT INTO farm_v2_rewards.random_yellow_pot_ledger(user_id,event_kind,event_key,delta,receipt)
 VALUES(p_user,'redeem',p_request::text,-1,receipt);
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,'{workshop}',jsonb_set(workshop,'{pots}',(workshop->'pots')||jsonb_build_array(receipt))),updated_at=at_time WHERE user_id=p_user;
 RETURN jsonb_build_object('status','redeemed','reward',receipt);
END $redeem$;
REVOKE ALL ON FUNCTION farm_v2_rewards.redeem_random_yellow_pot(text,uuid) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.redeem_random_yellow_pot(text,uuid) TO farm_v2_runtime;

CREATE OR REPLACE FUNCTION farm_v2_rewards.read_consumables(p_user_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT CASE WHEN public.farm_v2_resolve_verified_wallet_owner(p_user_id) IS NULL
 THEN jsonb_build_object('status','unverified_identity')
 ELSE (SELECT jsonb_build_object('status','ready','items',jsonb_object_agg(ids.item,COALESCE(b.quantity,0)) || jsonb_build_object('random_yellow_pot', (SELECT COALESCE(sum(delta),0) FROM farm_v2_rewards.random_yellow_pot_ledger WHERE user_id=p_user_id)))
       FROM (VALUES ('farm_protection_1h'),('double_harvest'),('instant_harvest'),('yellow_upgrade'),('mystic_upgrade')) ids(item)
       LEFT JOIN public.farm_v2_consumable_balances b ON b.user_id=p_user_id AND b.item_id=ids.item)
 END
$function$;
COMMIT;
