import { farmAuthorityPool } from "./farm-v2-authority";
import { makeFarmFriendPairedRecovery } from "./farm-v2-friend-paired-recovery";
import { farmV2PlatformFetch } from "./farm-v2-platform-fetch";
import { farmV2PlatformConnection } from "./farm-v2-platform";

const scope="farm.friend.batch.recover", appId="qiankun-futian";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const assertion=/^Bearer [A-Za-z0-9._~-]{16,4096}$/;
const callerGrant=/^frg1\.[A-Za-z0-9_-]{43}$/;
const prefix="/api/replit/farm-v2/friends/operator-recovery/";
const reply=(status:number,body:object)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const invalid=()=>new Error("FARM_FRIEND_RECOVERY_AUTHORITY_UNAVAILABLE");
type PairPermit={userId:string;operationId:string};

export function farmFriendRecoveryOperatorEndpoint(deps={
 enabled:()=>process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1==="1",
 connection:farmV2PlatformConnection,
 fetch:farmV2PlatformFetch,
 recover:makeFarmFriendPairedRecovery,
 async lookup(operationId:string):Promise<PairPermit[]|null>{
   const {rows:[row]}=await farmAuthorityPool.query(
    "SELECT actor_id,target_id,target_operation_id FROM public.farm_v2_friend_batch_pair_v1 WHERE operation_id=$1",
    [operationId]);
   return row?[{userId:row.actor_id,operationId},{userId:row.target_id,operationId:row.target_operation_id}]:null;
 },
}){
 return async(request:Request)=>{
  if(!deps.enabled()) return reply(404,{error:"NOT_FOUND"});
  if(request.method!=="POST") return reply(405,{error:"METHOD_NOT_ALLOWED"});
  if(request.signal.aborted) return reply(409,{error:"RECOVERY_CANCELED_BEFORE_START"});
  const auth=request.headers.get("authorization")??"";
  if(!assertion.test(auth) || request.headers.has("cookie") || request.headers.has("x-replit-shared-secret"))
   return reply(401,{error:"OPERATOR_CREDENTIAL_REQUIRED"});
  if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")??""))
   return reply(400,{error:"INVALID_RECOVERY_REQUEST"});
  const raw=await request.text().catch(()=>"");
  let body:Record<string,unknown>;
  try{body=raw.length<=2048?JSON.parse(raw):null}catch{return reply(400,{error:"INVALID_RECOVERY_REQUEST"})}
  if(!body || Array.isArray(body) || Object.keys(body).sort().join()!=="evidence,operationId" ||
     typeof body.operationId!=="string" || !uuid.test(body.operationId) ||
     typeof body.evidence!=="string" || body.evidence.length===0 || body.evidence.length>300 ||
     body.evidence.trim()!==body.evidence || /[\u0000-\u001f\u007f]/.test(body.evidence))
   return reply(400,{error:"INVALID_RECOVERY_REQUEST"});
  const operationId=body.operationId,evidence=body.evidence;
  try{
   const {base,sessionSecret,sessionSecretHeader}=deps.connection();
   if(base.protocol!=="https:" || sessionSecretHeader!=="x-farm-v2-shared-secret"||!sessionSecret)
      throw invalid();
   const call=async(stage:"authorize"|"end-half",payload:object,grant?:string):Promise<Record<string,unknown>|null>=>{
     const op=await deps.fetch(new URL(prefix+stage,base),{
      method:"POST",redirect:"error",cache:"no-store",
      headers:{authorization:auth,[sessionSecretHeader]:sessionSecret,"content-type":"application/json",
        ...(grant?{"x-farm-friend-recovery-grant":grant}:{})},
      body:JSON.stringify(payload),
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)]),
     });
     if(op.status===401||op.status===403)return null;
     if(!op.ok)throw invalid();
     const value:unknown=await op.json();
     return value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : null;
   };
   // The provider may need to tombstone a Begin that never reached Core. The
   // pair comes from the pre-Begin durable Farm store, never the request body.
   const saved=await deps.lookup(operationId);
   if(request.signal.aborted)return reply(409,{error:"RECOVERY_CANCELED_BEFORE_START"});
   if(!saved)return reply(403,{error:"OPERATOR_SCOPE_DENIED"});
   const claim=await call("authorize",{operationId,permits:saved});
   const permits=claim?.permits as PairPermit[]|undefined;
   const operatorId=claim?.operatorId;
   const grant=claim?.recoveryGrant;
   if(claim?.operationId!==operationId || claim.appId!==appId || claim.scope!==scope ||
     typeof operatorId!=="string" || !uuid.test(operatorId) ||
     typeof grant!=="string" || !callerGrant.test(grant) ||
     !Array.isArray(permits)||permits.length!==2 ||
     !permits.every(x=>typeof x?.userId==="string"&&uuid.test(x.userId)&&typeof x.operationId==="string"&&uuid.test(x.operationId)) ||
     permits[0].userId===permits[1].userId || permits[0].operationId===permits[1].operationId ||
     !permits.some(x=>x.operationId===operationId) || saved.some(p=>!permits.some(x=>x.userId===p.userId&&x.operationId===p.operationId)))
     return reply(403,{error:"OPERATOR_SCOPE_DENIED"});
   if(request.signal.aborted)return reply(409,{error:"RECOVERY_CANCELED_BEFORE_START"});
   const recover=deps.recover({
     async authenticate(candidate){
       // One invocation only; no credential or claim persisted here.
       return candidate===request?{id:operatorId,appId,scope}:null;
     },
     async core(name,args){
       if(name!=="farm_v2_end_paid_operation" ||
          !permits.some(x=>x.userId===args.p_user_id&&x.operationId===args.p_operation_id))
         throw invalid();
       const result=await call("end-half",{operationId,userId:args.p_user_id,permitId:args.p_operation_id},grant);
       if(result?.settled!==true || result.operationId!==operationId ||
          result.userId!==args.p_user_id || result.permitId!==args.p_operation_id)throw invalid();
       return result;
     },
   });
   return reply(200,await recover(request,{operationId,evidence}));
  }catch{
   // A timeout or disconnect is not cancellation of an already committed fence/End.
   // Never expose endpoint response, credentials, or operation internals.
   return reply(503,{error:"RECOVERY_NOT_CONFIRMED"});
  }
 };
}
