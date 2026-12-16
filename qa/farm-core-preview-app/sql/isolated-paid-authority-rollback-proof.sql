-- Database transaction proof only, not sign-in provisioning. All actors and balances are synthetic.
BEGIN;
SET LOCAL statement_timeout='10s';
SET LOCAL lock_timeout='2s';
DO $scenario$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); w uuid;
 op uuid:=gen_random_uuid(); x jsonb; y jsonb; v bigint;
BEGIN
 IF EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM core.wallets) OR EXISTS(SELECT FROM core.wallet_ledgers)
  OR EXISTS(SELECT FROM public.farm_v2_paid_operations) THEN RAISE EXCEPTION 'expected empty test database'; END IF;
 INSERT INTO auth.users(id,aud,role,email,email_confirmed_at)
 VALUES(a,'authenticated','authenticated','proof-'||a::text||'@example.test',now()),
       (b,'authenticated','authenticated','proof-'||b::text||'@example.test',now());
 INSERT INTO core.users(id,auth_user_id,status) VALUES(c,a,'active');
 INSERT INTO core.users(auth_user_id,status) VALUES(b,'active');
 INSERT INTO core.wallets(user_id) VALUES(c) RETURNING id INTO w;
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key)
 VALUES(w,'paid_crystal','credit',100,'qa_fixture','qa-credit');
 IF public.farm_v2_effective_paid_crystals(c)<>0 OR public.farm_v2_effective_paid_crystals(a)<>100
 OR public.farm_v2_effective_paid_crystals(b)<>0 THEN RAISE EXCEPTION 'actor interpretation mismatch'; END IF;
 x:=public.farm_v2_begin_paid_operation(a,op,'qa-harvest','HARVEST:1');
 y:=public.farm_v2_begin_paid_operation(a,op,'qa-harvest','HARVEST:1');
 IF x<>y OR (x->>'effectivePaidCrystals')::integer<>100 THEN RAISE EXCEPTION 'authority replay mismatch'; END IF;
 BEGIN
  PERFORM public.farm_v2_begin_paid_operation(b,op,'qa-harvest','HARVEST:1');
  RAISE EXCEPTION 'expected cross-actor authorization to fail';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'FARM_AUTHORIZATION_CONFLICT' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key)
  VALUES(w,'paid_crystal','refund',35,'qa_fixture','qa-refund');
  RAISE EXCEPTION 'expected refund guard to deny';
 EXCEPTION WHEN lock_not_available THEN
  IF SQLERRM<>'FARM_PAID_OPERATION_IN_PROGRESS' THEN RAISE; END IF;
 END;
 PERFORM public.farm_v2_end_paid_operation(a,op);
 PERFORM public.farm_v2_end_paid_operation(a,op);
 INSERT INTO core.wallet_ledgers(wallet_id,currency_type,entry_type,amount,reference_type,idempotency_key)
 VALUES(w,'paid_crystal','refund',35,'qa_fixture','qa-refund');
 v:=public.farm_v2_effective_paid_crystals(a);
 IF v<>65 OR NOT EXISTS(SELECT FROM public.farm_v2_paid_operations WHERE id=op AND state='SETTLED')
 OR (SELECT count(*) FROM public.farm_v2_paid_operations)<>1
 THEN RAISE EXCEPTION 'refund settlement mismatch'; END IF;
END
$scenario$;
ROLLBACK;
BEGIN READ ONLY;
SELECT (SELECT count(*) FROM auth.users)=0 AS no_test_users,
 (SELECT count(*) FROM core.wallet_ledgers)=0 AS no_assets_written,
 (SELECT count(*) FROM public.farm_v2_paid_operations)=0 AS no_authorization_rows,
 NOT has_function_privilege('anon','public.farm_v2_begin_paid_operation(uuid,uuid,text,text)','EXECUTE') AS guest_denied,
 has_function_privilege('service_role','public.farm_v2_begin_paid_operation(uuid,uuid,text,text)','EXECUTE') AS server_allowed;
COMMIT;
