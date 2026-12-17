import {createHandler as identity} from "./identity.mjs";
import {fixtureRuntime} from "../../../lib/preview-fixture-gate.mjs";
const origin="https://jfedyxmfnhghwvszsycg.supabase.co";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function createHandler(env,fetcher=fetch){
 return async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  const reject=(n,error)=>res.status(n).json({error});
  let b=req.body;
  if(Buffer.isBuffer(b)) b=b.toString("utf8");
  if(typeof b==="string"){try{b=b.length<=2048?JSON.parse(b):null}catch{b=null}}
  if(!b||typeof b!=="object"||Object.keys(b).some(k=>!["launchToken","targetId"].includes(k))||typeof b.launchToken!=="string"||(b.targetId!==undefined&&(typeof b.targetId!=="string"||!uuid.test(b.targetId)))) return reject(400,"INVALID_FRIEND_REQUEST");
  let status,actor;
  await identity(env,fetcher)({method:req.method,headers:req.headers,body:{launchToken:b.launchToken}},{setHeader(){},status(n){status=n;return this},json(data){actor=data}});
  if(status!==200) return res.status(status).json(actor);
  if(actor?.userId?.toLowerCase()!==env.FARM_V2_TEST_ACTOR_ID?.toLowerCase()||!uuid.test(actor?.userId??"")) return reject(403,"FRIEND_NOT_ALLOWED");
  try{
    const key=env.SUPABASE_SERVICE_ROLE_KEY,headers={apikey:key,"content-type":"application/json","accept-profile":"public"};
    if(!key.startsWith("sb_secret_"))headers.authorization="Bearer "+key;
    const r=await fetcher(origin+"/rest/v1/rpc/farm_v2_read_friend_access",{method:"POST",headers,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(3500),body:JSON.stringify({p_owner_id:actor.userId,p_target_id:b.targetId??null})});
    if(!r.ok)throw Error("upstream");
    const d=await r.json();
    if(d?.allowed===false)return reject(403,"FRIEND_NOT_ALLOWED");
    if(b.targetId){
      if(d?.allowed!==true||!Number.isSafeInteger(d.targetPaidCrystals)||d.targetPaidCrystals<0)throw Error("target");
      return res.status(200).json({allowed:true,targetPaidCrystals:d.targetPaidCrystals});
    }
    if(!Array.isArray(d?.friends))throw Error("roster");
    const ids=d.friends.map(row=>{if(typeof row?.id!=="string"||!uuid.test(row.id)||row.id.toLowerCase()===actor.userId.toLowerCase())throw Error("id");return row.id.toLowerCase()});
    if(new Set(ids).size!==ids.length)throw Error("duplicates");
    return res.status(200).json({friends:ids.map(id=>({id}))});
  }catch{return reject(503,"FRIEND_AUTHORITY_UNAVAILABLE")}
 };
}
export default function handler(req,res){
 const env=fixtureRuntime(req,process.env);
 if(!env||env.FARM_V2_OH_RUNTIME_BOUND!=="1"){res.setHeader("Cache-Control","private, no-store");return res.status(404).json({error:"NOT_FOUND"})}
 return createHandler(env)(req,res);
}
