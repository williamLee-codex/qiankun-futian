// Temporary Preview-only, read-only connectivity acceptance. Never merge to production.
import { farmPreviewBinding } from '../lib/db/src/preview-binding.mjs';
export function createHandler(env, connect) {
 return async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (env.VERCEL_ENV !== 'preview' || env.FARM_V2_TALISMAN_PREVIEW_CHECK !== '1')
    return res.status(404).json({ status: 'disabled' });
  const url = farmPreviewBinding(env);
  if (env.FARM_V2_ENTRY_ENABLED !== '0' || !url)
    return res.status(412).json({ status: 'isolated_binding_required' });
  if (req.method !== 'GET') return res.status(405).json({ status: 'method_not_allowed' });
  let client;
  try {
   const enableChannelBinding = url.searchParams.get('channel_binding') === 'require';
   url.search = '';
   client = await connect({connectionString:url.toString(),ssl:{rejectUnauthorized:true},enableChannelBinding,connectionTimeoutMillis:5000,query_timeout:10000,application_name:'farm_isolated_acceptance',options:'-c statement_timeout=15000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=8000'});
   const talismanSQL=`SELECT current_user AS role,
    to_regclass('public.farm_v2_talisman_protection') IS NOT NULL AS protection,
    to_regclass('public.farm_v2_double_harvest_arm') IS NOT NULL AS double_arm,
    has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.arm_double_harvest(text,text,integer)'),'EXECUTE') AS arm_rpc,
    has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.finish_double_harvest(text,text,text,integer)'),'EXECUTE') AS harvest_rpc,
    has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.read_active_talismans(text)'),'EXECUTE') AS active_effects_rpc,
    NOT has_table_privilege(current_user,'public.farm_v2_double_harvest_arm','INSERT,UPDATE,DELETE') AS direct_arm_denied,
    has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.consume_talisman(text,text,text,integer)'),'EXECUTE') AS debit_rpc,
    has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.read_consumables(text)'),'EXECUTE') AS balance_rpc,
    NOT has_table_privilege(current_user,'public.farm_v2_consumable_ledger','INSERT,UPDATE,DELETE') AS direct_debit_denied`;
   const {rows:[row]}=await client.query(talismanSQL);
   // Neon terminates the verified client TLS connection at its proxy.
   const stream = client.connection?.stream;
   const checks={...row,tls:stream?.encrypted===true && stream?.authorized===true,role:row.role==='farm_v2_runtime'};
   const passed=Object.values(checks).every(v=>v===true);
   return res.status(passed?200:503).json({status:passed?'pass':'not_ready',checks});
  }catch(error){
   const codes=['SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID','28P01','28000','53300','42501','ETIMEDOUT','ECONNREFUSED','ENOTFOUND','ERR_MODULE_NOT_FOUND'];
   console.error('FARM_ISOLATED_CONNECTION_CHECK_FAILED',codes.includes(error?.code)?error.code:'UNKNOWN');
   return res.status(503).json({status:'not_ready'});
  }
  finally{if(client)await client.end().catch(()=>{});}
 };
}
export default createHandler(process.env,async config=>{
 const {default:pg}=await import('../lib/db/node_modules/pg/lib/index.js');
 const client=new pg.Client(config);await client.connect();return client;
});
