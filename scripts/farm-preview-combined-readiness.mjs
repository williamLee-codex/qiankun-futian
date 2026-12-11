import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { farmPreviewBinding } from '../lib/db/src/preview-binding.mjs';

const catalogs = Object.freeze({
  ordinary_mail: 'farm_v2_rewards.queue_ordinary_chaos(text)',
  crystal_mail: 'farm_v2_rewards.sweep_chaos_crystal_inbox(integer)',
  earth_voucher: 'farm_v2_rewards.redeem_earth_pot_voucher(text,uuid)',
  rank_upgrade: 'farm_v2_rewards.upgrade_planter_pot(text,text,text,text)',
  rank_balance: 'farm_v2_rewards.read_planter_upgrades(text)',
});
const foundation = Object.freeze({
  inbox_core: 'core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)',
  owner_binding: 'public.farm_v2_resolve_verified_wallet_owner(text)',
  eligible_paid: 'public.farm_v2_effective_paid_crystals(uuid)',
  consumables_base: 'farm_v2_rewards.read_consumables(text)',
});
// Resolve exact routine signatures from public catalogs. Casting a qualified
// name to regprocedure would require USAGE on that routine's schema and
// abort diagnosis precisely when that schema has not been granted.
function routineOid(signature) {
  const parsed = /^([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\(([a-z0-9_,]*)\)$/.exec(signature);
  if (!parsed) throw new Error("UNEXPECTED_PREVIEW_CATALOG_SIGNATURE");
  const [,schema,name,arguments_] = parsed;
  const types = arguments_.split(',').map(arg=>arg==='timestamptz'?'timestamp with time zone':arg).join(', ');
  return `SELECT p.oid FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = '${schema}' AND p.proname = '${name}' AND p.prokind = 'f'
      AND pg_catalog.oidvectortypes(p.proargtypes) = '${types}'`;
}
const sql = "SELECT current_database() = $1 AND current_user = 'farm_v2_runtime' AS dedicated_runtime, " +
  [...Object.entries(catalogs).flatMap(([key,routine]) => [
    `EXISTS(${routineOid(routine)}) AS ${key}_installed`,
    `coalesce(pg_catalog.has_function_privilege(current_user,(${routineOid(routine)}),'EXECUTE'),false) AS ${key}`,
  ]), ...Object.entries(foundation).map(([key,routine]) =>
    `EXISTS(${routineOid(routine)}) AS ${key}`
  )].join(", ");

async function connect(config) {
  const require = createRequire(new URL('../lib/db/package.json',import.meta.url));
  const { Client } = require('pg');
  const client = new Client(config);
  try { await client.connect(); } catch (error) { await client.end().catch(()=>{}); throw error; }
  return client;
}

export async function inspectFarmPreview(env, open = connect) {
  // No attempt to open a connection in Production, a live Preview, or a
  // mismatched/unknown deployment. Reuse Farm's exact scoped binding.
  const url = farmPreviewBinding(env);
  if (!url || env.FARM_V2_ENTRY_ENABLED !== '0') return { status:'binding_not_verified' };
  const enableChannelBinding = url.searchParams.get('channel_binding') === 'require';
  url.search = '';
  let client;
  try {
    client = await open({connectionString:url.toString(),ssl:{rejectUnauthorized:true},enableChannelBinding,
      connectionTimeoutMillis:5000,query_timeout:9000,application_name:'farm_preview_release_metadata',
      options:'-c statement_timeout=8000 -c default_transaction_read_only=on'});
    const stream = client.connection?.stream;
    if (stream?.encrypted !== true || stream.authorized !== true) return { status:'connection_not_verified' };
    const { rows } = await client.query(sql,[env.FARM_V2_PREVIEW_DB_NAME]);
    if (rows[0]?.dedicated_runtime !== true) return { status:'binding_not_verified' };
    const checks = Object.fromEntries(Object.keys(catalogs).map(key=>[key,rows[0]?.[key]===true]));
    const installed = Object.fromEntries(Object.keys(catalogs).map(key=>[key,rows[0]?.[key+'_installed']===true]));
    const prerequisites = Object.fromEntries(Object.keys(foundation).map(key=>[key,rows[0]?.[key]===true]));
    return { status:[...Object.values(checks),...Object.values(prerequisites)].every(Boolean)?'schema_present':'schema_incomplete',checks,installed,prerequisites };
  } catch {
    // Never expose a connection string, hostname, database name or error body.
    return { status:'connection_not_verified' };
  } finally {
    if(client) await client.end().catch(()=>{});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('FARM_COMBINED_PREVIEW_READINESS ' + JSON.stringify(await inspectFarmPreview(process.env)));
}
