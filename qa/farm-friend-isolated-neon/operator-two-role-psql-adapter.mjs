// Adapter for the existing two-role psql harness. It does not spawn psql,
// load credential files or connect: inject the harness's already scoped
// attest()/runSql() closures. Only the existing signed-hold End ABI is enabled.
const keys=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const Q={
 fence:"select farm_v2_friend_batch_release.fence_for_exact_end($1) as disposition",
 escrow:"select public.farm_v2_read_exact_friend_batch_begin_recovery($1) as escrow",
 lostFence:"select farm_v2_friend_batch_release.fence_lost_begin($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as fenced",
 end:"select public.farm_v2_end_friend_batch_release_child($1,$2,$3,$4,$5,$6,$7,$8) as ack",
 record:"select farm_v2_friend_batch_release.record_exact_end($1,$2,$3) as recorded",
 lostRecord:"select farm_v2_friend_batch_release.record_lost_begin_end($1,$2,$3) as recorded"
};
const refuse=()=>Error("FARM_EXACT_PSQL_OPERATOR_REFUSED");
const same=(a,b)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
const fields=args=>Object.fromEntries(keys.map((k,i)=>[k,args[i]]));
function expand(q,args){
 if(!Array.isArray(args)||!args.every(x=>typeof x==="number"?Number.isSafeInteger(x):typeof x==="string"&&/^[A-Za-z0-9:_-]+$/.test(x)))throw refuse();
 const used=new Set(),body=q.replace(/\$(\d+)/g,(_,v)=>{const i=Number(v)-1;if(i<0||i>=args.length)throw refuse();used.add(i);const a=args[i];return typeof a==="number"?String(a):"'"+a+"'"});
 if(used.size!==args.length)throw refuse();
 return "SELECT row_to_json(x) FROM ("+body+") x;";
}
/** Bind one exact parent; authorizeOperation must read a trusted, already
 * persisted pair, not an untrusted log or player-provided target. The two
 * operator roles have no general journal/roster access, so the calling loop
 * supplies that existing separately authorized read and matching scope.
 * The existing no-Begin candidate is intentionally NOT in this allowlist. */
export function makeExactParentPsqlOperatorSources({scope,expiresAt,sites,authorizeOperation,audit,lostBegin,now=Date.now}){
 let current=null,ended=false,recorded=false;
 const scopeKeys=["actorId","parentId","kind","dayStart"];
 const pairValid=p=>p&&scopeKeys.every(k=>p[k]===scope[k])&&[p.actorId,p.parentId,p.targetId,p.operationId,p.targetOperationId].every(x=>typeof x==="string"&&id.test(x))&&p.actorId!==p.targetId&&p.operationId!==p.targetOperationId&&p.requestId.startsWith("farm-"+p.kind.toLowerCase()+"-all:"+p.dayStart+":")&&id.test(p.requestId.slice(p.requestId.lastIndexOf(":")+1));
 async function verifyOperatorRuntime(){return Number.isSafeInteger(expiresAt)&&now()<expiresAt&&await sites.farm.attest()===true&&await sites.core.attest()===true;}
 async function beginExact(op){
   if(!id.test(op))throw refuse();
   const p=await authorizeOperation(op,scope);
   if(!pairValid(p)||p.operationId!==op)throw refuse();
   if(current&&!recorded&&!same(current,p))throw refuse();
   current=Object.freeze(Object.fromEntries(keys.map(k=>[k,p[k]])));ended=false;recorded=false;
 }
 async function query(site,q,args){
   if(!await verifyOperatorRuntime())throw refuse();
   if(site==="farm"&&q===Q.fence){await beginExact(args[0]);}
   else if(site==="core"&&q===Q.escrow){if(!current||args[0]!==current.operationId)throw refuse();}
   else if(site==="farm"&&q===Q.lostFence){if(!same(current,fields(args))||!hex.test(args[8])||!Number.isSafeInteger(args[9]))throw refuse();}
   else if(site==="core"&&q===Q.end){if(!same(current,fields(args)))throw refuse();}
   else if(site==="farm"&&(q===Q.record||q===Q.lostRecord)){
     if(!current||!ended||args[0]!==current.operationId||args[1]!==current.targetOperationId||!hex.test(args[2]))throw refuse();
   }else throw refuse();
   const raw=await sites[site].runSql(expand(q,args));
   const row=typeof raw==="string"?JSON.parse(raw):raw;
   if(!row||typeof row!=="object"||Array.isArray(row))throw refuse();
   if(q===Q.fence&&row.disposition&&(!same(current,row.disposition)||!["COMMITTED","NO_WRITE"].includes(row.disposition.outcome)))throw refuse();
   if(q===Q.escrow&&row.escrow&&!same(current,row.escrow))throw refuse();
   if(q===Q.end){if(!same(current,row.ack)||row.ack.settled!==true)throw refuse();ended=true;}
   if(q===Q.record||q===Q.lostRecord){if(row.recorded!==true)throw refuse();recorded=true;}
   return {rows:[row]};
 }
 return {farm:{query:(q,a)=>query("farm",q,a)},core:{query:(q,a)=>query("core",q,a)},verifyOperatorRuntime,audit,...(lostBegin?{lostBegin}:{})};
}
