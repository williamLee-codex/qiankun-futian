-- Deployment preflight; this read-only check does not alter any mailbox.
BEGIN READ ONLY;
DO $approved$
BEGIN
 IF (SELECT count(*) FROM (VALUES
  ('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '4bf112589130591f51e3e685129ade3fabb8ba30c381aecf3af3f4f7b6752961'),
  ('farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
   '8f91189c3842f583c15c9632bc8f04acda7c9bc428cc5ae6cf275a3e60a6a0db'),
  ('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)',
   'f52963346db65480732431dedfbf3fe13e5f06cd9df6a85d6dd6be8cefe15b8d'),
  ('public.inbox_action(text,uuid)',
   '63b95ccedea5435dd6f9242610a724b4811e53b488c91ed22de5527f325439cb')
 ) v(signature,sha) JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=v.sha)<>4
 OR EXISTS(SELECT FROM (VALUES ('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
 WHERE has_table_privilege(r.role_name,'farm_v2_rank.reward_mail_grants','INSERT,UPDATE,DELETE,TRUNCATE'))
 THEN RAISE EXCEPTION 'TERRACE_COMMON_MAIL_OFFICIAL_BASELINE_CHANGED'; END IF;
END $approved$;
ROLLBACK;
