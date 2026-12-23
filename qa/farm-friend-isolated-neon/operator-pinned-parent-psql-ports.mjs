import {makeExactParentPsqlOperatorSources} from "./operator-two-role-psql-adapter.mjs";
// Existing QA two-role psql runner + exact owner-pinned read ABI. No credential
// loading, no subprocess and no player login in this module.
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keys=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const scopeKeys=["actorId","parentId","kind","dayStart"];
const fail=()=>Error("FARM_OPERATOR_PINNED_READ_UNCONFIRMED");
const same=(a,b,fields)=>!!a&&!!b&&fields.every(k=>a[k]===b[k]);
export function makePinnedParentOperatorPorts({scope,marker,expiresAt,sites,resumeParent,deriveChildId,audit,lostBegin,now=Date.now}){
 if(![marker,scope.actorId,scope.parentId].every(x=>typeof x==="string"&&id.test(x))||!["ASSIST","BORROW"].includes(scope.kind)||!Number.isSafeInteger(scope.dayStart))throw fail();
 const frozen=Object.freeze({...scope}),seen=new Map();
 let immutable=null;
 async function verifyScope(s){return same(s,frozen,scopeKeys)&&Number.isSafeInteger(expiresAt)&&now()<expiresAt&&await sites.farm.attest()===true;}
 async function sql(index){
   if(!await verifyScope(frozen)||index!==null&&(!Number.isInteger(index)||index<0||index>=512))throw fail();
   const text="SELECT row_to_json(x) FROM (select farm_v2_friend_candidate_journal_v1.read_operator_parent_child_v1('"+marker+"','"+frozen.actorId+"','"+frozen.parentId+"','"+frozen.kind+"',"+(index===null?"NULL":index)+") as out) x;";
   const raw=await sites.farm.runSql(text),row=typeof raw==="string"?JSON.parse(raw):raw;
   if(!row?.out||typeof row.out!=="object"||Array.isArray(row.out))throw fail();
   return row.out;
 }
 async function readParent(s){
   if(!same(s,frozen,scopeKeys))throw fail();
   const row=await sql(null),p=row.plan;
   if(!p||p.actorId!==frozen.actorId||p.requestId!==frozen.parentId||(p.kind??"BORROW")!==frozen.kind||p.dayStart!==frozen.dayStart||!Array.isArray(p.targets)||p.targets.length<1||p.targets.length>512||
      p.targets.some((t,i)=>!id.test(t?.targetId)||t.targetId===frozen.actorId||!id.test(t.requestId)||t.requestId!==deriveChildId(frozen.actorId,frozen.parentId,t.targetId,frozen.kind)||(i>0&&p.targets[i-1].targetId>=t.targetId)))throw fail();
   const serialized=JSON.stringify(p);
   if(immutable&&JSON.stringify(immutable)!==serialized)throw fail();
   immutable=JSON.parse(serialized);
   return row;
 }
 function expectedAt(index){
   const t=immutable?.targets[index];
   if(!t)throw fail();
   return {...frozen,targetId:t.targetId,requestId:"farm-"+frozen.kind.toLowerCase()+"-all:"+frozen.dayStart+":"+t.requestId};
 }
 async function readAt(index){
   const expected=expectedAt(index),row=await sql(index);
   if(row.index!==index)throw fail();
   if(row.status==="NOT_REGISTERED")return null;
   if(!["REGISTERED","FENCED_NO_WRITE","COMMITTED"].includes(row.status)||!same(row,expected,Object.keys(expected))||
      !id.test(row.operationId)||!id.test(row.targetOperationId)||row.operationId===row.targetOperationId||typeof row.coreSettled!=="boolean"||typeof row.held!=="boolean")throw fail();
   const prior=seen.get(row.operationId);
   if(prior!==undefined&&prior!==index)throw fail();
   seen.set(row.operationId,index);
   return row;
 }
 async function readPair(expected){
   if(!same(expected,frozen,scopeKeys))throw fail();
   if(!immutable)await readParent(frozen);
   const index=immutable.targets.findIndex(t=>t.targetId===expected.targetId);
   if(index<0||!same(expected,expectedAt(index),Object.keys(expectedAt(index))))throw fail();
   const row=await readAt(index);
   return row===null?null:Object.freeze(Object.fromEntries(keys.map(k=>[k,row[k]])));
 }
 async function authorizeOperation(op,s){
   if(!same(s,frozen,scopeKeys)||!seen.has(op))throw fail();
   const row=await readAt(seen.get(op));if(!row||row.operationId!==op)throw fail();
   return Object.freeze(Object.fromEntries(keys.map(k=>[k,row[k]])));
 }
 async function readSettledChild(pair){
   if(!same(pair,frozen,scopeKeys)||!seen.has(pair.operationId))throw fail();
   const row=await readAt(seen.get(pair.operationId));
   if(!same(row,pair,keys))throw fail();
   // Never infer a business skip from a fenced no-write row or a missing receipt.
   if(row.status!=="COMMITTED"||row.held!==true||row.receipt===null)return null;
   return {operationId:row.operationId,targetOperationId:row.targetOperationId,coreSettled:row.coreSettled,receipt:row.receipt};
 }
 async function resume(s){
   // Re-check the exact pin on DB immediately before the existing independent
   // authenticated player resume. It is never executed through operator SQL.
   await readParent(s);
   return resumeParent(frozen);
 }
 const sources=makeExactParentPsqlOperatorSources({scope:frozen,expiresAt,sites,authorizeOperation,audit,lostBegin,now});
 return {now,verifyScope,readParent,readPair,readSettledChild,resumeParent:resume,deriveChildId,sources};
}
