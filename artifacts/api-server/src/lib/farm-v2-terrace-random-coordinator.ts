// Closed coordinator: no owner credential, SQL execution or HTTP signer here.
// Adapters MUST return receipts read from each exact authenticated provider.
// Never treat a request body, correlation string, timeout or missing row as proof.
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=/^[A-Za-z0-9._:-]{1,120}$/;
const valid=(v:unknown):v is string=>typeof v==='string'&&uuid.test(v);
const monday=(w:string)=>/^\d{4}-\d{2}-\d{2}$/.test(w)&&Number.isFinite(Date.parse(w+'T00:00:00Z'))&&new Date(w+'T00:00:00Z').getUTCDay()===1&&new Date(w+'T00:00:00Z').toISOString().slice(0,10)===w;
export type RandomScope={actorId:string;requestId:string;week:string;attemptId:string};
export type Intent={operationId:string;actorId:string;requestId:string;week:string;teamId:string;captainId:string;captainSeatedAt:string;reserveReceipt:string;state:string};
export type KnownStep={provider:'core'|'farm';step:string;receipt:string};
export type RandomState={intent:Intent;steps:KnownStep[]};
export type ExactRandomAdapters={
 // Existing receipt lookup is actor/request scoped, independent of whether gate is still open.
 read(scope:RandomScope):Promise<RandomState|undefined>;
 // Atomic source picks the approved native roster, then reserves exact intent; never trusts browser target.
 reserve(scope:RandomScope):Promise<RandomState|undefined>;
 // Both returns require real provider operation+receipt identity. ensureFriend must attest durable Farm reserve.
 ensureFriend(intent:Intent):Promise<{status:'created'|'existing'|'refused';receipt:string}|unknown>;
 recordCore(intent:Intent,step:'core_create'|'core_existing'|'core_refuse'|'core_revert_created',receipt:string):Promise<void>;
 admit(intent:Intent,attemptId:string,coreReceipt:string):Promise<{status:'joined';operationId:string;receipt:string;teamId:string;week:string;seat:number}|unknown>;
 refuse(intent:Intent,coreReceipt:string):Promise<{status:'refused';operationId:string;receipt:string}|unknown>;
 // confirm/revert must attest exact definitive Farm receipt from protected provider.
 confirm(intent:Intent,coreReceipt:string,farmReceipt:string):Promise<{status:'confirmed';receipt:string;farmReceipt:string}|unknown>;
 revert(intent:Intent,coreReceipt:string,farmRefuse:string):Promise<{status:'reverted';receipt:string}|unknown>;
 release(intent:Intent,terminalReceipt:string):Promise<{status:'released';operationId:string;receipt:string}|unknown>;
};
export type RandomResult={status:'joined';operationId:string;receipt:string;teamId:string;week:string;seat:number}|{status:'not_available'|'unconfirmed'};
const obj=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const uncertain:RandomResult={status:'unconfirmed'};
const refusalReasons=['week_closed','captain_replaced','captain_opted_out','team_full','weekly_lane_full'];
function validState(s:RandomState,scope:RandomScope){
 const i=s.intent;
 return valid(i.operationId)&&i.actorId===scope.actorId&&i.requestId===scope.requestId&&i.week===scope.week&&valid(i.teamId)&&valid(i.captainId)&&i.captainId!==i.actorId&&Number.isFinite(Date.parse(i.captainSeatedAt))&&i.reserveReceipt==='reserve:'+i.operationId&&Array.isArray(s.steps)&&s.steps.every(x=>x&&["core","farm"].includes(x.provider)&&typeof x.receipt==="string"&&key.test(x.receipt))&&new Set(s.steps.map(x=>x.step)).size===s.steps.length&&step(s,"farm_reserve","farm")===i.reserveReceipt&&["farm_reserved","core_existing","core_created","release_required","compensation_required","core_reverted","completed","released"].includes(i.state);
}
function step(s:RandomState,name:string,provider:'core'|'farm'){return s.steps.find(x=>x.step===name&&x.provider===provider)?.receipt}
function exactRefuse(v:unknown,op:string):v is {status:'refused';operationId:string;receipt:string}{return obj(v)&&v.status==='refused'&&v.operationId===op&&typeof v.receipt==='string'&&refusalReasons.some(x=>v.receipt==='refuse:'+op+':'+x);}
function exactJoined(v:unknown,i:Intent):v is Extract<RandomResult,{status:'joined'}>{return obj(v)&&v.status==='joined'&&v.operationId===i.operationId&&v.receipt==='admit:'+i.operationId&&v.teamId===i.teamId&&v.week===i.week&&typeof v.seat==='number'&&Number.isInteger(v.seat)&&v.seat>=1&&v.seat<=50;}
/** On interruption the same request goes through exact journal replay, not a fresh selection. */
export async function runNativeRandomCoordinator(scope:RandomScope,deps:ExactRandomAdapters):Promise<RandomResult>{
 if(!valid(scope.actorId)||!valid(scope.attemptId)||!key.test(scope.requestId)||!monday(scope.week))return uncertain;
 try{
  let s=await deps.read(scope);
  if(!s){s=await deps.reserve(scope);if(!s)return uncertain;}
  if(!validState(s,scope))return uncertain;
  const i=s.intent,op=i.operationId;
  let coreCreated=step(s,'core_create','core'),coreExisting=step(s,'core_existing','core'),coreRefuse=step(s,'core_refuse','core'),farmRefuse=step(s,'farm_refuse_admit','farm'),reverted=step(s,'core_revert_created','core');
  if([coreCreated,coreExisting,coreRefuse].filter(Boolean).length>1)return uncertain;
  // Old operation cannot be considered terminal solely from a status string.
  if(i.state==='released'&&step(s,'farm_release','farm')!=='release:'+op)return uncertain;
  if(step(s,'farm_release','farm')==='release:'+op){const validFarmRefuse=refusalReasons.some(x=>farmRefuse==='refuse:'+op+':'+x);if(i.state!=='released'||step(s,'farm_admit','farm')||!(valid(coreRefuse)||(valid(coreExisting)&&validFarmRefuse)||(valid(coreCreated)&&validFarmRefuse&&valid(reverted))))return uncertain;return {status:'not_available'};}
  if(!coreCreated&&!coreExisting&&!coreRefuse){
   const r=await deps.ensureFriend(i);
   if(!obj(r)||!valid(r.receipt)||!['created','existing','refused'].includes(String(r.status)))return uncertain;
   const st=r.status==='created'?'core_create':r.status==='existing'?'core_existing':'core_refuse';
   await deps.recordCore(i,st,r.receipt);
   if(st==='core_create')coreCreated=r.receipt;else if(st==='core_existing')coreExisting=r.receipt;else coreRefuse=r.receipt;
  }
  const core=coreCreated??coreExisting;
  if(coreRefuse){if(!valid(coreRefuse))return uncertain;const r=await deps.release(i,coreRefuse);return obj(r)&&r.status==='released'&&r.operationId===op&&r.receipt==='release:'+op?{status:'not_available'}:uncertain;}
  if(!valid(core))return uncertain;
  if(!farmRefuse){
   const a=await deps.admit(i,scope.attemptId,core);
   if(exactJoined(a,i)){
    const c=await deps.confirm(i,core,a.receipt);
    // No UI success until both durable providers agree.
    return obj(c)&&c.status==='confirmed'&&c.receipt===core&&c.farmReceipt===a.receipt?a:uncertain;
   }
   // The Farm owner-only refusal function rechecks exact native locks itself.
   // Never infer refusal solely from an admission response or exception.
   if(!obj(a)||a.status!=='unconfirmed')return uncertain;
   const f=await deps.refuse(i,core);if(!exactRefuse(f,op))return uncertain;farmRefuse=f.receipt;
  }
  if(!refusalReasons.some(x=>farmRefuse==='refuse:'+op+':'+x))return uncertain;
  let terminal=farmRefuse;
  if(coreCreated){
   if(!reverted){const r=await deps.revert(i,core,farmRefuse);if(!obj(r)||r.status!=='reverted'||!valid(r.receipt))return uncertain;reverted=r.receipt;await deps.recordCore(i,'core_revert_created',reverted);}
   if(!valid(reverted))return uncertain;terminal=reverted;
  }
  const r=await deps.release(i,terminal);
  return obj(r)&&r.status==='released'&&r.operationId===op&&r.receipt==='release:'+op?{status:'not_available'}:uncertain;
 }catch{return uncertain;}
}
