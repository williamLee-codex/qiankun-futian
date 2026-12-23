// Local operator orchestration only. No credentials, DB access or HTTP implementation
// here. Ports must be pre-attested existing operator/QA journal and player-session
// adapters, scoped to one already persisted parent. Never mount as an API.
import {recoverProductionFriendPair} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keys=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const same=(a,b,fields)=>!!a&&fields.every(k=>a[k]===b[k]);
const validReceipt=(r,kind)=>r?.oneClick===true&&typeof r.successful==="boolean"&&Array.isArray(r.landIds)&&r.successful===(r.landIds.length>0)&&r.landIds.length<=(kind==="ASSIST"?5:2)&&new Set(r.landIds).size===r.landIds.length&&r.landIds.every(n=>Number.isInteger(n)&&n>=(kind==="ASSIST"?1:2)&&n<=5);
const equalReceipt=(a,b)=>a.successful===b.successful&&JSON.stringify([...a.landIds].sort())===JSON.stringify([...b.landIds].sort());
const frozen=(x)=>Object.freeze({...x});
const refuse=()=>Error("FARM_EXACT_OPERATOR_PARENT_PENDING");
const farmDay=n=>Math.floor((n+10800000)/86400000)*86400000-10800000;

function exactOperatorSources(sources,pair){
 function samePair(row){if(row&&!same(row,pair,keys))throw refuse();}
 return {...sources,
   farm:{query:async(sql,args)=>{
     if(sql.includes("fence_for_exact_end")&&args[0]===pair.operationId){
       const reply=await sources.farm.query(sql,args);
       samePair(reply?.rows?.[0]?.disposition);
       return reply;
     }
     if(sql.includes("fence_lost_begin")&&same(Object.fromEntries(keys.map((k,i)=>[k,args[i]])),pair,keys))return sources.farm.query(sql,args);
     if((sql.includes("record_exact_end")||sql.includes("record_lost_begin_end"))&&args[0]===pair.operationId&&args[1]===pair.targetOperationId)return sources.farm.query(sql,args);
     throw refuse();
   }},
   core:{query:async(sql,args)=>{
     if(sql.includes("read_exact_friend_batch_begin_recovery")&&args[0]===pair.operationId){
       const reply=await sources.core.query(sql,args);
       samePair(reply?.rows?.[0]?.escrow);
       return reply;
     }
     if(sql.includes("end_friend_batch_release_child")&&same(Object.fromEntries(keys.map((k,i)=>[k,args[i]])),pair,keys))return sources.core.query(sql,args);
     throw refuse();
   }}
 };
}

/** A 30-minute window may be shorter than this work; returns pending on every
 * uncertain condition. readParent/readPair/readSettledChild must be independent
 * authoritative reads (not UI progress); resumeParent is existing authenticated
 * parent resume and must not create a replacement parent. The patched batch
 * handler cannot advance before each exact child settles. */
export async function runExactQaParentOperatorLoop(input,ports){
 const {actorId,parentId,kind,dayStart,expiresAt,operator,evidence}=input;
 const now=ports.now??Date.now;
 const scope=frozen({actorId,parentId,kind,dayStart});
 let successful=0,skipped=0,total=0;
 const result=(status)=>({status,actorId,parentId,kind,successful,skipped,pending:Math.max(0,total-successful-skipped)});
 async function live(){
   const at=now(); return Number.isSafeInteger(expiresAt)&&at<expiresAt&&farmDay(at)===dayStart&&await ports.verifyScope(scope)===true&&await ports.sources.verifyOperatorRuntime()===true;
 }
 try{
   if(![actorId,parentId].every(v=>typeof v==="string"&&UUID.test(v))||!["ASSIST","BORROW"].includes(kind)||!Number.isSafeInteger(dayStart)||typeof operator!=="string"||!operator.trim()||typeof evidence!=="string"||!evidence.trim()||expiresAt-now()>1800000||!await live())return result("pending");
   const initial=await ports.readParent(scope),plan=initial?.plan;
   if(!plan||plan.actorId!==actorId||plan.requestId!==parentId||(plan.kind??"BORROW")!==kind||plan.dayStart!==dayStart||!Array.isArray(plan.targets)||plan.targets.length<1||plan.targets.length>512)throw refuse();
   total=plan.targets.length;
   if(plan.targets.some((t,i)=>!t||!UUID.test(t.targetId)||t.targetId===actorId||!UUID.test(t.requestId)||t.requestId!==ports.deriveChildId(actorId,parentId,t.targetId,kind)||(i>0&&plan.targets[i-1].targetId>=t.targetId)))throw refuse();
   for(const t of plan.targets){
     if(!await live())return result("pending");
     const expected=frozen({...scope,targetId:t.targetId,requestId:"farm-"+kind.toLowerCase()+"-all:"+dayStart+":"+t.requestId});
     let pair=await ports.readPair(expected);
     if(pair===null){
       // Start/resume the one already-persisted parent once; the actual native
       // binder decides the next child. A missing result is never retried here.
       if(!await live())return result("pending");
       await ports.resumeParent(scope);
       if(!await live())return result("pending");
       pair=await ports.readPair(expected);
     }
     if(!same(pair,expected,Object.keys(expected))||!UUID.test(pair.operationId)||!UUID.test(pair.targetOperationId)||pair.operationId===pair.targetOperationId)throw refuse();
     pair=frozen(Object.fromEntries(keys.map(k=>[k,pair[k]])));
     let saved=await ports.readSettledChild(pair);
     const confirmed=row=>row?.coreSettled===true&&row.operationId===pair.operationId&&row.targetOperationId===pair.targetOperationId&&validReceipt(row.receipt,kind);
     if(!confirmed(saved)){
       // Independent operator authority, exact signed hold. No automatic
       // conversion of NO_WRITE/tombstones to a successful business skip.
       if(!await live())return result("pending");
       const completion=await recoverProductionFriendPair({operationId:pair.operationId,caseId:"friend-parent:"+parentId+":"+pair.operationId,operator,evidence},exactOperatorSources(ports.sources,pair));
       if(completion.settled!==true||completion.outcome!=="COMMITTED"||!validReceipt(completion.receipt,kind))throw refuse();
       if(!await live())return result("pending");
       saved=await ports.readSettledChild(pair);
       if(!confirmed(saved)||!equalReceipt(saved.receipt,completion.receipt))throw refuse();
     }
     if(saved.receipt.successful)successful++;else skipped++;
   }
   // Parent seal is written by the existing journaled endpoint only after all
   // children have been independently confirmed. Do not synthesize a receipt.
   if(!await live())return result("pending");
   let final=await ports.readParent(scope);
   if(!final?.receipt){
     await ports.resumeParent(scope);
     if(!await live())return result("pending");
     final=await ports.readParent(scope);
   }
   if(final?.plan?.requestId!==parentId||final.plan.actorId!==actorId||final.plan.dayStart!==dayStart||(final.plan.kind??"BORROW")!==kind||
      final?.receipt?.status!=="complete"||final.receipt.successful!==successful||final.receipt.skipped!==skipped||final.receipt.pending!==0)throw refuse();
   return result("complete");
 }catch{return result("pending");}
}
