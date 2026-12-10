type Query=(sql:string,params:string[])=>Promise<{rows:Record<string,unknown>[]}>;
const member=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const routines={
 mode:"farm_v2_rewards.ordinary_chaos_inbox_mode()",
 queue:"farm_v2_rewards.queue_ordinary_chaos(text)",
 sweep:"farm_v2_rewards.sweep_ordinary_chaos_inbox(integer)",
} as const;
const validMode=(v:unknown):v is "legacy"|"inbox"|"paused"=>v==="legacy" || v==="inbox" || v==="paused";
const int=(n:unknown,max:number):n is number=>typeof n==="number" && Number.isSafeInteger(n) && n>=0 && n<=max;
function object(x:unknown) {return x && typeof x==="object" && !Array.isArray(x) ? x as Record<string,unknown>:undefined;}

export function createOrdinaryChaosMailbox(query:Query) {
 async function allowed(key:keyof typeof routines){
  const r=await query("select coalesce(has_function_privilege(current_user,to_regprocedure('"+routines[key]+"'),'EXECUTE'),false) as allowed",[]);
  return r?.rows[0]?.allowed===true;
 }
 return {
  async mode(){
   if(!await allowed("mode"))return "legacy" as const;
   const val=(await query("select farm_v2_rewards.ordinary_chaos_inbox_mode() as result",[])).rows[0]?.result;
   if(!validMode(val))throw new Error("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
   return val;
  },
  async queue(authenticatedUserId:string){
   if(!member.test(authenticatedUserId))throw new Error("AUTH_REQUIRED");
   if(!await allowed("queue"))return {status:"legacy" as const};
   const val=object((await query("select farm_v2_rewards.queue_ordinary_chaos($1) as result",[authenticatedUserId])).rows[0]?.result);
   const s=val?.status;
   if(s==="legacy" || s==="paused" || s==="ineligible" || s==="busy" || s==="unverified_identity")return {status:s};
   if(s==="inbox" && int(val?.queued,23) && int(val?.pendingInbox,Number.MAX_SAFE_INTEGER) && val.queued<=val.pendingInbox)
    return {status:s,queued:val.queued,pendingInbox:val.pendingInbox};
   throw new Error("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
  },
  async sweep(){
   if(!await allowed("sweep"))return undefined;
   const val=object((await query("select farm_v2_rewards.sweep_ordinary_chaos_inbox(5) as result",[])).rows[0]?.result);
   if((validMode(val?.status) || val?.status==="busy") && int(val?.processed,5) && int(val?.failed,5) && val.processed+val.failed<=5)
    return {status:val.status,processed:val.processed,failed:val.failed};
   throw new Error("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
  }
 };
}
