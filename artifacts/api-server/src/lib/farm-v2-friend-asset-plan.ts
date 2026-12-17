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
