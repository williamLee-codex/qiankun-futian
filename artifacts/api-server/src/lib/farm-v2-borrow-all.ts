import { createHash } from "node:crypto";
import { startOfFarmDay } from "../../../qiankun-farm/src/game/v2/timeRuntime";
import { verifiedOneClickCoreRoster } from "./farm-v2-friend-one-click-roster";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export type FriendBatchKind = "BORROW"|"ASSIST";
export const friendBatchThreshold = {ASSIST:30,BORROW:50} as const;
export class FriendBatchLocked extends Error {
  constructor(readonly effectiveFriendCount:number,readonly required:number){
    super("FRIEND_BATCH_LOCKED");
  }
}
export function verifyFriendBatchUnlock(raw:unknown,actorId:string,kind:FriendBatchKind){
  const count=verifiedOneClickCoreRoster(raw,actorId).length;
  if(count<friendBatchThreshold[kind])throw new FriendBatchLocked(count,friendBatchThreshold[kind]);
  return raw;
}
const safelySkipped = new Set([
  "MUTUAL_FRIEND_REQUIRED", "TARGET_FARMER_ACTIVE", "NO_VALID_BORROW_TARGET",
  "FARM_TALISMAN_PROTECTED", "BORROW_FRIEND_COOLDOWN", "BORROW_DAILY_LIMIT",
  "NO_ASSISTABLE_CROPS", "ASSIST_FRIEND_COOLDOWN", "ASSIST_DAILY_LIMIT",
]);
type Target = Readonly<{targetId:string;requestId:string}>;
export type BorrowAllPlan = Readonly<{
  actorId:string; requestId:string; dayStart:number; kind?:FriendBatchKind; targets:readonly Target[];
}>;

export function friendBatchChildId(actorId:string, requestId:string, targetId:string,kind:FriendBatchKind): string {
  const h = createHash("sha256")
    .update(JSON.stringify([kind==="BORROW"?"farm.v2.borrow.all.v1":"farm.v2.assist.all.v1",actorId,requestId,targetId])).digest("hex");
  return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
}

function trustedDay(now:number): number {
  if (!Number.isSafeInteger(now) || now < 0 || now > 8_640_000_000_000_000) {
    throw new Error("INVALID_BORROW_ALL_PLAN");
  }
  return startOfFarmDay(now);
}

/** The future server adapter must save this roster snapshot before the first transaction. */
export function makeBorrowAllPlan(input:{
  actorId:string;requestId:string;now:number;verifiedRoster:unknown;kind?:FriendBatchKind;
}): BorrowAllPlan {
  const {actorId,requestId,now,verifiedRoster,kind="BORROW"}=input;
  if (!UUID.test(actorId)||!UUID.test(requestId)) throw new Error("INVALID_BORROW_ALL_PLAN");
  const roster=verifiedOneClickCoreRoster(verifiedRoster,actorId);
  return {
    actorId,requestId,dayStart:trustedDay(now),...kind==="ASSIST"&&{kind},
    targets:roster.map(f=>f.id).sort().map(targetId=>({
      targetId,requestId:friendBatchChildId(actorId,requestId,targetId,kind),
    })),
  };
}

export type BatchChildAction={actorId:string;targetId:string;requestId:string;expectedFarmDayStart:number};
type BatchChildReceipt={successful:boolean;landIds:readonly number[]};
export type BatchProgress={successful:number;skipped:number};
export type BorrowAllResult = {status:"complete"|"pending"|"expired";successful:number;skipped:number;pending:number;blocked?:"FRIEND_BATCH_LOCKED";effectiveFriendCount?:number;required?:number};

/**
 * Reuse the existing atomic single-friend transaction for each verified friend.
 * Mount only with a durable saved plan and a Core permit acquired per target.
 * Never build a replacement roster when replaying a saved batch.
 */
