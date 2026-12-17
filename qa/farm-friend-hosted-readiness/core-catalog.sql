-- One read-only SELECT; no authentication, token, player data, or writes.
WITH target AS MATERIALIZED (
 SELECT dat.oid,dat.datdba,dat.datacl,
    current_database()='farm_v2_core_batch_qa_20261217'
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
  'public.farm_v2_friend_operations',
  'auth.users',
  'core.users',
  'public.platform_friendships',
  'farm_v2_friend_batch_v1.claims',
  'farm_v2_friend_batch_v1.witnesses',
  'farm_friend_held_transcript_fixture.leases',
  'farm_friend_held_transcript_fixture.issued',
  'farm_friend_held_transcript_fixture.ends',
  'farm_friend_held_transcript_fixture.pull_end_challenge_v1'
 ]) x WHERE exact_target AND public_closed
), function_expect AS MATERIALIZED (
 SELECT pg_catalog.to_regprocedure(x)::oid AS own_oid FROM scoped CROSS JOIN LATERAL unnest(ARRAY[
  'public.farm_v2_identity_active(uuid)',
  'public.farm_v2_begin_friend_batch_child_v1(uuid,uuid,uuid,uuid,text,text,uuid,bigint)',
  'farm_friend_held_transcript_fixture.seal(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid,text)',
  'farm_friend_held_transcript_fixture.issue_pull_end_v1(uuid,text,text,jsonb,text)',
  'farm_friend_held_transcript_fixture.finish_pull_end_v1(jsonb,jsonb)'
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
SELECT 'farm_friend_core_candidate_native_readiness' AS probe,exact_target,public_closed,
 CASE WHEN exact_target AND public_closed THEN t_result.tables_present END AS table_count,10 AS table_expected,
 CASE WHEN exact_target AND public_closed THEN t_result.tables_rls END AS table_rls_count,
 CASE WHEN exact_target AND public_closed THEN t_result.tables_owner_only END AS table_owner_only_count,
 CASE WHEN exact_target AND public_closed THEN f_result.funcs_present END AS function_count,5 AS function_expected,
 CASE WHEN exact_target AND public_closed THEN f_result.funcs_owner_only END AS function_owner_only_count,
 CASE WHEN NOT exact_target OR NOT public_closed THEN 'TARGET_DENIED'
      WHEN t_result.tables_present<>10 OR f_result.funcs_present<>5 THEN 'NATIVE_PREREQUISITE_MISSING'
      WHEN t_result.tables_owner_only<>10 OR f_result.funcs_owner_only<>5 THEN 'ACL_REVIEW_REQUIRED'
      ELSE 'OWNER_NATIVE_ONLY_AUTH_AND_RUNTIME_NOT_PROVEN' END AS scope_status
FROM scoped CROSS JOIN t_result CROSS JOIN f_result;
