SELECT current_database()='farm_v2_acceptance_20261217' AND current_user='neondb_owner' AS exact_owner_db,
 (SELECT count(*) FROM pg_catalog.pg_settings WHERE context='postmaster' AND source='configuration file'
   AND ((name='neon.project_id' AND setting='cool-heart-51218275') OR
        (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))=2 AS exact_scope,
 NOT EXISTS(SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS zero_residue,
 EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname='neondb' AND datallowconn) AS original_untouched_present,
 NOT EXISTS(SELECT FROM pg_catalog.pg_database d CROSS JOIN LATERAL
   pg_catalog.aclexplode(coalesce(d.datacl,pg_catalog.acldefault('d',d.datdba))) a WHERE d.datname=current_database()
   AND a.grantee=0 AND a.privilege_type IN ('CONNECT','TEMPORARY')) AS public_closed;
