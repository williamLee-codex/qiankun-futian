// Only the dedicated protected Farm Preview may run this read-only probe.
const PREVIEW_PROJECT = 'prj_yHLoOaazys2QKouxgRwWox4czYRy';
const PREVIEW_BRANCH = 'xiaowei/farm-v2-transactions-20261216';
const DIRECT_NEON = /^ep-(?![a-z0-9-]*-pooler\.)[a-z0-9]+(?:-[a-z0-9]+)*(?:\.c-\d+)?\.ap-southeast-1\.aws\.neon\.tech$/;

const CHECKS = ['database_ok','role_ok','tls_ok','read_only','restricted','base_tables','no_wallet_writes'];
const CHECK_SQL = `
SELECT current_database() = 'neondb' AS database_ok,
       current_user = 'farm_v2_runtime' AS role_ok,
       EXISTS (SELECT 1 FROM pg_stat_ssl WHERE pid = pg_backend_pid() AND ssl) AS tls_ok,
       current_setting('transaction_read_only') = 'on' AS read_only,
       EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user
               AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) AS restricted,
       to_regclass('public.farm_v2_player_state') IS NOT NULL
         AND to_regclass('public.farm_v2_land') IS NOT NULL
         AND to_regclass('public.farm_v2_mutation') IS NOT NULL
         AND to_regclass('public.farm_v2_authorization_attempt') IS NOT NULL AS base_tables,
       NOT EXISTS (
         SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE (n.nspname,c.relname) IN (('public','core_wallets'),('public','core_wallet_ledger'),
                     ('core','wallets'),('core','wallet_ledger'),('farm_v2_bank','ledger'))
           AND has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
       ) AS no_wallet_writes`;

function configFor(env) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_PROJECT_ID !== PREVIEW_PROJECT ||
      env.VERCEL_GIT_COMMIT_REF !== PREVIEW_BRANCH || env.FARM_DB_CONNECTION_MODE !== 'direct' ||
      env.FARM_V2_ENTRY_ENABLED !== '0' || env.FARM_V2_ATOMIC_POT_ENABLED !== '0') return null;
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { return null; }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !DIRECT_NEON.test(url.hostname) ||
      url.hostname !== env.FARM_V2_PREVIEW_DB_HOST || url.username !== 'farm_v2_runtime' || !url.password ||
      url.pathname !== '/neondb' || (url.port && url.port !== '5432') || url.hash ||
      [...url.searchParams.keys()].some(key => !['sslmode', 'channel_binding'].includes(key))) return null;
  const ssl = url.searchParams.getAll('sslmode');
  const bindings = url.searchParams.getAll('channel_binding');
  if (ssl.length !== 1 || !['require','verify-full'].includes(ssl[0]) ||
      bindings.length > 1 || (bindings.length && bindings[0] !== 'require')) return null;
  url.search = '';
  return {
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true },
    enableChannelBinding: bindings[0] === 'require',
    connectionTimeoutMillis: 5000,
    query_timeout: 8000,
    application_name: 'farm_v2_neon_preview_probe',
    options: '-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=2000',
  };
}

export async function runNeonPreviewCheck(env, connect, req, res) {
  const config = configFor(env);
  if (!config) return res.status(404).json({status:'disabled'});
  if (req.method !== 'GET') return res.status(405).json({status:'method_not_allowed'});
  let client, inTransaction = false;
  try {
    client = await connect(config);
    await client.query('BEGIN READ ONLY');
    inTransaction = true;
    const {rows} = await client.query(CHECK_SQL);
    const row = rows.length === 1 ? rows[0] : {};
    const checks = Object.fromEntries(CHECKS.filter(key => key !== 'tls_ok').map(key => [key, row[key] === true]));
    // Neon terminates client TLS at its proxy; pg_stat_ssl sees the separate backend hop.
    // Read Node's actual verified client TLSSocket. Keep the backend observation diagnostic-only.
    const stream = client.connection?.stream;
    checks.tls_ok = stream?.encrypted === true && stream?.authorized === true;
    const ok = Object.values(checks).every(Boolean);
    checks.backend_tls = row.tls_ok === true;
    return res.status(ok ? 200 : 503).json({status:ok ? 'pass' : 'not_ready', checks});
  } catch {
    return res.status(503).json({status:'not_ready'});
  } finally {
    if (inTransaction) await client.query('ROLLBACK').catch(()=>{});
    if (client) await client.end().catch(()=>{});
  }
}
