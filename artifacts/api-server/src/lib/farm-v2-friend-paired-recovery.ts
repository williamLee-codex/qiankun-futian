import { farmAuthorityPool, farmAuthorityLockKey } from "./farm-v2-authority";
import { friendBatchChildId } from "./farm-v2-borrow-all";
import { fenceFarmAuthorization, type CoreOperatorRpc } from "./farm-v2-reconciliation";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const refuse=()=>new Error("FARM_FRIEND_RECOVERY_EVIDENCE_REQUIRED");
type Operator={id:string; appId:string; scope:string};
const safe=(x:unknown,max:number):x is string=>typeof x==="string" && x.trim()===x && x.length>0 && x.length<=max && !/[\u0000-\u001f\u007f]/.test(x);
function exactReceipt(row:any,kind:"ASSIST"|"BORROW",target:string){
 if(!row)return "no-write" as const;
 const x=row.response, ids=x?.landIds;
 if(row.action!==`FRIEND:${kind}:${target}:AUTO` || row.transaction_state!=="COMPLETED" ||
    x?.oneClick!==true || typeof x.successful!=="boolean" || !Array.isArray(ids) ||
    ids.some((n:unknown)=>typeof n!=="number"||!Number.isInteger(n)||n<(kind==="ASSIST"?1:2)||n>5) ||
    ids.length!==new Set(ids).size || (x.successful?(ids.length<1||ids.length>(kind==="ASSIST"?5:2)):ids.length!==0))
   throw refuse();
 return "replay" as const;
}

/** Private operator bridge only. No cron, public route, or activity-age release. */
export function makeFarmFriendPairedRecovery(deps:{
 authenticate: (request:Request)=>Promise<Operator|null>;
 core:CoreOperatorRpc;
 // Internal dependency, never parsed from request data. Candidate glue
 // supplies one verified capability for the exact named operator and invocation.
 authorizeCandidateInvocation?: (request:Request, operationId:string, operator:Readonly<Operator>)=>boolean|Promise<boolean>;
}) {
 return async (request:Request,input:{operationId:string;evidence:string})=>{
  const releaseEnabled=process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1==="1";
  const authorizeCandidate=deps.authorizeCandidateInvocation;
  if((authorizeCandidate?releaseEnabled:!releaseEnabled) || request.method!=="POST" ||
      !uuid.test(input.operationId)||!safe(input.evidence,300)) throw refuse();
  const operator=await deps.authenticate(request);
  if(!operator || operator.appId!=="qiankun-futian" || operator.scope!=="farm.friend.batch.recover" || !safe(operator.id,120))
    throw refuse();
  if(authorizeCandidate && !await authorizeCandidate(request,input.operationId,operator))throw refuse();
  const c=await farmAuthorityPool.connect();
  let pair, parts:{user:string;permit:string}[], outcome:"no-write"|"replay";
  try{
   await c.query("BEGIN");
   const read=()=>c.query("SELECT * FROM public.farm_v2_friend_batch_pair_v1 WHERE operation_id=$1",[input.operationId]);
   const {rows:[ref]}=await read();
   if(!ref || ref.operation_id!==input.operationId || ![ref.actor_id,ref.target_id,ref.target_operation_id,ref.parent_id].every(v=>typeof v==="string"&&uuid.test(v)) ||
      ref.actor_id===ref.target_id || ref.target_operation_id===input.operationId ||
      (ref.kind!=="ASSIST"&&ref.kind!=="BORROW")) throw refuse();
   const day=Number(ref.day_start);
   if(!Number.isSafeInteger(day)||day<0 ||
       ref.request_id!==`farm-${ref.kind.toLowerCase()}-all:${day}:${friendBatchChildId(ref.actor_id,ref.parent_id,ref.target_id,ref.kind)}`)
      throw refuse();
   pair=ref;
   parts=[{user:ref.actor_id,permit:input.operationId},{user:ref.target_id,permit:ref.target_operation_id}].sort((a,b)=>a.user.localeCompare(b.user));
   for(const p of parts)await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[farmAuthorityLockKey(p.user)]);
   const {rows:attempts}=await c.query(
     "SELECT id,user_id,request_id,action,state,core_settled_at FROM public.farm_v2_authorization_attempt WHERE id=ANY($1::uuid[]) ORDER BY user_id FOR UPDATE",
     [parts.map(p=>p.permit)]);
   if(attempts.length!==2 || attempts.some((r,i)=>r.id!==parts[i].permit || r.user_id!==parts[i].user ||
       r.request_id!==ref.request_id || r.action!=="FRIEND:"+ref.kind || !["OPEN","SETTLED","FENCED"].includes(r.state) ||
       (r.state==="OPEN" && r.core_settled_at))) throw refuse();
   await c.query(
     "UPDATE public.farm_v2_authorization_attempt SET state='FENCED',settled_at=coalesce(settled_at,now()) WHERE id=ANY($1::uuid[]) AND core_settled_at IS NULL",
     [parts.map(p=>p.permit)]);
   const {rows:[mutation]}=await c.query(
     "SELECT action,transaction_state,response FROM public.farm_v2_mutation WHERE user_id=$1 AND request_id=$2",
     [ref.actor_id,ref.request_id]);
   outcome=exactReceipt(mutation,ref.kind,ref.target_id);
   // Do not even attempt remote End on an ambiguous COMMIT. Re-open local state on retry.
   await c.query("COMMIT");
  }catch(error){
   await c.query("ROLLBACK").catch(()=>{});
   throw error;
  }finally{c.release(true);}

  for(const p of parts){
   const {rows:[row]}=await farmAuthorityPool.query(
     "SELECT state,core_settled_at FROM public.farm_v2_authorization_attempt WHERE id=$1 AND user_id=$2 AND request_id=$3 AND action=$4",
     [p.permit,p.user,pair.request_id,"FRIEND:"+pair.kind]);
   if(!row||!["SETTLED","FENCED"].includes(row.state))throw refuse();
   if(row.core_settled_at)continue;
   await fenceFarmAuthorization({userId:p.user,operationId:p.permit,requestId:pair.request_id,
      caseId:"friend-batch-v1:"+p.permit,actor:operator.id,evidence:input.evidence,apply:true},
     async(name,args)=>{
       if(name!=="farm_v2_end_paid_operation"||args.p_user_id!==p.user||args.p_operation_id!==p.permit)throw refuse();
       return deps.core(name,args);
     });
  }
  const {rows:[done]}=await farmAuthorityPool.query(
    "SELECT count(*)::int AS n FROM public.farm_v2_authorization_attempt WHERE id=ANY($1::uuid[]) AND core_settled_at IS NOT NULL",
    [parts.map(p=>p.permit)]);
  if(done?.n!==2)throw refuse();
  return {state:"settled" as const,outcome};
 };
}
