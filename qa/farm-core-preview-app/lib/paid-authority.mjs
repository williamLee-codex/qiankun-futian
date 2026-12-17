import {createHandler as makeIdentity} from "../api/replit/farm-v2/identity.mjs";
const origin="https://jfedyxmfnhghwvszsycg.supabase.co";
const project="prj_0hL06cdlv0cUn60xaEjjWDinuEw0";
const branch="xiaowei/farm-v2-core-paid-authority-20261216";
const ohBranch="xiaowei/farm-v2-oh-fixed664-custom-core-20261217";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const opaque=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const uint=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=2147483647;
function qualifier(value) {
 if(typeof value==="string" && /^\d{1,10}$/.test(value))value=Number(value);
 if(!uint(value)) throw Error("INVALID_FARM_PAID_AUTHORIZATION");
 return value;
}
async function identityFor(env,request,fetcher,cleanup) {
 let result;
 const capture={setHeader(){},status(status){return {json(body){result={status,body};}}}};
 // End can close an existing permit during a rollback without reopening entry.
 await makeIdentity(cleanup?{...env,FARM_V2_ENTRY_ENABLED:"1"}:env,fetcher)({
  method:"POST",headers:request.headers,body:{launchToken:request.body.launchToken,farmV2:true},
 },capture);
 return result;
}
export function makePaidHandler(kind,env,fetcher=globalThis.fetch) {
 return async (req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  const fail=(status,error)=>res.status(status).json({error});
  if(env.VERCEL_ENV!=="preview"||env.VERCEL_PROJECT_ID!==project||(env.VERCEL_GIT_COMMIT_REF!==branch&&(env.VERCEL_GIT_COMMIT_REF!==ohBranch||env.FARM_V2_OH_RUNTIME_BOUND!=="1")))return fail(404,"NOT_FOUND");
  if(req.method!=="POST")return fail(405,"METHOD_NOT_ALLOWED");
  const b=req.body;
  const authority=kind==="authorization";
  if(!b||typeof b!=="object"||Array.isArray(b)||!opaque.test(typeof b.launchToken==="string"?b.launchToken:"")||
    Object.keys(b).some(k=>!(authority?["launchToken","operationId","requestId","action","phase"]:["launchToken"]).includes(k))||
    (authority&&(!uuid.test(typeof b.operationId==="string"?b.operationId:"")||
      typeof b.requestId!=="string"||!/^[A-Za-z0-9._:-]{1,120}$/.test(b.requestId)||
      typeof b.action!=="string"||b.action.length<1||b.action.length>250||!["begin","end"].includes(b.phase))))
    return fail(400,"INVALID_FARM_PAID_AUTHORIZATION");
  const cleanup=authority&&b.phase==="end";
  if(!cleanup&&env.FARM_V2_ENTRY_ENABLED!=="1")return fail(503,"FARM_V2_ENTRY_DISABLED");
  if(!uuid.test(env.FARM_V2_TEST_ACTOR_ID??""))return fail(503,"TEST_ACTOR_NOT_CONFIGURED");
  try {
   const identity=await identityFor(env,req,fetcher,cleanup);
   if(identity.status!==200)return res.status(identity.status).json(identity.body);
   if(identity.body.userId!==env.FARM_V2_TEST_ACTOR_ID||identity.body.appId!=="qiankun-futian")
    return fail(403,"TEST_ACTOR_NOT_ALLOWED");
   const key=env.SUPABASE_SERVICE_ROLE_KEY;
   const headers={apikey:key,accept:"application/json","content-type":"application/json","content-profile":"public"};
   if(!key.startsWith("sb_secret_"))headers.authorization="Bearer "+key;
   const uid=identity.body.userId;
   const name=authority?(cleanup?"farm_v2_end_paid_operation":"farm_v2_begin_paid_operation"):"farm_v2_effective_paid_crystals";
   const payload=!authority?{p_core_user_id:uid}:cleanup?{p_user_id:uid,p_operation_id:b.operationId}:
    {p_user_id:uid,p_operation_id:b.operationId,p_request_id:b.requestId,p_action:b.action};
   const upstream=await fetcher(origin+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(payload),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000)});
   if(!upstream.ok)throw Error("upstream");
   if(cleanup)return res.status(200).json({settled:true});
   const v=await upstream.json();
   if(!authority)return res.status(200).json({effectivePaidCrystals:qualifier(v)});
   if(v?.operationId!==b.operationId)throw Error("operation_mismatch");
   return res.status(200).json({operationId:b.operationId,effectivePaidCrystals:qualifier(v.effectivePaidCrystals)});
  }catch{return fail(503,authority?"FARM_PAID_AUTHORITY_UNAVAILABLE":"PAID_VALUE_QUALIFICATION_UNAVAILABLE");}
 };
}