export async function runBorrowAllPlan(input:{
  actorId:string;requestId:string;savedPlan:BorrowAllPlan;now:()=>number;
  progress?:BatchProgress;hasBudget?:()=>boolean;checkpoint?:(progress:BatchProgress)=>Promise<void>; receiptOnly?:boolean;
  borrow:(action:BatchChildAction)=>Promise<BatchChildReceipt>;
  lookupReceipt?:(action:BatchChildAction)=>Promise<BatchChildReceipt|null>;
}): Promise<BorrowAllResult> {
  const {actorId,requestId,savedPlan,now,borrow}=input;
  const {targets,dayStart,kind="BORROW"}=savedPlan;
  if (!UUID.test(actorId)||!UUID.test(requestId)||savedPlan.actorId!==actorId||savedPlan.requestId!==requestId||
      (kind!=="BORROW"&&kind!=="ASSIST")||!Number.isSafeInteger(dayStart)||startOfFarmDay(dayStart)!==dayStart||
      !Array.isArray(targets)||targets.length>512||
      targets.some((t,i)=>!t||!UUID.test(t.targetId)||t.targetId===actorId||
        t.requestId!==friendBatchChildId(actorId,requestId,t.targetId,kind)||(i>0&&targets[i-1].targetId>=t.targetId))) {
    throw new Error("INVALID_BORROW_ALL_PLAN");
  }
  let {successful,skipped}=input.progress??{successful:0,skipped:0};
  if(![successful,skipped].every(n=>Number.isInteger(n)&&n>=0)||successful+skipped>targets.length)
    throw new Error("INVALID_BORROW_ALL_JOURNAL");
  const result=(status:BorrowAllResult["status"]):BorrowAllResult=>({
    status,successful,skipped,pending:targets.length-successful-skipped,
  });
  function outcome(r:BatchChildReceipt|null):keyof BatchProgress|null{
    if(r?.successful===true&&Array.isArray(r.landIds)&&r.landIds.length>=1&&r.landIds.length<=(kind==="ASSIST"?5:2)&&
       r.landIds.every(n=>Number.isInteger(n)&&n>=(kind==="ASSIST"?1:2)&&n<=5)&&new Set(r.landIds).size===r.landIds.length)return "successful";
    if(r?.successful===false&&Array.isArray(r.landIds)&&r.landIds.length===0)return "skipped";
    return null;
  }
  const childAction=(target:Target):BatchChildAction=>({actorId,...target,expectedFarmDayStart:dayStart});
  async function readSettledPrefix(incomplete: "pending"|"expired"="expired"):Promise<BorrowAllResult>{
    // Only the next resolved receipt can bridge a lost checkpoint. Never infer a
    // result from an absent/unsettled receipt, and never call a mutation here.
    for(const target of targets.slice(successful+skipped)){
      if(!input.lookupReceipt||(input.hasBudget&&!input.hasBudget()))break;
      const receipt=await input.lookupReceipt(childAction(target));
      const state=outcome(receipt);
      if(!state)break;
      if(state==="successful")successful++;else skipped++;
    }
    return result(successful+skipped===targets.length?"complete":incomplete);
  }
  // Older journals may have persisted a false business skip before the child
  // was settled. Do not start a later child based on that unproven prefix.
  if(input.lookupReceipt&&skipped>0){
    const saved={successful,skipped};
    successful=0;skipped=0;
    for(const target of targets.slice(0,saved.successful+saved.skipped)){
      if(input.hasBudget&&!input.hasBudget())return result("pending");
      try{
        const state=outcome(await input.lookupReceipt(childAction(target)));
        if(!state)return result("pending");
        if(state==="successful")successful++;else skipped++;
      }catch{return result("pending");}
    }
    if(successful!==saved.successful||skipped!==saved.skipped)return result("pending");
  }
  if(input.receiptOnly===true)return readSettledPrefix("pending");
  if(trustedDay(now())!==dayStart)return readSettledPrefix();
  for(const target of targets.slice(successful+skipped)){
    if(trustedDay(now())!==dayStart)return readSettledPrefix();
    if(input.hasBudget&&!input.hasBudget())return result("pending");
    const acknowledged={successful,skipped};
    try{
      const action=childAction(target);
      // Reconcile an already durable child before any live roster lookup. A
      // previously settled receipt survives changed eligibility; malformed or
      // unconfirmed receipts can never cause a second native economic action.
      const prior=input.lookupReceipt?await input.lookupReceipt(action):null;
      if(prior===null){
        if(trustedDay(now())!==dayStart)return readSettledPrefix();
        if(input.hasBudget&&!input.hasBudget())return result("pending");
      }
      const state=outcome(prior===null?await borrow(action):prior);
      if(state==="successful")successful++;
      else if(state==="skipped")skipped++;
      else return result("pending");
    }catch(error){
      const code=error instanceof Error?error.message:undefined;
      if(code==="BORROW_ALL_FARM_DAY_ROLLED")return readSettledPrefix();
      if(error instanceof FriendBatchLocked)return {...result("pending"),blocked:"FRIEND_BATCH_LOCKED",effectiveFriendCount:error.effectiveFriendCount,required:error.required};
      // Durable callers must receive an exact settled child receipt. A business error after registration can leave both permits OPEN.
      if(!input.lookupReceipt&&code&&safelySkipped.has(code))skipped++;
      else return result("pending");
    }
    try{
      await input.checkpoint?.({successful,skipped});
    }catch{
      // The write may have committed despite a lost acknowledgement. Stop
      // here and let the next invocation read the journal's durable prefix.
      ({successful,skipped}=acknowledged);
      return result("pending");
    }
  }
  return result("complete");
}
