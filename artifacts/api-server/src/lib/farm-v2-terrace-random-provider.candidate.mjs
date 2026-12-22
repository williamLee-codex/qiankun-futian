// Closed Farm adapter candidate. The approved protected peer must verify the
// original Core provider receipt, operation, actor/team/term and purpose first.
// A caller-supplied JSON receipt is never a capability.
const q={
 journal:"select farm_v2_terrace.record_random_recovery_step_v1($1,$2,$3,$4) as result",
 admit:"select farm_v2_terrace.admit_confirmed_random_pair_v1($1,$2,$3,$4) as result",
 refuse:"select farm_v2_terrace.refuse_confirmed_random_pair_v1($1,$2,$3) as result",
 release:"select farm_v2_terrace.release_refused_random_pair_v1($1,$2,$3) as result",
};
const steps=Object.freeze({existing:"core_existing",created:"core_create",refused:"core_refuse",reverted:"core_revert_created"});
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fields=["operationId","actorId","captainId","teamId","week","captainSeatedAt","requestId"];
const refusalReasons=new Set(["week_closed","captain_replaced","captain_opted_out","team_full","weekly_lane_full"]);
const deny=()=>{throw Error("TERRACE_RANDOM_FARM_PROVIDER_CLOSED")};
const result=x=>x?.rows?.[0]?.result??null;
export function makeClosedTerraceFarmProvider({enabled,readVerifiedCoreReceipt,withNativeTransaction}={}){
 return async function consume(scope,action,coreProof){
  if(enabled?.()!==true||typeof readVerifiedCoreReceipt!=="function"||typeof withNativeTransaction!=="function"||
     !["admit","refuse","release"].includes(action)||!scope||
     !["operationId","actorId","captainId","teamId","attemptId"].every(k=>id.test(scope[k]??""))||
     scope.actorId===scope.captainId||
     !/^\d{4}-\d{2}-\d{2}$/.test(scope.week??"")||!Number.isFinite(Date.parse(scope.captainSeatedAt??""))||
     !/^[A-Za-z0-9._:-]{1,120}$/.test(scope.requestId??""))deny();
  const v=await readVerifiedCoreReceipt(coreProof);
  if(enabled()!==true||v?.provider!=="core"||!fields.every(k=>v[k]===scope[k])||!id.test(v.receipt??"")||
     !Object.hasOwn(steps,v.status))deny();
  if(action==="release"? !["existing","reverted","refused"].includes(v.status): !["created","existing"].includes(v.status))deny();
  return withNativeTransaction(async query=>{
   if(enabled()!==true)deny();
   if(typeof result(await query(q.journal,[scope.operationId,steps[v.status],"core",v.receipt]))!=="string")deny();
   // Existing friends are never compensated in Core. Require the original
   // Farm-native definite refusal under this same transaction, not a supplied
   // receipt or a timeout. A replay returns the exact persisted refusal.
   if(action==="release"&&v.status==="existing"){
    const refusal=result(await query(q.refuse,[scope.operationId,scope.actorId,v.receipt]));
    const prefix="refuse:"+scope.operationId+":";
    if(refusal?.status!=="refused"||refusal.operationId!==scope.operationId||
       typeof refusal.receipt!=="string"||!refusal.receipt.startsWith(prefix)||
       !refusalReasons.has(refusal.receipt.slice(prefix.length)))return null;
    return result(await query(q.release,[scope.operationId,scope.actorId,refusal.receipt]));
   }
   const args=[scope.operationId,scope.actorId,...(action==="admit"?[scope.attemptId]:[]),v.receipt];
   return result(await query(q[action],args));
  });
 };
}
