import {createHash,createHmac,timingSafeEqual,randomBytes} from "node:crypto";
import {fixtureRuntime} from "../../../lib/preview-fixture-gate.mjs";
import fixture from "./preview-fixture.mjs";
import exchange from "./session.mjs";
const deadline=Date.parse("2026-12-17T05:16:42.470Z");
const browserHash="e41ec646271b703b924015f725ab03060eed8f72ac8a469df5ecdc3bb1657147";
const browserBranch="xiaowei/farm-v2-oh-core-20261217";
const label="farm-oh-neon-preview-20261217-v1";
const issuer="https://jfedyxmfnhghwvszsycg.supabase.co";
const appId="qiankun-futian";
const sha=v=>createHash("sha256").update(v).digest("hex");
const safe=(a,b)=>timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));
const credential=/^fvs1\.[A-Za-z0-9_-]{43}$/;
async function runLocal(handler,req) {
 let status,body;
 const out={setHeader(){},status(code){status=code;return out;},json(value){body=value;return out;}};
 await handler(req,out);
 return {status,body};
}
export function createHandler({env=process.env,now=Date.now,insert=fetch,issue=fixture,attach=exchange}={}) {
 return async (req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  const fail=(status,error)=>res.status(status).json({error});
  const e=fixtureRuntime(req,env,now());
  if(!e||e.VERCEL_GIT_COMMIT_REF!==browserBranch||e.FARM_V2_OH_RUNTIME_BOUND!=="1"||now()>=deadline)return fail(404,"NOT_FOUND");
  const b=req.body, action=b?.action??"claim";
  if(!["claim","renew","revoke"].includes(action)||Object.keys(b??{}).some(k=>k!=="ticket"&&k!=="action")||
    typeof b?.ticket!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(b.ticket))return fail(401,"OH_INVALID_OR_EXPIRED");
  const hash=sha(b.ticket), key=e.SUPABASE_SERVICE_ROLE_KEY;
  if(!key||!e.FARM_V2_TEST_ACTOR_ID)return fail(503,"OH_ISSUER_UNAVAILABLE");
  const proof=createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update(label+":"+deadline).digest("base64url");
  if(action==="claim"&&!safe(hash,browserHash)&&!safe(hash,sha(proof))&&!safe(hash,sha(createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update(label+":2:"+deadline).digest("base64url"))))return fail(401,"OH_INVALID_OR_EXPIRED");
  try {
   const headers={apikey:key,"content-type":"application/json","content-profile":"public"};
   if(!key.startsWith("sb_secret_"))headers.authorization="Bearer "+key;
   const grantFor=v=>sha("oh-preview-resume:"+deadline+":"+v);
   const db=(method,path,body,prefer)=>insert(issuer+"/rest/v1/launch_tokens"+path,{method,headers:{...headers,prefer},
     redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000),body:JSON.stringify(body)});
   const record=(token_hash,used_at)=>({token_hash,user_id:e.FARM_V2_TEST_ACTOR_ID,app_id:appId,expires_at:new Date(deadline).toISOString(),used_at});
   const ts=new Date(now()).toISOString();
   let grant=b.ticket;
   if(action==="claim"){
     const used=await db("POST","",record(sha("oh-preview-spent:"+hash),ts),"return=minimal");
     if(used.status===409)return fail(409,"OH_ALREADY_USED");
     if(used.status!==201)return fail(503,"OH_RECEIPT_NOT_COMMITTED");
     grant=randomBytes(32).toString("base64url");
     if((await db("POST","",record(grantFor(grant),null),"return=minimal")).status!==201)return fail(503,"OH_ISSUER_UNAVAILABLE");
   }else{
     const q="?token_hash=eq."+grantFor(grant)+"&user_id=eq."+e.FARM_V2_TEST_ACTOR_ID+"&app_id=eq.qiankun-futian&revoked_at=is.null&expires_at=gt."+encodeURIComponent(ts);
     const cool="&or="+encodeURIComponent("(used_at.is.null,used_at.lt."+new Date(now()-15000).toISOString()+")");
     const check=await db("PATCH",q+(action==="renew"?cool:""),action==="renew"?{used_at:ts}:{revoked_at:ts},"return=representation");
     if(!check.ok){const d=await check.json().catch(()=>({}));console.warn("OH_GRANT_PATCH_FAIL",check.status,/^[A-Z0-9]{5,10}$/.test(d.code??"")?d.code:"UNKNOWN");return fail(503,"OH_ISSUER_UNAVAILABLE");}
     const rows=await check.json();
     if(!Array.isArray(rows)||rows.length!==1)return fail(401,"OH_INVALID_OR_EXPIRED");
     if(action==="revoke")return res.status(200).json({revoked:true});
   }
   const native=await runLocal(issue,{method:"POST",headers:req.headers,body:{}});
   if(native.status!==200||typeof native.body?.launchToken!=="string")return fail(503,"OH_NATIVE_LAUNCH_UNAVAILABLE");
   const established=await runLocal(attach,{method:"POST",headers:req.headers,body:{action:"exchange",launchToken:native.body.launchToken}});
   if(established.status!==200||established.body?.userId!==e.FARM_V2_TEST_ACTOR_ID||
      established.body?.appId!==appId||!credential.test(established.body?.sessionToken??""))
       return fail(503,"OH_NATIVE_SESSION_UNAVAILABLE");
   return res.status(200).json({sessionToken:established.body.sessionToken,userId:e.FARM_V2_TEST_ACTOR_ID,grant});
  }catch{return fail(503,"OH_ISSUER_UNAVAILABLE");}
 };
}
export default createHandler();
