import type {FarmLandEntity} from './landRuntime';
import {getExchangeRate} from './canonicalEconomyData';
import {isBorrowableTarget} from './borrowRuntime';
import {isAssistableTarget} from './assistRuntime';
import {executeLockedBorrowLandTransaction} from './borrowLandTransaction';
import {executeLockedAssistLandTransaction} from './assistLandTransaction';
import {assertFriendInteractionEligible} from './friendInteractionRuntime';

function safeRows(lands: readonly FarmLandEntity[]): FarmLandEntity[] {
  // Caller passes only its locked, authoritative open/paid-qualified land rows.
  return lands.filter((land)=>['GROWING','MATURE'].includes(land.lifecycle)
    && Number.isSafeInteger(land.plantedQuantity) && land.plantedQuantity>0
    && land.maturesAt!==null && Number.isFinite(land.maturesAt))
    .filter((land,i,arr)=>arr.findIndex(p=>p.landId===land.landId)===i)
    .sort((a,b)=>a.landId-b.landId);
}
const target=(l:FarmLandEntity)=>({landId:l.landId,currentQuantity:l.plantedQuantity,maturesAt:l.maturesAt??Infinity});
function compareValue(a:FarmLandEntity,b:FarmLandEntity):number {
  const aa=getExchangeRate(a.landId), bb=getExchangeRate(b.landId);
  // Compare the exact proportional coin quote; no trade-lot floor or random pet roll.
  const left=BigInt(a.plantedQuantity)*BigInt(aa.rewardQuantity)*BigInt(bb.cropQuantity);
  const right=BigInt(b.plantedQuantity)*BigInt(bb.rewardQuantity)*BigInt(aa.cropQuantity);
  return left>right?-1:left<right?1:a.landId-b.landId;
}
export function selectOneClickBorrowLands(lands: readonly FarmLandEntity[], now: number): FarmLandEntity[] {
  const eligible=safeRows(lands).filter(l=>isBorrowableTarget(target(l),now));
  const first=[...eligible].sort(compareValue)[0];
  // Restore the original server's ascending secondary-land order for existing pet semantics.
  return first ? [first,...eligible.filter(l=>l.landId!==first.landId)] : [];
}
type Authoritative = {authoritativeDailyLimit:number};
type BorrowInput=Parameters<typeof executeLockedBorrowLandTransaction>[0] & Authoritative;
type OneAssist=Parameters<typeof executeLockedAssistLandTransaction>[0];
type AssistInput=Omit<OneAssist,'land'|'allowFirstField'> & Authoritative & {lands:readonly FarmLandEntity[]};
function requiredLimit(n: number) {
  if (!Number.isSafeInteger(n) || n<0) throw new Error('FRIEND_DAILY_LIMIT_UNVERIFIED');
}
export function executeOneClickBorrowTransaction(input:BorrowInput) {
  requiredLimit(input.authoritativeDailyLimit);
  return executeLockedBorrowLandTransaction({...input,lands:selectOneClickBorrowLands(input.lands,input.now)});
}
/**
 * Native repository callers must lock owner/helper state and all qualifying fields before
 * computing this bundle, then transactionally persist all changed fields/wallets or none.
 * Old single-field Assist retains its original 2–5 gate and static quota by default.
 */
export function executeOneClickAssistTransaction(input:AssistInput) {
  requiredLimit(input.authoritativeDailyLimit);
  const checked=assertFriendInteractionEligible({
    state:input.interactionState,kind:'ASSIST',friendUid:input.friendUid,now:input.now,
    eligibility:{mutualFriends:input.mutualFriends,targetFarmerActive:input.targetFarmerActive},
    authoritativeDailyLimit:input.authoritativeDailyLimit,
  });
  let ownerWarehouse=input.ownerWarehouse,helperWarehouse=input.helperWarehouse,interactionState=checked;
  const changedLands:FarmLandEntity[]=[];
  for (const land of safeRows(input.lands).filter(l=>isAssistableTarget(target(l),input.now,true))) {
    const r=executeLockedAssistLandTransaction({...input,land,allowFirstField:true,
      interactionState:checked,ownerWarehouse,helperWarehouse});
    if (!r.successful) continue;
    changedLands.push(r.land);
    ({ownerWarehouse,helperWarehouse,interactionState}=r);
  }
  return {interactionState,changedLands,ownerWarehouse,helperWarehouse,successful:changedLands.length>0};
}
