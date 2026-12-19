-- Run only in a disposable local cluster after both private Terrace migrations.
BEGIN;
DO $guard$
BEGIN
 IF inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_database() <> 'farm_terrace_receipts_disposable'
 THEN RAISE EXCEPTION 'TERRACE_RECEIPT_DISPOSABLE_ONLY'; END IF;
 ASSERT NOT has_function_privilege('anon','farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.complete_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb,jsonb)','EXECUTE');
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace.mutation_receipts_v1','INSERT');
 ASSERT NOT has_table_privilege('farm_v2_runtime','farm_v2_terrace.mutation_receipts_v1','SELECT');
END $guard$;
CREATE TEMP TABLE mutation_probe (actor_id uuid PRIMARY KEY);
DO $probe$
DECLARE
  a uuid:='10000000-0000-4000-8000-000000000001';
  b uuid:='10000000-0000-4000-8000-000000000002';
  t uuid:='10000000-0000-4000-8000-000000000003';
  w date:=date '2026-12-07'; -- deliberately historical; no stale check before replay
  p jsonb:='{"slot":120,"fenced":true}';
  r jsonb:='{"status":"ok","hits":1}';
  mismatch int;
BEGIN
 ASSERT farm_v2_terrace.find_mutation_receipt_v1(a,'same.id',t,w,12,'tap',p) IS NULL;
 BEGIN
   INSERT INTO mutation_probe VALUES(a);
   ASSERT farm_v2_terrace.complete_mutation_receipt_v1(a,'same.id',t,w,12,'tap',p,r)=r;
   RAISE EXCEPTION 'DOMAIN_WRITE_FAILED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'DOMAIN_WRITE_FAILED' THEN RAISE; END IF;
 END;
 ASSERT NOT EXISTS (SELECT 1 FROM mutation_probe);
 ASSERT farm_v2_terrace.find_mutation_receipt_v1(a,'same.id',t,w,12,'tap',p) IS NULL;
 INSERT INTO mutation_probe VALUES(a);
 ASSERT farm_v2_terrace.complete_mutation_receipt_v1(a,'same.id',t,w,12,'tap',p,r)=r;
 ASSERT farm_v2_terrace.find_mutation_receipt_v1(a,'same.id',t,w,12,'tap','{"fenced":true,"slot":120}')=r;
 ASSERT (SELECT count(*) FROM mutation_probe)=1;
 ASSERT farm_v2_terrace.find_mutation_receipt_v1(b,'same.id',t,w,12,'tap',p) IS NULL;
 ASSERT farm_v2_terrace.complete_mutation_receipt_v1(b,'same.id',t,w,13,'gonggong','{}','{"status":"other"}')='{"status":"other"}';
 ASSERT farm_v2_terrace.find_mutation_receipt_v1(a,'same.id',t,w,12,'tap',p)=r;
 FOR mismatch IN 1..5 LOOP
   BEGIN
     PERFORM farm_v2_terrace.find_mutation_receipt_v1(a,'same.id',
       CASE WHEN mismatch=1 THEN b ELSE t END,
       CASE WHEN mismatch=2 THEN w+7 ELSE w END,
       CASE WHEN mismatch=3 THEN 11 ELSE 12 END,
       CASE WHEN mismatch=4 THEN 'damage' ELSE 'tap' END,
       CASE WHEN mismatch=5 THEN '{"slot":119}'::jsonb ELSE p END);
     RAISE EXCEPTION 'EXPECTED_REQUEST_MISMATCH';
   EXCEPTION WHEN invalid_parameter_value THEN
     IF SQLERRM <> 'TERRACE_MUTATION_REQUEST_MISMATCH' THEN RAISE; END IF;
   END;
 END LOOP;
 BEGIN
   PERFORM farm_v2_terrace.complete_mutation_receipt_v1(a,'same.id',t,w,12,'tap',p,r);
   RAISE EXCEPTION 'EXPECTED_DUPLICATE_COMPLETION';
 EXCEPTION WHEN unique_violation THEN
   IF SQLERRM <> 'TERRACE_MUTATION_ALREADY_COMPLETED' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM farm_v2_terrace.find_mutation_receipt_v1(a,'unknown.operation',t,w,12,'grant','{}');
   RAISE EXCEPTION 'EXPECTED_OPERATION_REJECTION';
 EXCEPTION WHEN invalid_parameter_value THEN
   IF SQLERRM <> 'TERRACE_MUTATION_RECEIPT_INVALID' THEN RAISE; END IF;
 END;
END $probe$;
ROLLBACK;
BEGIN ISOLATION LEVEL REPEATABLE READ;
DO $isolation$
BEGIN
 BEGIN
   PERFORM farm_v2_terrace.find_mutation_receipt_v1('10000000-0000-4000-8000-000000000001','same.id',
     '10000000-0000-4000-8000-000000000003','2026-12-07',12,'tap','{}');
   RAISE EXCEPTION 'EXPECTED_STALE_SNAPSHOT_REFUSAL';
 EXCEPTION WHEN SQLSTATE '25001' THEN
   IF SQLERRM <> 'TERRACE_MUTATION_RECEIPT_READ_COMMITTED_REQUIRED' THEN RAISE; END IF;
 END;
END $isolation$;
ROLLBACK;
SELECT 'TERRACE_MUTATION_RECEIPTS_V1_NATIVE_PASS' AS result;