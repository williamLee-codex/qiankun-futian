// Dedicated, temporary terrace QA entry. Official production wrapper and native bundle remain unchanged.
import oidc from './qa-oidc.cjs';
const {getVercelOidcToken}=oidc;
const e=process.env;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const BASE_ACTOR='8d4355a2-dd91-4392-b1f8-12b9ec52d4fc';
const SECOND_ACTOR='14e56410-4e44-4330-955d-cdc4aacff01e';
const FIXTURE_PAIR=BASE_ACTOR+':'+SECOND_ACTOR;
const routes=new Map([
 ['GET /api/healthz','health'],
 ['GET /api/farm/v2/capabilities','capabilities'],
 ['GET /api/farm/v2/terrace/grid','grid'],
 ['POST /api/farm/v2/terrace/team/create','create'],
 ['POST /api/farm/v2/terrace/team/join','join'],
 ['POST /api/farm/v2/terrace/grid/tap','tap']
]);
export function configuration(env, now=Date.now()) {
 try {
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_PROJECT_ID!=='prj_yHLoOaazys2QKouxgRwWox4czYRy'||env.VERCEL_GIT_COMMIT_REF!=='qa/terrace-full-two-actor-20261222'||env.FARM_DB_CONNECTION_MODE!=='direct'||env.FARM_V2_ENTRY_ENABLED!=='1'||env.FARM_V2_ATOMIC_POT_ENABLED!=='0'||env.FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_QA_ACTOR!==BASE_ACTOR||env.FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED!=='0'||env.QA_TERRACE_MODE!=='full-two-actor'||env.QA_TERRACE_NATIVE_CONTRACT_SHA256!=='9cc574822a067f39f7bf1a4df2edace3d2833849a1c2b2a0ea862fa84b5b7201'||env.FARM_V2_TERRACE_GRID_664_ENABLED!=='1'||env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED!=='1'||env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED!=='1'||env.FARM_V2_TERRACE_MANUAL_PRIMARY_ENABLED!=='1'||!env.FARM_V2_BRIDGE_SHARED_SECRET) return null;
  const db=new URL(env.DATABASE_URL??'');
  if(!['postgres:','postgresql:'].includes(db.protocol)||db.hostname!=='ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech'||(db.port&&db.port!=='5432')||db.pathname!=='/neondb'||db.username!=='farm_v2_runtime'||!db.password||db.hash||[...db.searchParams.keys()].some(k=>!['sslmode','channel_binding'].includes(k))||db.searchParams.getAll('sslmode').length!==1||!['require','verify-full'].includes(db.searchParams.get('sslmode'))||db.searchParams.getAll('channel_binding').length>1||(db.searchParams.has('channel_binding')&&db.searchParams.get('channel_binding')!=='require')) return null;
  // Explicitly bound to the previously designated QA Core project deployment, never production or arbitrary destinations.
  const core=new URL(env.QA_TERRACE_CORE_ORIGIN??'');
  if(core.origin!==env.QA_TERRACE_CORE_ORIGIN||core.origin!==env.PLATFORM_BASE_URL||core.protocol!=='https:'||!/^farm-v2-test-core-20261216-[a-z0-9]+-williamlee-codexs-projects\.vercel\.app$/.test(core.hostname)||core.username||core.password||core.port||core.pathname!=='/'||core.search||core.hash) return null;
  const start=Date.parse(env.QA_TERRACE_WINDOW_START??''), end=Date.parse(env.QA_TERRACE_WINDOW_END??'');
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>1800000||now<start||now>=end) return null;
  // Both fixed actors were independently verified in the designated Auth project. Explicit owner-reviewed fixture-pair configuration is required; native SQL still verifies actual friendship and permit.
  if(env.QA_TERRACE_SECOND_ACTOR!==SECOND_ACTOR||env.QA_TERRACE_FIXTURE_PAIR_APPROVED!==FIXTURE_PAIR||env.FARM_V2_TERRACE_TEAM_DIRECT_JOIN_ENABLED!=='1') return null;
  return {core:core.origin,start,end,actors:new Set([BASE_ACTOR,SECOND_ACTOR]),join:true,gridRead:true,mode:env.QA_TERRACE_MODE};
 } catch{return null;}
}
// Vercel's fixed rewrite may expose the original URL, or /api/index with
// the single path capture. Decode only encoded separators in that capture;
// do not normalize arbitrary URL paths, escape sequences, or query parameters.
export function canonicalRoute(method,url) {
 if(typeof url!=='string'||!url.startsWith('/api/')||url.includes('#')) return null;
 const [original,...tail]=url.split('?'); if(tail.length>1||original.includes('%'))return null;
 let path=original;
 if(tail.length){
  const capture=/^path=([a-z0-9_-]+(?:(?:\/|%2[fF])[a-z0-9_-]+)*)$/.exec(tail[0]);
  if(!capture||capture[0]!==tail[0])return null;
  const target='/api/'+capture[1].replace(/%2f/gi,'/');
  if(original!=='/api/index'&&original!==target)return null;
  path=target;
 }
 const route=routes.get(`${method} ${path}`);
 return route?{route,path}:null;
}
export function routeFor(method,url) {return canonicalRoute(method,url)?.route??null;}
// Closed by default. Native SQL independently enforces actual installed authority, control state and permissions; the manifest is an explicit candidate selection, not DB readiness proof.
export function routeAllowed(route,cfg){return !!cfg&&cfg.mode==='full-two-actor'&&['health','capabilities','grid','tap','create','join'].includes(route);}
export function actorAllowed(route,actor,cfg){return routeAllowed(route,cfg)&&cfg.actors.has(actor)&&(route!=='create'||actor===BASE_ACTOR)&&(route!=='join'||actor===SECOND_ACTOR);}
const unavailable=(res,status,error)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({error}));};
let native;
export default async function qaTerraceEntry(req,res){
 const cfg=configuration(e); if(!cfg)return unavailable(res,503,'QA_TERRACE_ENTRY_CLOSED');
 const selected=canonicalRoute(req.method,req.url), route=selected?.route; if(!routeAllowed(route,cfg))return unavailable(res,404,'QA_TERRACE_ROUTE_CLOSED');
 if(route!=='health') {
  // Only genuine opaque Farm session tokens. Reject conflicting auth header and launch-token alias.
  const header=req.headers.authorization, alias=req.headers['x-launch-token'];
  const match=typeof header==='string'?header.match(/^Bearer (fvs1\.[A-Za-z0-9_-]{43})$/i):null;
  const token=match?.[1]??(!header&&typeof alias==='string'&&/^fvs1\.[A-Za-z0-9_-]{43}$/.test(alias)?alias:null);
  if(!token||(alias!==undefined&&alias!==token))return unavailable(res,401,'QA_TERRACE_SESSION_REQUIRED');
  try {
   const oidc=await getVercelOidcToken();
   if(!oidc)return unavailable(res,503,'QA_TERRACE_IDENTITY_UNAVAILABLE');
   const headers={'content-type':'application/json','x-farm-v2-shared-secret':e.FARM_V2_BRIDGE_SHARED_SECRET,'x-vercel-trusted-oidc-idp-token':oidc,'x-qiankun-farm-qa-oidc':oidc};
   if(e.FARM_V2_PLATFORM_AUTOMATION_SECRET)headers['x-vercel-protection-bypass']=e.FARM_V2_PLATFORM_AUTOMATION_SECRET;
   const checked=await fetch(new URL('/api/replit/farm-v2/identity',cfg.core),{method:'POST',headers,body:JSON.stringify({launchToken:token,farmV2:true}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
   const body=await checked.json().catch(()=>null), expiry=Date.parse(body?.expiresAt??'');
   if(!checked.ok||body?.appId!=='qiankun-futian'||!actorAllowed(route,body?.userId,cfg)||!Number.isFinite(expiry)||expiry<=Date.now()||!configuration(e))return unavailable(res,403,'QA_TERRACE_IDENTITY_DENIED');
  } catch{return unavailable(res,503,'QA_TERRACE_IDENTITY_UNAVAILABLE');}
 }
 try {
  native??=import('../dist/serverless.mjs').then(m=>m.default);
  const app=await native;
  if(!configuration(e))return unavailable(res,503,'QA_TERRACE_ENTRY_CLOSED');
  req.url=selected.path; // exact whitelisted path only; the rewrite capture is never forwarded as user input.
  return app(req,res); // exact original middleware independently validates token and performs native authority transaction.
 } catch{return unavailable(res,503,'QA_TERRACE_NATIVE_UNAVAILABLE');}
}
