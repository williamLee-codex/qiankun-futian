import {bindFixtureGate} from "../../../lib/preview-fixture-gate.mjs";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
const origin="https://jfedyxmfnhghwvszsycg.supabase.co";
const project="prj_0hL06cdlv0cUn60xaEjjWDinuEw0";
const appId="qiankun-futian";
const opaque=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sha=t=>createHash("sha256").update(t).digest("hex");
const hmac=(key,data)=>createHmac("sha256",key).update(data).digest("base64url");
const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b); return x.length===y.length&&timingSafeEqual(x,y)};

// The original launch format has HS256, userId/appId, iat/exp, and a default jti.
function verifyLaunch(token,key,now) {
 const parts=token.split(".");
 if(parts.length!==3 || parts.some(p=>!p || !/^[A-Za-z0-9_-]+$/.test(p)))return null;
 const [head,body,signature]=parts;
 if(!equal(signature,hmac(key,head+"."+body)))return null;
 try {
  const h=JSON.parse(Buffer.from(head,"base64url").toString("utf8"));
  const p=JSON.parse(Buffer.from(body,"base64url").toString("utf8"));
  if(h?.alg!=="HS256"||h.crit!==undefined||h.b64!==undefined||!p||!uuid.test(p.userId??"")||
      !Number.isSafeInteger(p.iat)||!Number.isSafeInteger(p.exp)||p.iat>now+5||p.exp<=now-5||
      p.exp<=p.iat||p.exp-p.iat>300||
      (p.nbf!==undefined&&(!Number.isSafeInteger(p.nbf)||p.nbf>now+5)))return null;
  return p;
 } catch {return null}
}

export function createHandler(env,request=globalThis.fetch,clock=Date.now) {
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  const fail=(status,error)=>res.status(status).json({error});
  if(env.VERCEL_ENV!=="preview"||env.VERCEL_PROJECT_ID!==project)return fail(404,"NOT_FOUND");
  if(req.method!=="POST"){res.setHeader("Allow","POST");return fail(405,"METHOD_NOT_ALLOWED")}
  if(env.FARM_V2_ENTRY_ENABLED!=="1")return fail(503,"FARM_V2_ENTRY_DISABLED");
  const bridge=env.FARM_V2_BRIDGE_SHARED_SECRET,key=env.SUPABASE_SERVICE_ROLE_KEY,launchKey=env.LAUNCH_TOKEN_SECRET;
  if(![origin,origin+"/"].includes(env.SUPABASE_URL)||typeof key!=="string"||!key.trim()||
     typeof bridge!=="string"||!bridge.trim()||typeof launchKey!=="string"||launchKey.length<32||launchKey===bridge||launchKey===key)
    return fail(503,"FARM_SESSION_NOT_CONFIGURED");
  const present=req.headers?.["x-farm-v2-shared-secret"];
  if(req.headers?.["x-replit-shared-secret"]!==undefined||typeof present!=="string"||/[,\r\n]/.test(present)||!equal(present,bridge))
    return fail(401,"INVALID_REPLIT_SECRET");
  let b=req.body;
  if(Buffer.isBuffer(b)) b=b.toString("utf8");
  if(typeof b==="string"){try { b=b.length<=5000?JSON.parse(b):null; } catch {b=null}}
  if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).some(k=>k!=="action"&&k!=="launchToken")||
      !["exchange","revoke"].includes(b.action)||typeof b.launchToken!=="string"||!b.launchToken||b.launchToken.length>4096)
    return fail(400,"INVALID_FARM_SESSION_REQUEST");

  const headers={apikey:key,"content-type":"application/json",accept:"application/json","accept-profile":"public","content-profile":"public"};
  if(!key.startsWith("sb_secret_")) headers.authorization="Bearer "+key;
  async function query(path,method,body){
   const response=await request(origin+path,{method,headers,redirect:"error",cache:"no-store",
     signal:AbortSignal.timeout(6000),...(body?{body:JSON.stringify(body)}:{})});
   if(!response.ok)throw Error("upstream");
   return response.json();
  }
  try {
   if(b.action==="revoke"){
    if(!opaque.test(b.launchToken))return fail(401,"FARM_SESSION_NOT_ACTIVE");
    const belongs=env.FARM_V2_FIXED664_SCOPE==="1"?await query("/rest/v1/rpc/farm_oh_fixed664_session_scope","POST",{p_digest:sha(b.launchToken)}):true;
    if(belongs!==true)return fail(401,"FARM_SESSION_NOT_ACTIVE");
    const identity=await query("/rest/v1/rpc/farm_v2_use_session","POST",{p_token_hash:sha(b.launchToken),p_revoke:true});
    // Original revoke returns the prior server identity on success.
    if(!identity||identity.revoked!==true||identity.appId!==appId||!uuid.test(identity.userId??"")||Object.hasOwn(identity,"error"))
      return fail(401,"FARM_SESSION_NOT_ACTIVE");
    return res.status(200).json({revoked:true});
   }
   if(opaque.test(b.launchToken))return fail(400,"INVALID_FARM_SESSION_REQUEST");
   const token=verifyLaunch(b.launchToken,launchKey,Math.floor(clock()/1000));
   if(!token)return fail(401,"INVALID_LAUNCH_TOKEN");
   if((env.FARM_V2_FIXED664_SCOPE==="1"&&token.userId!==env.FARM_V2_TEST_ACTOR_ID)||token.appId!==appId)return fail(403,"APP_TOKEN_MISMATCH");
   const rows=await query("/rest/v1/apps?select=id,status,launch_url&id=eq.qiankun-futian&status=eq.available&limit=2","GET");
   if(!Array.isArray(rows))throw Error("catalog");
   if(rows.length!==1||rows[0].id!==appId||rows[0].status!=="available"||typeof rows[0].launch_url!=="string"||!rows[0].launch_url.trim())
     return fail(404,"APP_NOT_AVAILABLE");
   const sessionToken="fvs1."+hmac(launchKey,"farm-v2-session:v1\0"+b.launchToken);
   const identity=await query("/rest/v1/rpc/farm_v2_exchange_session","POST",{
     p_user_id:token.userId,p_source_token_hash:sha(b.launchToken),p_session_token_hash:sha(sessionToken),
   });
   if(!identity||Object.hasOwn(identity,"error")||identity.userId!==token.userId||identity.appId!==appId||
      typeof identity.expiresAt!=="string"||!(Date.parse(identity.expiresAt)>clock()))
     return fail(401,"FARM_SESSION_NOT_ACTIVE");
   return res.status(200).json({userId:identity.userId,appId,expiresAt:identity.expiresAt,sessionToken});
  }catch {return fail(503,"FARM_SESSION_AUTHORITY_UNAVAILABLE");}
 }
}
export default bindFixtureGate(createHandler);
