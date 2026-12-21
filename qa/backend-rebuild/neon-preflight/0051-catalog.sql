-- Farm API 0051 compatibility metadata only. Run in the already verified designated
-- Neon database, via an authorized observer. Never run migrations from this result.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;
WITH runtime AS (
  SELECT oid,rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) safe
  FROM pg_roles WHERE rolname='farm_v2_runtime'
), baseline(obj,fields,pk) AS (VALUES
  ('farm_v2_player_state','user_id:text first_farm_entered_at:timestamptz effective_paid_crystals:integer access_state:jsonb warehouse_state:jsonb mission_state:jsonb pet_state:jsonb farmer_state:jsonb chaos_seed_state:jsonb updated_at:timestamptz', ARRAY['user_id']),
  ('farm_v2_land','user_id:text land_id:integer lifecycle:text access_active:boolean planted_quantity:integer planted_at:timestamptz matures_at:timestamptz version:bigint',ARRAY['user_id','land_id']),
  ('farm_v2_mutation','user_id:text request_id:text action:text response:jsonb transaction_state:text wallet_direction:text wallet_currency:text wallet_amount:integer wallet_transaction:jsonb failure_code:text updated_at:timestamptz created_at:timestamptz',ARRAY['user_id','request_id']),
  ('farm_v2_authorization_attempt','id:uuid user_id:text request_id:text action:text state:text created_at:timestamptz settled_at:timestamptz core_settled_at:timestamptz',ARRAY['id'])
), tab AS (
  SELECT b.*, c.oid,c.relacl,c.relowner,c.relrowsecurity,c.relforcerowsecurity,
    c.oid IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM unnest(string_to_array(b.fields,' ')) f(x) WHERE NOT EXISTS(
        SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
          AND a.attname=split_part(f.x,':',1) AND a.atttypid=to_regtype(split_part(f.x,':',2)))) columns_match,
    EXISTS(SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND i.indisvalid AND
      (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(i.indkey::smallint[]) WITH ORDINALITY k(num,ord)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num)=b.pk) pk_match
  FROM baseline b LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||b.obj) AND c.relkind IN ('r','p')
), tab_acl AS (
  SELECT t.*,
    coalesce(has_schema_privilege(r.oid,to_regnamespace('public'),'USAGE')
      AND has_table_privilege(r.oid,t.oid,'SELECT')
      AND has_table_privilege(r.oid,t.oid,'INSERT') AND has_table_privilege(r.oid,t.oid,'UPDATE'),false) runtime_acl,
    t.oid IS NOT NULL AND NOT EXISTS(SELECT FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) x WHERE x.grantee=0)
      AND NOT EXISTS(SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
        WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped AND x.grantee=0)
      AND NOT EXISTS(SELECT FROM pg_roles b WHERE b.rolname IN ('anon','authenticated')
        AND (has_table_privilege(b.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
             has_any_column_privilege(b.oid,t.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) private_acl,
    coalesce(NOT pg_has_role(r.oid,t.relowner,'USAGE'),false) separate_owner
  FROM tab t LEFT JOIN runtime r ON true
), calls(feature,signature,result_type,path_setting,md5_body) AS (VALUES
  -- Independently flag-gated families from the archived 0051 runtime. Presence
  -- never implies that flags are currently enabled or that a body is authentic.
  ('coins','farm_v2_bank.read_balances(uuid)','jsonb','search_path=""',NULL::text),
  ('coins','farm_v2_bank.post_coin(uuid,text,integer,text,text,text)','jsonb','search_path=""',NULL),
  ('coins','farm_v2_bank.transfer(uuid,text,text,integer)','jsonb','search_path=""',NULL),
  ('coins','farm_v2_bank.coin_land_rights(uuid)',NULL,'search_path=""',NULL),
  ('coins','farm_v2_bank.purchase_land(uuid,text,smallint)','jsonb','search_path=""',NULL),
  ('consumables','farm_v2_rewards.read_consumables(text)','jsonb','search_path=""','70f48dda8be4c10ae6bd891b18de4204'),
  ('consumables','farm_v2_rewards.upgrade_mystic_pot(text,text,text)','jsonb','search_path=""',NULL),
  ('consumables','farm_v2_rewards.upgrade_planter_pot(text,text,text,text)','jsonb','search_path=""',NULL),
  ('consumables','farm_v2_rewards.read_planter_upgrades(text)','jsonb','search_path=""',NULL),
  ('consumables','farm_v2_rewards.read_earth_pot_voucher_balance(text)','jsonb','search_path=""',NULL),
  ('consumables','farm_v2_rewards.redeem_random_yellow_pot(text,uuid)',NULL,'search_path=""',NULL),
  ('consumables','farm_v2_rewards.redeem_earth_pot_voucher(text,uuid)',NULL,'search_path=""',NULL),
  ('farmer_history','farm_v2_rewards.farmer_growth_cutover()','bigint','search_path=""','57eb4167e344f030e4af0a4b3c9b8f5a'),
  ('farmer_history','farm_v2_rewards.read_farmer_growth_history(text,bigint,bigint)','jsonb','search_path=""','34970b3f0d274894c9c9b11b989ab4ec'),
  ('farmer_spirit','farm_v2_rewards.read_farmer_spirit_history(text,bigint,bigint)','jsonb','search_path=""',NULL),
  ('activity','farm_v2_rewards.activity(text,text,integer)','jsonb','search_path=""',NULL),
  ('activity','farm_v2_rewards.activity_visit(text,text)','jsonb','search_path=""',NULL),
  ('recurring_tasks','farm_v2_rewards.recurring_task_visit(text,text,uuid)','boolean','search_path=""',NULL),
  ('recurring_tasks','farm_v2_rewards.recurring_tasks(text,text,text,date)','jsonb','search_path=""',NULL),
  ('signin','farm_v2_rewards.signin(text,text,integer)','jsonb','search_path=""',NULL),
  ('talisman','farm_v2_rewards.talisman_protection_active(text)','boolean','search_path=""',NULL),
  ('talisman','farm_v2_rewards.read_active_talismans(text)',NULL,'search_path=""',NULL),
  ('talisman','farm_v2_rewards.arm_double_harvest(text,text,integer)',NULL,'search_path=""',NULL),
  ('talisman','farm_v2_rewards.arm_double_harvest_all(text,text)',NULL,'search_path=""',NULL),
  ('talisman','farm_v2_rewards.consume_instant_harvest_all(text,text)',NULL,'search_path=""',NULL),
  ('talisman','farm_v2_rewards.consume_talisman(text,text,text,integer)',NULL,'search_path=""',NULL),
  ('talisman','farm_v2_rewards.finish_instant_harvest_double(text,text,integer,timestamptz)',NULL,'search_path=""',NULL),
  ('talisman','farm_v2_rewards.finish_double_harvest(text,text,text,integer)','integer','search_path=""',NULL),
  ('chaos_72h','farm_v2_rewards.ordinary_chaos_inbox_mode()','text','search_path=""','21fae905fef772eef9d00497a9f7abb2'),
  ('chaos_72h','farm_v2_rewards.queue_ordinary_chaos(text)','jsonb','search_path=""','ea4b7a26e0de18e244964253b66dd0d5'),
  ('chaos_72h','farm_v2_rewards.sweep_ordinary_chaos_inbox(integer)','jsonb','search_path=""','9e4b195436543df72dc02a025d8ed3d1'),
  ('chaos_720h','farm_v2_rewards.settle_chaos_crystal(text,boolean)','jsonb','search_path=""',NULL),
  ('chaos_720h','farm_v2_rewards.sweep_chaos_crystal_inbox(integer)','jsonb','search_path=""','6292e8758ae83e3aaca44f8a21c01277'),
  ('rank_mail','public.farm_v2_rank_mail_maintenance()','jsonb','search_path=pg_catalog','62fc21fcb4ffbdffdcc0270ca0e1f4a0')
), routines AS (
  SELECT f.*, p.oid,p.prosecdef, (f.result_type IS NULL OR p.prorettype=to_regtype(f.result_type)) AND NOT p.proretset AS result_matches,
    f.path_setting=ANY(p.proconfig) AS path_matches,
    CASE WHEN f.md5_body IS NOT NULL THEN md5(replace(p.prosrc,E'\r\n',E'\n'))=f.md5_body END AS body_matches,
    coalesce(has_schema_privilege(r.oid,p.pronamespace,'USAGE') AND has_function_privilege(r.oid,p.oid,'EXECUTE'),false) AS runtime_acl,
    p.oid IS NOT NULL
      AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x WHERE x.grantee=0 AND x.privilege_type='EXECUTE')
      AND NOT EXISTS(SELECT FROM pg_roles b WHERE b.rolname IN ('anon','authenticated') AND has_function_privilege(b.oid,p.oid,'EXECUTE')) AS private_acl
  FROM calls f LEFT JOIN pg_proc p ON p.oid=to_regprocedure(f.signature) AND p.prokind='f' LEFT JOIN runtime r ON true
), private_storage(scope,relname) AS (VALUES
  ('farm_rewards','public.farm_v2_consumable_balances'),
  ('farm_rewards','public.farm_v2_consumable_ledger'),
  ('farm_recovery','public.farm_v2_coin_compensation'),
  ('farm_recovery','public.farm_v2_recovery_task'),
  ('local_core_metadata_only','public.core_wallets'),
  ('local_core_metadata_only','public.core_wallet_ledger')
), storage_acl AS (
  SELECT s.*,t.oid,t.relrowsecurity,t.relforcerowsecurity,
    t.oid IS NOT NULL AND NOT EXISTS(SELECT FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) x WHERE x.grantee=0)
      AND NOT EXISTS(SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
        WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped AND x.grantee=0) AS no_public_acl,
    CASE WHEN s.scope='local_core_metadata_only' AND t.oid IS NOT NULL AND r.oid IS NOT NULL THEN
      NOT (has_table_privilege(r.oid,t.oid,'INSERT,UPDATE,DELETE,TRUNCATE') OR
           has_any_column_privilege(r.oid,t.oid,'INSERT,UPDATE')) END AS runtime_raw_writes_denied
  FROM private_storage s LEFT JOIN pg_class t ON t.oid=to_regclass(s.relname) AND t.relkind IN ('r','p')
  LEFT JOIN runtime r ON true
), staged(signature) AS (VALUES
  ('farm_v2_terrace_read_stage.read_hud(text)'),
  ('farm_v2_terrace_chest_delivery.read_mine(uuid)'),
  ('farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)'),
  ('farm_friend_batch_stage.apply(text,uuid,uuid,jsonb)'),
  ('farm_core_friend_fence_stage.begin_child(uuid,uuid,uuid,uuid,text,text,uuid,bigint)')
), stage_names(n) AS (VALUES
  ('farm_v2_terrace_read_stage'),('farm_v2_terrace_chest_delivery'),('terrace_tap_qa'),
  ('farm_v2_borrow_all_qa'),('farm_friend_batch_stage'),('farm_core_friend_fence_stage')
)
SELECT jsonb_build_object(
  'scope','catalog_only_0051_sampled_contract',
  'runtime_role_present',EXISTS(SELECT FROM runtime),
  'runtime_role_restricted',coalesce((SELECT safe FROM runtime),false),
  'observer_is_runtime',current_user='farm_v2_runtime',
  'hosted_core_binding','not_evaluated',
  'active_flags_or_service_connectivity','not_evaluated',
  'baseline_0051',(SELECT jsonb_object_agg(obj,jsonb_build_object(
       'columns_and_pk',columns_match AND pk_match,'runtime_acl',runtime_acl,'private_acl',private_acl,
       'runtime_is_separate_owner',separate_owner,'rls_enabled',coalesce(relrowsecurity,false),
       'rls_forced',coalesce(relforcerowsecurity,false),
       'policy_catalog_count',(SELECT count(*) FROM pg_policy p WHERE p.polrelid=t.oid),
       'policy_behavior','not_evaluated')) FROM tab_acl t),
  'flagged_0051_capabilities',(SELECT jsonb_object_agg(signature,jsonb_build_object(
       'feature',feature,'status',CASE WHEN oid IS NULL THEN 'absent'
         WHEN NOT coalesce(prosecdef AND result_matches AND path_matches AND runtime_acl AND private_acl,false) THEN 'catalog_mismatch'
         WHEN result_type IS NULL THEN 'signature_acl_only'
         WHEN md5_body IS NULL THEN 'shape_acl_only'
         WHEN NOT coalesce(body_matches,false) THEN 'fingerprint_mismatch' ELSE 'catalog_and_body_match' END)) FROM routines),
  'protected_storage_metadata',(SELECT jsonb_object_agg(relname,jsonb_build_object(
       'scope',scope,'present',oid IS NOT NULL,'rls_enabled',coalesce(relrowsecurity,false),
       'rls_forced',coalesce(relforcerowsecurity,false),'no_public_acl',no_public_acl,
       'runtime_raw_writes_denied',runtime_raw_writes_denied)) FROM storage_acl),
  'local_pair_metadata_not_hosted_core_proof',jsonb_build_object(
       'auth_attempt_table_catalog_checked',true,
       'begin_function_visible',to_regprocedure('public.farm_v2_begin_friend_operation(uuid,uuid,uuid,uuid,text,text)') IS NOT NULL,
       'end_function_visible',to_regprocedure('public.farm_v2_end_friend_operation(uuid,uuid,uuid,uuid)') IS NOT NULL,
       'same_principal_http_or_live_grant','not_evaluated'),
  'staged_only_not_release_prerequisites',jsonb_build_object(
       'schemas_present',(SELECT jsonb_object_agg(n,to_regnamespace(n) IS NOT NULL) FROM stage_names),
       'routines_present',(SELECT jsonb_object_agg(signature,to_regprocedure(signature) IS NOT NULL) FROM staged))
)::text;
ROLLBACK;
