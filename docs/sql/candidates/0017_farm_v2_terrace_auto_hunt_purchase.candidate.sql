-- Owner-only purchase candidate. Do not install or expose as a runtime endpoint.
BEGIN;
DO $gate$
BEGIN
 IF to_regprocedure('public.core_wallet_spend_crystals(uuid,integer,text,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'AUTO_HUNT_CENTRAL_SPEND_NOT_READY'; END IF;
END $gate$;
CREATE TABLE farm_v2_terrace.auto_hunt_entitlement_v1 (
 actor_id uuid PRIMARY KEY,
 crystal_transaction_id uuid NOT NULL UNIQUE REFERENCES public.core_wallet_ledger(id),
 acquired_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE farm_v2_terrace.auto_hunt_entitlement_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.auto_hunt_entitlement_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.purchase_auto_hunt_entitlement_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $buy$
DECLARE
 saved uuid; receipt jsonb; tx jsonb; wallet_state text;
 reason constant text := 'farm_terrace_auto_hunt_purchase';
 purchase_key constant text := 'farm-v2:terrace:auto-hunt:v1';
BEGIN
 IF p_actor IS NULL THEN RETURN jsonb_build_object('status','invalid_actor'); END IF;
 -- Same owner lock as existing Farm wallet writers. Stable product key survives retries.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-wallet:'||p_actor::text,0));
 SELECT crystal_transaction_id INTO saved
 FROM farm_v2_terrace.auto_hunt_entitlement_v1 WHERE actor_id=p_actor;
 IF FOUND THEN RETURN jsonb_build_object('status','already_owned','transactionId',saved); END IF;
 SELECT status INTO wallet_state FROM public.core_wallets WHERE owner_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','insufficient_funds'); END IF;
 IF wallet_state IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('status','wallet_not_active'); END IF;
 receipt:=public.core_wallet_spend_crystals(p_actor,49,purchase_key,reason,'terrace-auto-hunt-v1',reason);
 IF receipt->>'result_status' IN ('insufficient_funds','wallet_not_active') THEN
   RETURN jsonb_build_object('status',receipt->>'result_status');
 END IF;
 tx:=receipt->'transaction';
 -- Do not grant from a duplicate lacking the entitlement row: there is no partial commit.
 IF receipt->>'result_status' IS DISTINCT FROM 'created'
 OR tx->>'owner_id' IS DISTINCT FROM p_actor::text
 OR tx->>'amount' IS DISTINCT FROM '49' OR tx->>'currency' IS DISTINCT FROM 'crystal'
 OR tx->>'direction' IS DISTINCT FROM 'debit' OR tx->>'reason' IS DISTINCT FROM reason
 OR tx->>'reference_type' IS DISTINCT FROM reason OR tx->>'reference_id' IS DISTINCT FROM 'terrace-auto-hunt-v1'
 OR tx->>'idempotency_key' IS DISTINCT FROM purchase_key OR tx->>'reversal_of' IS NOT NULL
 OR COALESCE((tx->>'free_crystal_amount')::integer,-1) NOT BETWEEN 0 AND 49
 OR COALESCE((tx->>'paid_crystal_amount')::integer,-1) NOT BETWEEN 0 AND 49
 OR ((tx->>'free_crystal_amount')::integer+(tx->>'paid_crystal_amount')::integer) IS DISTINCT FROM 49
 THEN RAISE EXCEPTION 'AUTO_HUNT_CENTRAL_RECEIPT_UNCONFIRMED'; END IF;
 saved:=(tx->>'id')::uuid;
 INSERT INTO farm_v2_terrace.auto_hunt_entitlement_v1(actor_id,crystal_transaction_id) VALUES(p_actor,saved);
 RETURN jsonb_build_object('status','purchased','transactionId',saved);
END $buy$;
REVOKE ALL ON FUNCTION farm_v2_terrace.purchase_auto_hunt_entitlement_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
