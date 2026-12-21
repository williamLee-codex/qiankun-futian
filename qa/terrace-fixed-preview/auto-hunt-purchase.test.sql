BEGIN;
DO $proof$
DECLARE a uuid:='00000000-0000-4000-8000-000000000049'; b uuid:='00000000-0000-4000-8000-000000000048'; r jsonb; replay jsonb;
BEGIN
 INSERT INTO auth.users(id) VALUES(a),(b);
 PERFORM public.core_wallet_apply_transaction(a,20,'crystal','credit','fixture-free','qa_reward','fixture','qa_reward',NULL);
 PERFORM public.core_wallet_apply_transaction(a,40,'crystal','credit','fixture-paid','qa_top_up','fixture','paid_top_up',NULL);
 PERFORM public.core_wallet_apply_transaction(b,48,'crystal','credit','fixture-free','qa_reward','fixture','qa_reward',NULL);
 IF (farm_v2_terrace.purchase_auto_hunt_entitlement_v1(b)->>'status') IS DISTINCT FROM 'insufficient_funds'
 THEN RAISE EXCEPTION '49 pricing not enforced'; END IF;
 BEGIN
  r:=farm_v2_terrace.purchase_auto_hunt_entitlement_v1(a);
  IF r->>'status' IS DISTINCT FROM 'purchased' THEN RAISE EXCEPTION 'purchase failed %',r; END IF;
  RAISE EXCEPTION USING MESSAGE='fixture fault', ERRCODE='XZ001';
 EXCEPTION WHEN SQLSTATE 'XZ001' THEN NULL;
 END;
 IF EXISTS(SELECT FROM farm_v2_terrace.auto_hunt_entitlement_v1)
 OR EXISTS(SELECT FROM public.core_wallet_ledger WHERE direction='debit')
 OR (SELECT crystal_balance FROM public.core_wallets WHERE owner_id=a) IS DISTINCT FROM 60
 THEN RAISE EXCEPTION 'rollback leaked purchase'; END IF;
 r:=farm_v2_terrace.purchase_auto_hunt_entitlement_v1(a);
 replay:=farm_v2_terrace.purchase_auto_hunt_entitlement_v1(a);
 IF r->>'status' IS DISTINCT FROM 'purchased' OR replay->>'status' IS DISTINCT FROM 'already_owned'
 OR (r->>'transactionId') IS DISTINCT FROM (replay->>'transactionId')
 OR (SELECT count(*) FROM public.core_wallet_ledger WHERE direction='debit')<>1
 OR NOT EXISTS(SELECT FROM public.core_wallet_ledger WHERE id=(r->>'transactionId')::uuid
    AND free_crystal_amount=20 AND paid_crystal_amount=29)
 OR NOT EXISTS(SELECT FROM public.core_wallets WHERE owner_id=a AND free_crystal_balance=0 AND paid_crystal_balance=11)
 OR has_function_privilege('service_role','farm_v2_terrace.purchase_auto_hunt_entitlement_v1(uuid)','EXECUTE')
 OR has_function_privilege('farm_v2_runtime','farm_v2_terrace.purchase_auto_hunt_entitlement_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'receipt, free-first, or ACL mismatch'; END IF;
END $proof$;
ROLLBACK;
