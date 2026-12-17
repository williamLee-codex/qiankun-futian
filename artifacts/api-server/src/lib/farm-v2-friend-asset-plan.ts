import { farmV2LandRowToEntity } from "./farm-v2-mappers";
import { decodeFarmPetState } from "./farm-v2-json-codecs";
import { reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { getActiveFarmPetEffects } from "../../../qiankun-farm/src/game/v2/petEffectsRuntime";
import { executeLockedBorrowLandTransaction } from "../../../qiankun-farm/src/game/v2/borrowLandTransaction";
import { executeLockedAssistLandTransaction } from "../../../qiankun-farm/src/game/v2/assistLandTransaction";
import { executeOneClickBorrowTransaction, executeOneClickAssistTransaction } from "../../../qiankun-farm/src/game/v2/friendOneClickTransaction";
import type { createFriendInteractionState } from "../../../qiankun-farm/src/game/v2/friendInteractionRuntime";
import type { WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";

/** Evaluate the established transaction on already locked, authorized data.
 * Persistence and all authority decisions are left to the caller. */
export function calculateFriendAssets(input:{
  kind:"BORROW"|"ASSIST"; targetId:string; oneClick:boolean; landId:number;
  rows:readonly Parameters<typeof farmV2LandRowToEntity>[0][];
  now:number; actorQualification:number; targetQualification:number;
  actorPetState:unknown; targetPetState:unknown; dailyLimit:number|undefined;
  targetFarmerActive:boolean; actorWarehouse:WorkshopWarehouse; ownerWarehouse:WorkshopWarehouse;
  ownerFirstFarmEnteredAt:Date|null; interactionState:ReturnType<typeof createFriendInteractionState>;
  revisedSpiritRules:boolean; random:()=>number;
}){
  const {oneClick,landId,rows,now,actorWarehouse,ownerWarehouse,interactionState,targetFarmerActive,dailyLimit}=input;
  const targetRow=rows.find((r)=>r.landId===landId);
  if (!oneClick && !targetRow) throw new Error("FARM_LAND_NOT_FOUND");
  const eligible = (id: number) =>
    id >= (oneClick && input.kind === "ASSIST" ? 1 : 2) &&
    id <= 5 &&
    (id < 4 || input.targetQualification >= (id === 4 ? 100 : 300));
  const lands = rows
    .filter(
      (r) =>
        eligible(r.landId) &&
        r.accessActive &&
        ["GROWING", "MATURE"].includes(r.lifecycle),
    )
    .map(farmV2LandRowToEntity);
  const main = lands.find((l) => l.landId === landId);
  if (!oneClick && !main) throw new Error("FRIEND_LAND_NOT_ALLOWED");
  let actorNext: WorkshopWarehouse,
    ownerNext = ownerWarehouse,
    nextInteractions,
    changedLands,
    successful: boolean;
  let spiritBorrowDoubled: true | undefined;
  if (input.kind === "BORROW") {
    const emptyPet = {
      owned: new Set<never>(),
      activePetId: null,
      activeUntil: null,
    };
    const actorPets = reconcileMilestonePets({
      state: Array.isArray((input.actorPetState as { owned?: unknown }).owned)
        ? decodeFarmPetState(input.actorPetState)
        : emptyPet,
      effectivePaidCrystals: input.actorQualification,
      now,
    });
    const targetPets = reconcileMilestonePets({
      state: Array.isArray((input.targetPetState as { owned?: unknown }).owned)
        ? decodeFarmPetState(input.targetPetState)
        : emptyPet,
      effectivePaidCrystals: input.targetQualification,
      now,
    });
    const a = getActiveFarmPetEffects(actorPets, now),
      t = getActiveFarmPetEffects(targetPets, now);
    const borrow = {
      interactionState,
      friendUid: input.targetId,
      now,
      mutualFriends: true,
      targetFarmerActive,
      lands,
      pets: {
        tingActive: a.tingSecondField,
        qilinActive: t.qilinBlock,
        suanniActive: t.suanniProtection,
        ...(input.revisedSpiritRules
          ? { rules: "revised" as const, tingDoubleEligible: a.tingSecondField }
          : {}),
      },
      rng: { next: input.random },
      borrowerWarehouse: actorWarehouse,
    };
    const result = oneClick ? executeOneClickBorrowTransaction({...borrow,authoritativeDailyLimit:dailyLimit!})
      : executeLockedBorrowLandTransaction({...borrow,lands:[main!,...lands.filter(l=>l.landId!==main!.landId)]});
    actorNext = result.borrowerWarehouse;
    spiritBorrowDoubled = result.spiritBorrowDoubled;
    nextInteractions = result.interactionState;
    changedLands = oneClick ? result.lands.filter(l=>lands.find(p=>p.landId===l.landId)?.plantedQuantity!==l.plantedQuantity) : result.lands;
    successful = result.successful;
  } else {
    if (!input.ownerFirstFarmEnteredAt)
      throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
    const assist = {
      interactionState,
      friendUid: input.targetId,
      now,
      mutualFriends: true,
      targetFarmerActive,
      ownerWarehouse,
      helperWarehouse: actorWarehouse,
      ownerFirstFarmEnteredAt: input.ownerFirstFarmEnteredAt.getTime(),
    };
    const result = oneClick ? executeOneClickAssistTransaction({...assist,lands,authoritativeDailyLimit:dailyLimit!})
      : executeLockedAssistLandTransaction({...assist,land:main!});
    actorNext = result.helperWarehouse;
    ownerNext = result.ownerWarehouse;
    nextInteractions = result.interactionState;
    changedLands = "changedLands" in result ? result.changedLands : [result.land];
    successful = result.successful;
  }
  return {actorNext,ownerNext,nextInteractions,changedLands,successful,spiritBorrowDoubled};
}

/** No player JSON snapshot crosses the write boundary. Only the changes
 * computed by the native engine and the original locked versions are sent. */
export function createFriendAssetPatch(
  plan:ReturnType<typeof calculateFriendAssets>,
  input:Pick<Parameters<typeof calculateFriendAssets>[0],"rows"|"actorWarehouse"|"ownerWarehouse"|"kind"|"targetId"|"oneClick">,
){
  const invalid=()=>{throw new Error("FARM_FRIEND_QA_ASSET_PLAN_INVALID");};
  if(!input.oneClick || plan.successful!==(plan.changedLands.length>0) ||
     plan.changedLands.length>(input.kind==="ASSIST"?5:2))invalid();
  const seen=new Set<number>();
  const lands=plan.changedLands.map(land=>{
    const id=land.landId;
    const [row,...duplicated]=input.rows.filter(r=>r.landId===id);
    if(!row || duplicated.length || row.userId!==input.targetId ||
       seen.has(id) || id<(input.kind==="ASSIST"?1:2) || id>5)invalid();
    seen.add(id);
    const credit=(plan.actorNext.crops[id]??0)-(input.actorWarehouse.crops[id]??0);
    const ownerCredit=(plan.ownerNext.crops[id]??0)-(input.ownerWarehouse.crops[id]??0);
    if(![row.version,land.plantedQuantity,credit,ownerCredit].every(Number.isSafeInteger) ||
       row.version<0||land.plantedQuantity<0||land.plantedQuantity>=row.plantedQuantity||
       credit<1||ownerCredit<0||
       (input.kind==="BORROW"&&ownerCredit!==0)||
       (input.kind==="ASSIST"&&(land.plantedQuantity!==0||land.lifecycle!=="EMPTY")))invalid();
    return {id,version:row.version,remaining:land.plantedQuantity,credit,ownerCredit};
  });
  return {lands,interaction:plan.nextInteractions};
}
