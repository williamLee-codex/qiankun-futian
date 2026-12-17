import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {fixtureRuntime} from "../../../lib/preview-fixture-gate.mjs";
import fixture from "./preview-fixture.mjs";
import exchange from "./session.mjs";
const deadline=Date.parse("2026-12-17T00:42:53.418Z");
const browserHash="a2175201e2fb28a95ac3024c5d51fbc0cf2e218d34f69938d8d4ef9cd94592bd";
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
  const b=req.body;
  if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).length!==1||typeof b.ticket!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(b.ticket))
   return fail(401,"OH_INVALID_OR_EXPIRED");
  const hash=sha(b.ticket);
  const proof=createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update(label+":"+deadline).digest("base64url");
  if(!safe(hash,browserHash)&&!safe(hash,sha(proof)))return fail(401,"OH_INVALID_OR_EXPIRED");
  const key=e.SUPABASE_SERVICE_ROLE_KEY;
  if(!key||!e.FARM_V2_TEST_ACTOR_ID)return fail(503,"OH_ISSUER_UNAVAILABLE");
  try {
   const headers={apikey:key,"content-type":"application/json","content-profile":"public",prefer:"return=minimal"};
   if(!key.startsWith("sb_secret_"))headers.authorization="Bearer "+key;
   // A distinct namespace in existing launch_tokens is an atomic one-time receipt;
   // its digest is not a native JWT or a credential accepted by Farm.
   const used=await insert(issuer+"/rest/v1/launch_tokens",{method:"POST",headers,redirect:"error",cache:"no-store",
    signal:AbortSignal.timeout(5000),body:JSON.stringify({token_hash:sha("oh-preview-spent:"+hash),
      user_id:e.FARM_V2_TEST_ACTOR_ID,app_id:appId,expires_at:new Date(deadline).toISOString(),used_at:new Date(now()).toISOString()})});
   if(used.status===409)return fail(409,"OH_ALREADY_USED");
   if(used.status!==201)return fail(503,"OH_RECEIPT_NOT_COMMITTED");
   const native=await runLocal(issue,{method:"POST",headers:req.headers,body:{}});
   if(native.status!==200||typeof native.body?.launchToken!=="string")return fail(503,"OH_NATIVE_LAUNCH_UNAVAILABLE");
   const established=await runLocal(attach,{method:"POST",headers:req.headers,body:{action:"exchange",launchToken:native.body.launchToken}});
   if(established.status!==200||established.body?.userId!==e.FARM_V2_TEST_ACTOR_ID||
      established.body?.appId!==appId||!credential.test(established.body?.sessionToken??""))
       return fail(503,"OH_NATIVE_SESSION_UNAVAILABLE");
   return res.status(200).json({sessionToken:established.body.sessionToken,userId:e.FARM_V2_TEST_ACTOR_ID});
  }catch{return fail(503,"OH_ISSUER_UNAVAILABLE");}
 };
}
export default createHandler();
