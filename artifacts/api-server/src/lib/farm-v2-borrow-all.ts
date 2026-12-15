import { createHash } from "node:crypto";
import { startOfFarmDay } from "../../../qiankun-farm/src/game/v2/timeRuntime";
import { verifiedOneClickCoreRoster } from "./farm-v2-friend-one-click-roster";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const safelySkipped = new Set([
  "MUTUAL_FRIEND_REQUIRED", "TARGET_FARMER_ACTIVE", "NO_VALID_BORROW_TARGET",
  "FARM_TALISMAN_PROTECTED", "BORROW_FRIEND_COOLDOWN",
]);
type Target = Readonly<{targetId:string;requestId:string}>;
export type BorrowAllPlan = Readonly<{
  actorId:string; requestId:string; dayStart:number; targets:readonly Target[];
}>;

function child(actorId:string, requestId:string, targetId:string): string {
  const h = createHash("sha256")
    .update(JSON.stringify(["farm.v2.borrow.all.v1",actorId,requestId,targetId])).digest("hex");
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
  actorId:string;requestId:string;now:number;verifiedRoster:unknown;
}): BorrowAllPlan {
  const {actorId,requestId,now,verifiedRoster}=input;
  if (!UUID.test(actorId)||!UUID.test(requestId)) throw new Error("INVALID_BORROW_ALL_PLAN");
  const roster=verifiedOneClickCoreRoster(verifiedRoster,actorId);
  return {
    actorId,requestId,dayStart:trustedDay(now),
    targets:roster.map(f=>f.id).sort().map(targetId=>({
      targetId,requestId:child(actorId,requestId,targetId),
    })),
  };
}

export type BorrowAllResult = {status:"complete"|"pending"|"expired";successful:number;skipped:number;pending:number};

/**
 * Reuse the existing atomic single-friend transaction for each verified friend.
 * Mount only with a durable saved plan and a Core permit acquired per target.
 * Never build a replacement roster when replaying a saved batch.
 */
export async function runBorrowAllPlan(input:{
  actorId:string;requestId:string;savedPlan:BorrowAllPlan;now:()=>number;
  borrow:(input:{actorId:string;targetId:string;requestId:string;expectedFarmDayStart:number})=>Promise<{
    successful:boolean;landIds:readonly number[];
  }>;
}): Promise<BorrowAllResult> {
  const {actorId,requestId,savedPlan,now,borrow}=input;
  const {targets,dayStart}=savedPlan;
  if (!UUID.test(actorId)||!UUID.test(requestId)||savedPlan.actorId!==actorId||savedPlan.requestId!==requestId||
      !Number.isSafeInteger(dayStart)||startOfFarmDay(dayStart)!==dayStart||
      !Array.isArray(targets)||targets.length>512||
      targets.some((t,i)=>!t||!UUID.test(t.targetId)||t.targetId===actorId||
        t.requestId!==child(actorId,requestId,t.targetId)||(i>0&&targets[i-1].targetId>=t.targetId))) {
    throw new Error("INVALID_BORROW_ALL_PLAN");
  }
  let successful=0, skipped=0;
  const result=(status:BorrowAllResult["status"]):BorrowAllResult=>({
    status,successful,skipped,pending:targets.length-successful-skipped,
  });
  if (trustedDay(now())!==dayStart) return result("expired");
  for(const target of targets){
    if(trustedDay(now())!==dayStart)return result("expired");
    try{
      const r=await borrow({actorId,...target,expectedFarmDayStart:dayStart});
      if(r?.successful===true&&Array.isArray(r.landIds)&&r.landIds.length>=1&&r.landIds.length<=2&&
         r.landIds.every(n=>Number.isInteger(n)&&n>=2&&n<=5)&&new Set(r.landIds).size===r.landIds.length)successful++;
      else if(r?.successful===false&&Array.isArray(r.landIds)&&r.landIds.length===0)skipped++;
      else return result("pending");
    }catch(error){
      const code=error instanceof Error?error.message:undefined;
      if(code==="BORROW_ALL_FARM_DAY_ROLLED")return result("expired");
      if(code==="BORROW_DAILY_LIMIT"){
        skipped=targets.length-successful;
        return result("complete");
      }
      if(code&&safelySkipped.has(code))skipped++;
      else return result("pending");
    }
  }
  return result("complete");
}
