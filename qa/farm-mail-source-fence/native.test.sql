-- Loopback-only integration check; this never runs against a shared mailbox.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'farm_mail_source_fence_qa'
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
    RAISE EXCEPTION 'FARM_MAIL_SOURCE_FENCE_LOCAL_QA_ONLY';
  END IF;
END $$;
SET LOCAL ROLE farm_v2_runtime;
DO $qa$
DECLARE
  u CONSTANT uuid := '78149dc3-0779-4ea3-ac95-fee727760521';
  letter uuid;
  k text;
BEGIN
  PERFORM set_config('farm_v2.mail_actor',u::text,true);
  FOREACH k IN ARRAY ARRAY['chaos','rank'] LOOP
    BEGIN
      PERFORM public.farm_v2_mail_enqueue(u,k,'fixture','fixture','[]');
      RAISE EXCEPTION 'FARM_MAIL_REWARD_FENCE_MISSING: %', k;
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  letter := public.farm_v2_mail_enqueue(u,'system','system notice','fixture','[]');
  PERFORM public.farm_v2_mail_enqueue(u,'event','event notice','fixture','[]');
  IF public.farm_v2_mail_read(u,letter) IS DISTINCT FROM 'read'
     OR jsonb_array_length(public.farm_v2_mail_list(u))<>2 THEN
    RAISE EXCEPTION 'FARM_MAIL_NOTICES_REGRESSION';
  END IF;
  PERFORM set_config('farm_v2.mail_actor','78149dc3-0779-4ea3-ac95-fee727760522',true);
  IF public.farm_v2_mail_read(u,letter) IS DISTINCT FROM 'missing' OR jsonb_array_length(public.farm_v2_mail_list(u))<>0 THEN RAISE EXCEPTION 'FARM_MAIL_CROSS_ACTOR_ACCESS'; END IF;
END $qa$;
RESET ROLE;
SELECT NOT has_function_privilege('anon','public.farm_v2_mail_enqueue(uuid,text,text,text,jsonb)','EXECUTE')
   AND NOT has_function_privilege('authenticated','public.farm_v2_mail_claim(uuid,uuid,uuid)','EXECUTE')
   AND has_function_privilege('farm_v2_runtime','public.farm_v2_mail_list(uuid)','EXECUTE')
   AS mail_acl_ok;
ROLLBACK;
SELECT NOT EXISTS(SELECT FROM public.farm_v2_mail_letters) AS fixture_rolled_back;
