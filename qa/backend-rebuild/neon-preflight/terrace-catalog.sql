BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';
SET LOCAL search_path=pg_catalog;
-- Metadata only; never call a game function, read an account row, create a role,
-- take an advisory lock, change grants, or create a terrace/seed.
WITH checks(layer,dependency_kind,object_name) AS (VALUES
 ('01_existing_platform','table','auth.users'),
 ('01_existing_platform','table','core.users'),
 ('01_existing_platform','table','public.platform_friendships'),
 ('01_existing_platform','table','public.farm_v2_player_state'),
 ('01_existing_platform','table','public.farm_v2_land'),
 ('01_existing_platform','table','public.farm_v2_consumable_balances'),
 ('01_existing_platform','table','public.farm_v2_consumable_ledger'),
 ('01_existing_platform','function','public.farm_v2_effective_paid_crystals(uuid)'),
 ('01_existing_platform','role','farm_v2_runtime'),
 ('01_existing_platform','role','farm_terrace_664_preview'),
 ('01_existing_platform','table','farm_v2_terrace_preview_guard.target'),
 ('02_native_law','schema','farm_v2_terrace'),
 ('02_native_law','table','farm_v2_terrace.layer_rules'),
 ('02_native_law','table','farm_v2_terrace.week_runs'),
 ('02_native_law','table','farm_v2_terrace.members'),
 ('02_native_law','table','farm_v2_terrace.obstacles'),
 ('02_native_law','table','farm_v2_terrace.layer_clears'),
 ('02_native_law','table','farm_v2_terrace.base_fruit_grants'),
 ('02_native_law','table','farm_v2_terrace.hit_log'),
 ('02_native_law','table','farm_v2_terrace.law_seats'),
 ('02_native_law','table','farm_v2_terrace.law_seat_day'),
 ('02_native_law','function','farm_v2_terrace.clock_at(timestamp with time zone)'),
 ('02_native_law','function','farm_v2_terrace.hit_at(uuid,uuid,uuid,integer,integer,timestamp with time zone)'),
 ('02_native_law','function','farm_v2_terrace.law_settle_team_at(uuid,date,timestamp with time zone)'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.tian_damage_history'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.tian_gong_usage'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.tian_gong_orders'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.tian_gong_fruit_receipts'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.event_interactions'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.auto_event_runs'),
 ('03_modifiers_fruit_events','table','farm_v2_terrace.rank_week_snapshots'),
 ('04_scheduler_registration','table','farm_v2_terrace.auto_hit_entitlement'),
 ('04_scheduler_registration','table','farm_v2_terrace.auto_hit_opt_in'),
 ('04_scheduler_registration','table','farm_v2_terrace.auto_daily_runs'),
 ('04_scheduler_registration','function','farm_v2_terrace.auto_daily_run_at(uuid,uuid,date,jsonb,text[],timestamp with time zone)'),
 ('05_qa_reference_only','table','terrace_spirit_qa.layout_664_week'),
 ('05_qa_reference_only','table','terrace_tap_qa.ordinary_seat_receipt'),
 ('05_qa_reference_only','table','terrace_tap_qa.buzhou_receipt'),
 ('05_qa_reference_only','table','terrace_chest.awards'),
 ('05_qa_reference_only','table','terrace_chest.native_open_events'),
 ('05_qa_reference_only','table','terrace_personal_v2_qa.weeks'),
 ('05_qa_reference_only','table','terrace_auto_664_qa.runs'),
 ('05_qa_reference_only','function','terrace_664_clock_qa.run(uuid,uuid,date,text[])')
), status AS (
 SELECT layer,dependency_kind,object_name, CASE dependency_kind
 WHEN 'role' THEN to_regrole(object_name) IS NOT NULL
 WHEN 'schema' THEN to_regnamespace(object_name) IS NOT NULL
 WHEN 'function' THEN to_regprocedure(object_name) IS NOT NULL
 ELSE EXISTS(SELECT FROM pg_class c WHERE c.oid=to_regclass(object_name) AND c.relkind IN ('r','p')) END AS present
 FROM checks
)
SELECT jsonb_build_object(
 'kind','catalog_only_not_release_clearance',
 'transaction_read_only',current_setting('transaction_read_only')='on',
 'native_law_floor_present',bool_and(present) FILTER (WHERE layer='02_native_law'),
 'developer_owned_portable_package_required',true,
 'missing_contracts',coalesce(jsonb_agg(jsonb_build_object('stage',layer,'kind',dependency_kind,'name',object_name)
  ORDER BY layer,object_name) FILTER (WHERE NOT present AND layer<>'05_qa_reference_only'),'[]'),
 'qa_only_objects_seen',coalesce(jsonb_agg(object_name ORDER BY object_name) FILTER (WHERE present AND layer='05_qa_reference_only'),'[]')
) AS terrace_catalog_preflight
FROM status;
SELECT rolname, NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls) AS restricted
FROM pg_roles WHERE rolname IN ('farm_v2_runtime','farm_terrace_664_preview') ORDER BY rolname;
ROLLBACK;
