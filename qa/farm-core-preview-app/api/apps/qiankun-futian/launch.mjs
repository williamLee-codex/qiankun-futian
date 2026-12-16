import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
const PROJECT='prj_0hL06cdlv0cUn60xaEjjWDinuEw0';
const PROVIDER='https://jfedyxmfnhghwvszsycg.supabase.co';
const FARM='qiankun-futian', TTL=240;
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
function match(given,expected) {
  if(typeof given!=='string'||!/^[a-f0-9]{64}$/.test(given))return false;
  return timingSafeEqual(Buffer.from(given),Buffer.from(expected));
}
const base=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
function sign(actor,key,iat) {
  const data=base({alg:'HS256'})+'.'+base({userId:actor,appId:FARM,iat,exp:iat+TTL,jti:randomUUID()});
  return data+'.'+createHmac('sha256',key).update(data).digest('base64url');
}
function presentKey(value) {
  return typeof value==='string'&&(value.startsWith('sb_secret_')||JWT.test(value))&&value===value.trim();
}
// Server-only, dedicated QA launcher. No passwords or browser-supplied user IDs.
export function createHandler(env, fetcher=globalThis.fetch, now=Date.now) {
  return async function handler(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    const fail=(status,error)=>res.status(status).json({error});
    if(env.VERCEL_PROJECT_ID!==PROJECT||env.VERCEL_ENV!=='preview')return fail(404,'NOT_FOUND');
    if(req.method!=='POST'){res.setHeader('Allow','POST');return fail(405,'METHOD_NOT_ALLOWED');}
    if(env.FARM_V2_ENTRY_ENABLED!=='1')return fail(503,'FARM_V2_ENTRY_DISABLED');
    const {FARM_V2_BRIDGE_SHARED_SECRET:bridge,LAUNCH_TOKEN_SECRET:launchKey,SUPABASE_SERVICE_ROLE_KEY:serverKey,
      FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY:publicKey,FARM_V2_TEST_ACTOR_ID:actor}=env;
    if(![PROVIDER,PROVIDER+'/'].includes(env.SUPABASE_URL)||!UUID.test(actor??'')||
      !/^[a-f0-9]{64}$/.test(bridge??'')||!/^[a-f0-9]{64}$/.test(launchKey??'')||bridge===launchKey||
      !presentKey(serverKey)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey??''))
      return fail(503,'FARM_TEST_LAUNCH_NOT_CONFIGURED');
    if(req.headers?.['x-replit-shared-secret']!==undefined||!match(req.headers?.['x-farm-v2-shared-secret'],bridge))
      return fail(401,'INVALID_REPLIT_SECRET');
    const grant=req.headers?.authorization;
    const auth=typeof grant==='string'&&grant.length<4096&&grant.startsWith('Bearer ')?grant.slice(7):null;
    if(!auth||!JWT.test(auth))return fail(401,'INVALID_TEST_AUTH');
    if(req.body!==undefined&&req.body!==''&&(!(req.body&&typeof req.body==='object')||Array.isArray(req.body)||Object.keys(req.body).length))
      return fail(400,'INVALID_LAUNCH_REQUEST');
    try {
      const request=(path,opts)=>fetcher(PROVIDER+path,{...opts,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
      const userResponse=await request('/auth/v1/user',{headers:{apikey:publicKey,authorization:'Bearer '+auth,accept:'application/json'}});
      if([400,401,403].includes(userResponse.status))return fail(401,'INVALID_TEST_AUTH');
      if(!userResponse.ok)throw Error('Test identity provider unavailable');
      const user=await userResponse.json();
      if(user.id!==actor||user.aud!=='authenticated'||user.is_anonymous!==false||typeof user.email_confirmed_at!=='string')
        return fail(403,'TEST_ACTOR_NOT_ALLOWED');
      const headers={apikey:serverKey,'content-type':'application/json',accept:'application/json','accept-profile':'public'};
      if(!serverKey.startsWith('sb_secret_'))headers.authorization='Bearer '+serverKey;
      const checks=await Promise.all([
        request('/rest/v1/rpc/farm_v2_identity_active',{method:'POST',headers,body:JSON.stringify({p_user_id:actor})}),
        request('/rest/v1/apps?select=id,status,launch_url&id=eq.qiankun-futian&status=eq.available&limit=2',{method:'GET',headers}),
      ]);
      if(checks.some(r=>!r.ok))throw Error('Test authority unavailable');
      const [active,catalog]=await Promise.all(checks.map(r=>r.json()));
      if(active!==true)return fail(403,'TEST_ACTOR_NOT_ALLOWED');
      const row=Array.isArray(catalog)&&catalog.length===1?catalog[0]:null;
      if(row?.id!==FARM||row?.status!=='available'||typeof row.launch_url!=='string')return fail(404,'APP_NOT_AVAILABLE');
      let target;try{target=new URL(row.launch_url);}catch{return fail(404,'APP_NOT_AVAILABLE');}
      if(target.protocol!=='https:'||!/^farm-v2-integration-release-c6f3778-[a-z0-9]+\.vercel\.app$/.test(target.hostname)||
        target.pathname!=='/farm-v2/'||target.username||target.password||target.hash||target.search||target.port)
        return fail(404,'APP_NOT_AVAILABLE');
      const iat=Math.floor(now()/1000);
      if(!Number.isSafeInteger(iat)||iat<=0)throw Error('Test clock unavailable');
      const launchToken=sign(actor,launchKey,iat),expiresAt=new Date((iat+TTL)*1000).toISOString();
      const result=await request('/rest/v1/launch_tokens',{method:'POST',headers:{...headers,prefer:'return=minimal'},body:JSON.stringify({
        token_hash:createHash('sha256').update(launchToken).digest('hex'),user_id:actor,app_id:FARM,expires_at:expiresAt,
      })});
      if(result.status!==201)throw Error('Test authority did not commit launch record');
      return res.status(200).json({launchToken,expiresAt,appId:FARM});
    } catch { return fail(503,'FARM_TEST_LAUNCH_UNAVAILABLE'); }
  };
}
export default createHandler(process.env);
