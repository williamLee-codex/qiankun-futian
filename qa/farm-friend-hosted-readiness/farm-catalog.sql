-- One read-only SELECT; no authentication, token, player data, or writes.
WITH target AS MATERIALIZED (
 SELECT dat.oid,dat.datdba,dat.datacl,
    current_database()='farm_v2_acceptance_20261217'
    AND current_user='neondb_owner' AND session_user=current_user
    AND pg_catalog.pg_get_userbyid(dat.datdba)=current_user
    AND pg_catalog.current_setting('server_version_num')::int/10000=18
    AND (SELECT count(*) FROM pg_catalog.pg_settings WHERE context='postmaster' AND source='configuration file'
         AND ((name='neon.project_id' AND setting='cool-heart-51218275') OR
              (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))=2 AS exact_target
 FROM pg_catalog.pg_database dat WHERE dat.datname=pg_catalog.current_database()
), scoped AS MATERIALIZED (
 SELECT *,NOT EXISTS(
    SELECT FROM pg_catalog.aclexplode(coalesce(datacl,pg_catalog.acldefault('d',datdba))) a
    WHERE a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY')) AS public_closed
 FROM target
), table_expect AS MATERIALIZED (
 SELECT pg_catalog.to_regclass(x)::oid AS own_oid FROM scoped CROSS JOIN LATERAL unnest(ARRAY[
  'public.farm_v2_authorization_attempt',
  'public.farm_v2_mutation',
  'public.farm_v2_friend_batch_pair_v1',
  'public.farm_v2_friend_batch_candidate_scope_v1',
  'public.farm_v2_friend_batch_candidate_member_v1',
  'public.farm_v2_friend_batch_candidate_hold_v1',
  'public.farm_v2_friend_batch_candidate_commit_v1',
  'public.farm_v2_friend_batch_candidate_verifier_v1'
 ]) x WHERE exact_target AND public_closed
), function_expect AS MATERIALIZED (
 SELECT pg_catalog.to_regprocedure(x)::oid AS own_oid FROM scoped CROSS JOIN LATERAL unnest(ARRAY[
  'public.farm_v2_friend_batch_candidate_native_target_v1()',
  'public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)',
  'public.farm_v2_friend_batch_lock_pair_candidate_v1(uuid,text,text,uuid,uuid,uuid,text,text,bigint,uuid,uuid,bigint)'
 ]) x WHERE exact_target AND public_closed
), t_result AS (
 SELECT count(c.oid) tables_present,
        count(c.oid) FILTER (WHERE c.relrowsecurity) tables_rls,
        count(c.oid) FILTER (WHERE c.relowner=(SELECT datdba FROM scoped) AND NOT EXISTS(
          SELECT FROM pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
          WHERE a.grantee<>c.relowner)) tables_owner_only
 FROM table_expect e LEFT JOIN pg_catalog.pg_class c ON c.oid=e.own_oid
), f_result AS (
 SELECT count(p.oid) funcs_present,
        count(p.oid) FILTER (WHERE p.proowner=(SELECT datdba FROM scoped) AND NOT EXISTS(
          SELECT FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          WHERE a.grantee<>p.proowner)) funcs_owner_only
 FROM function_expect e LEFT JOIN pg_catalog.pg_proc p ON p.oid=e.own_oid
)
SELECT 'farm_friend_farm_candidate_native_readiness' AS probe,exact_target,public_closed,
 CASE WHEN exact_target AND public_closed THEN t_result.tables_present END AS table_count,8 AS table_expected,
 CASE WHEN exact_target AND public_closed THEN t_result.tables_rls END AS table_rls_count,
 CASE WHEN exact_target AND public_closed THEN t_result.tables_owner_only END AS table_owner_only_count,
 CASE WHEN exact_target AND public_closed THEN f_result.funcs_present END AS function_count,3 AS function_expected,
 CASE WHEN exact_target AND public_closed THEN f_result.funcs_owner_only END AS function_owner_only_count,
 CASE WHEN NOT exact_target OR NOT public_closed THEN 'TARGET_DENIED'
      WHEN t_result.tables_present<>8 OR f_result.funcs_present<>3 THEN 'NATIVE_PREREQUISITE_MISSING'
      WHEN t_result.tables_owner_only<>8 OR f_result.funcs_owner_only<>3 THEN 'ACL_REVIEW_REQUIRED'
      ELSE 'OWNER_NATIVE_ONLY_AUTH_AND_RUNTIME_NOT_PROVEN' END AS scope_status
FROM scoped CROSS JOIN t_result CROSS JOIN f_result;
