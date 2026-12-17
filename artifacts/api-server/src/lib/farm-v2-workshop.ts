import { planApprovedSpiritSynthesis } from "./farm-v2-qilin-synthesis";
import { localCoinsEnabled, localCoinTransaction } from "./farm-v2-local-coins";
import { planExpandedLinlangPurchase } from "./farm-v2-linlang-purchase-wiring";
import { planExistingLinlangDisplay, reconcileLinlangMutationPlan } from "./farm-v2-linlang-display-wiring";
import { mutateFarmV2AtomicPot } from "./farm-v2-atomic-pot";
import {
  findOfficialFestivalCode,
  readTrustedFormationGrants,
} from "./farm-v2-formation-sources";
import {
  redeemFestivalFormation,
  grantAchievementFormations,
} from "../../../qiankun-farm/src/game/v2/formationSourcesRuntime";
import {
  claimMissionReward,
  type MissionState,
} from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { feedPetFromInventory } from "../../../qiankun-farm/src/game/v2/petTransactions";
import { acquireDirectPet } from "../../../qiankun-farm/src/game/v2/petRuntime";
import type { FarmPetId } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { decodeFarmPetState, encodeFarmPetState } from "./farm-v2-json-codecs";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, isNull } from "drizzle-orm";
import { db, farmV2PlayerStateTable, farmV2MutationTable } from "@workspace/db";
import {
  planFormationMutation,
  planWorkshopMutation,
  workshopPublicState,
  workshopState,
  type WorkshopWarehouse,
  type WorkshopCommand,
} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import {
  assertSynthesisMaterials,
  FarmV2PrecheckRefusal,
  precheckSynthesisMaterials,
} from "./farm-v2-precheck";
import {
  applyFarmV2WalletStep,
  journalDb,
  runFarmV2RecoveryWithPostRollbackCompensation,
  isPermanentFarmV2RecoveryError,
} from "./farm-v2-wallet-saga";
import { readFarmV2WalletIntent } from "./farm-v2-wallet-saga";
import { captureApprovedPeakSource } from "./farm-v2-peak-capture";
type Input = {
  userId: string;
  requestId: string;
  launchToken: string;
  command: WorkshopCommand;
};
/** Existing Saga execution retained for recovery of pre-cutover journals. */
export function mutateLegacyFarmV2Workshop(input: Input) {
  if (
    !input.command ||
    typeof input.command !== "object" ||
    ![
      "redeemFormationCode",
      "claimAchievementFormations",
      "synthesize",
      "displayPot",
      "removePot",
      "buyDecor",
      "placeDecor",
      "setDecorMode",
      "claimMission",
      "buyFood",
      "feedPet",
      "buyPet",
      "buyFormation",
      "purchaseFormation",
      "switchFormation",
    ].includes(input.command.kind)
  )
    throw new Error("INVALID_WORKSHOP_COMMAND");
  const paid = [
    "synthesize",
    "buyDecor",
    "claimMission",
    "buyFood",
    "buyPet",
    "buyFormation",
    "purchaseFormation",
  ].includes(input.command.kind);
  const where = and(
    eq(farmV2MutationTable.userId, input.userId),
    eq(farmV2MutationTable.requestId, input.requestId),
  );
  type Plan = ReturnType<typeof planWorkshopMutation> & {
    currency?: "coin" | "crystal";
    spiritSynthesisExtraPotId?: string;
    requiredGrossCoins?: number;
    before: WorkshopWarehouse;
    beforeMissions: unknown;
    beforePets: unknown;
    missions: unknown;
    pets: unknown;
  };
  type Tx = Parameters<
    Parameters<typeof runFarmV2IdempotentMutation>[0]["execute"]
  >[0];
  async function apply(tx: Tx, recover: boolean) {
    const [player] = await tx
      .select()
      .from(farmV2PlayerStateTable)
      .where(eq(farmV2PlayerStateTable.userId, input.userId))
      .for("update");
    if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
    const before = player.warehouseState as WorkshopWarehouse;
    let plan: Plan;
    if (recover) {
      const [entry] = await journalDb
        .select()
        .from(farmV2MutationTable)
        .where(where);
      plan = (entry.walletTransaction as { assetPlan: Plan }).assetPlan;
      await applyFarmV2WalletStep({
        ...(await readFarmV2WalletIntent(input.userId, input.requestId)),
        launchToken: input.launchToken,
      });
      if (
        !plan ||
        !isDeepStrictEqual(before, plan.before) ||
        !isDeepStrictEqual(player.missionState, plan.beforeMissions) ||
        !isDeepStrictEqual(player.petState, plan.beforePets)
      )
        throw new Error("WORKSHOP_RESERVATION_CHANGED");
    } else {
      const now = Date.now();
      const snapshots = {
        before,
        beforeMissions: player.missionState,
        beforePets: player.petState,
        missions: player.missionState,
        pets: player.petState,
      };
      if (
        input.command.kind === "redeemFormationCode" ||
        input.command.kind === "claimAchievementFormations"
      ) {
        const warehouse =
          input.command.kind === "redeemFormationCode"
            ? redeemFestivalFormation(
                before,
                findOfficialFestivalCode(input.command.codeHash),
                now,
              )
            : grantAchievementFormations(
                before,
                await readTrustedFormationGrants(input.launchToken),
                now,
              );
        plan = {
          warehouse,
          cost: 0,
          reward: 0,
          referenceId: "",
          ...workshopPublicState(warehouse),
          ...snapshots,
        };
      } else if (input.command.kind === "buyPet") {
        const pet = input.command.petId;
        if (!["尋星犬", "辟邪狻猊"].includes(pet))
          throw new Error("UNKNOWN_PET");
        const pets = decodeFarmPetState(player.petState);
        if (pets.owned.has(pet)) throw new Error("PET_ALREADY_OWNED");
        const warehouse = before;
        plan = {
          warehouse,
          cost: pet === "尋星犬" ? 300 : 100,
          reward: 0,
          currency: pet === "尋星犬" ? "coin" : "crystal",
          referenceId: pet === "尋星犬" ? "1" : "2",
          ...workshopPublicState(warehouse),
          ...snapshots,
          pets: encodeFarmPetState(acquireDirectPet(pets, pet)),
        };
      } else if (
        input.command.kind === "buyFormation" ||
        input.command.kind === "purchaseFormation" ||
        input.command.kind === "switchFormation"
      ) {
        const formation = planFormationMutation(before, input.command, now);
        plan = {
          warehouse: formation.warehouse,
          cost: formation.cost,
          reward: 0,
          currency: "crystal",
          referenceId: formation.referenceId,
          ...workshopPublicState(formation.warehouse),
          ...snapshots,
        };
      } else if (input.command.kind === "claimMission") {
        let claimed: ReturnType<typeof claimMissionReward>;
        try {
          claimed = claimMissionReward(
            player.missionState as MissionState,
            input.command.missionId,
            now,
          );
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !["MISSION_NOT_COMPLETE", "MISSION_ALREADY_CLAIMED"].includes(
              error.message,
            )
          ) {
            throw error;
          }
          // Preserve the definitive pre-wallet rejection outside the transaction
          // that will roll back. A request with a wallet plan requires recovery.
          const rejected = await journalDb
            .update(farmV2MutationTable)
            .set({ failureCode: error.message, updatedAt: new Date() })
            .where(
              and(
                where,
                eq(farmV2MutationTable.transactionState, "PENDING"),
                isNull(farmV2MutationTable.walletTransaction),
                isNull(farmV2MutationTable.walletAmount),
                isNull(farmV2MutationTable.response),
              ),
            )
            .returning({ requestId: farmV2MutationTable.requestId });
          if (rejected.length !== 1)
            throw new Error("MUTATION_RECOVERY_REQUIRED");
          throw error;
        }
        const state = structuredClone(workshopState(before));
        state.materials[claimed.reward.materialId] +=
          claimed.reward.materialQuantity;
        const warehouse = { ...before, workshop: state };
        plan = {
          warehouse,
          cost: 0,
          reward: claimed.reward.coins,
          referenceId:
            input.command.missionId +
            ":" +
            (input.command.missionId.startsWith("MISSION_D")
              ? claimed.state.dailyPeriodStart
              : claimed.state.weeklyPeriodStart),
          ...workshopPublicState(warehouse),
          ...snapshots,
          missions: claimed.state,
        };
      } else if (input.command.kind === "buyFood") {
        const quantity = input.command.quantity;
        if (
          !Number.isSafeInteger(quantity) ||
          quantity <= 0 ||
          quantity > 1073741823
        )
          throw new Error("INVALID_FOOD_QUANTITY");
        const state = structuredClone(workshopState(before));
        state.petFood = (state.petFood ?? 0) + quantity;
        const warehouse = { ...before, workshop: state };
        plan = {
          warehouse,
          cost: quantity * 2,
          reward: 0,
          referenceId: String(quantity),
          ...workshopPublicState(warehouse),
          ...snapshots,
        };
      } else if (input.command.kind === "feedPet") {
        const petId = input.command.petId as FarmPetId;
        const qualification =
          farmAuthorityContext.getStore()?.qualification ??
          player.effectivePaidCrystals;
        if (
          (petId === "噬時諦聽" && qualification < 450) ||
          (petId === "乾坤麒麟" && qualification < 799)
        )
          throw new Error("PET_NOT_OWNED");
        const state = structuredClone(workshopState(before));
        const result = feedPetFromInventory({
          state: decodeFarmPetState(player.petState),
          food: { 靈獸百味糧: state.petFood ?? 0 },
          petId,
          now,
        });
        state.petFood = result.food.靈獸百味糧;
        const warehouse = { ...before, workshop: state };
        plan = {
          warehouse,
          cost: 0,
          reward: 0,
          referenceId: "",
          ...workshopPublicState(warehouse),
          ...snapshots,
          pets: encodeFarmPetState(result.state),
        };
      } else {
        // Authoritative refusal under the player row lock. A concurrent request
        // that slipped past the fast pre-check must not consume shared stock.
        if (input.command.kind === "synthesize")
          assertSynthesisMaterials({
            warehouse: before,
            grade: input.command.grade,
          });
        const assetId = randomUUID();
        const displayFlag = process.env.FARM_V2_LINLANG_DISPLAY_ENABLED;
        const workshopPlan =
          planExistingLinlangDisplay(before, input.command, assetId, now, displayFlag)
          ?? planExpandedLinlangPurchase(before, input.command, assetId, now,
            process.env.FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED, localCoinTransaction.getStore() === tx)
          ?? (input.command.kind === "synthesize"
            ? planApprovedSpiritSynthesis({
              warehouse: before, command: input.command, primaryPotId: assetId, now,
              petState: player.petState,
              effectivePaidCrystals: (() => {
                const authority = farmAuthorityContext.getStore();
                return authority?.userId === input.userId ? authority.qualification : player.effectivePaidCrystals;
              })(),
            })
            : planWorkshopMutation(before, input.command, assetId, now));
        plan = { ...reconcileLinlangMutationPlan(workshopPlan, input.command, displayFlag), ...snapshots };
      }
      if (paid) {
        // Expanded purchases settle the wallet, warehouse and receipt in the same transaction.
        if (plan.requiredGrossCoins === undefined)
          await journalDb
            .update(farmV2MutationTable)
            .set({ walletTransaction: { assetPlan: plan } })
            .where(where);
        const net = plan.reward - plan.cost,
          reason =
            input.command.kind === "synthesize"
              ? "farm_pot_synthesis"
              : input.command.kind === "claimMission"
                ? "farm_mission_reward"
                : input.command.kind === "buyFood"
                  ? "farm_pet_food_purchase"
                  : input.command.kind === "buyPet"
                    ? "farm_pet_purchase"
                    : input.command.kind === "buyFormation" ||
                        input.command.kind === "purchaseFormation"
                      ? "farm_formation_purchase"
                      : "farm_decor_purchase";
        try {
          await applyFarmV2WalletStep({
            userId: input.userId,
            requestId: input.requestId,
            launchToken: input.launchToken,
            amount: Math.abs(net),
            currency: plan.currency ?? "coin",
            direction: net < 0 ? "debit" : "credit",
            reason,
            referenceType: reason,
            referenceId: plan.referenceId,
          }, plan.requiredGrossCoins);
        } catch (error) {
          // Core's definitive insufficient-funds result has no ledger effect.
          // Release inputs, retain decline evidence, and permit a fresh validation
          // on the same key after the player earns funds. Unknown outcomes stay reserved.
          if (
            plan.requiredGrossCoins === undefined &&
            error instanceof Error &&
            [
              "INSUFFICIENT_FUNDS",
              "insufficient_funds",
              "FARM_COIN_INSUFFICIENT",
            ].includes(error.message)
          ) {
            await journalDb
              .update(farmV2MutationTable)
              .set({
                transactionState: "PENDING",
                walletTransaction: { rejectedPlan: plan },
                failureCode: "INSUFFICIENT_FUNDS",
                updatedAt: new Date(),
              })
              .where(where);
          }
          throw error;
        }
      }
    }
    await tx
      .update(farmV2PlayerStateTable)
      .set({
        warehouseState: plan.warehouse,
        missionState: plan.missions,
        petState: plan.pets,
        updatedAt: new Date(),
      })
      .where(eq(farmV2PlayerStateTable.userId, input.userId));
    if (!recover) await captureApprovedPeakSource(tx,input);
    return {
      warehouse: plan.warehouse,
      cost: plan.cost,
      reward: plan.reward,
      ...(plan.spiritSynthesisExtraPotId ? {spiritSynthesisExtraPotId:plan.spiritSynthesisExtraPotId} : {}),
      ...workshopPublicState(plan.warehouse),
    };
  }
  return runFarmV2RecoveryWithPostRollbackCompensation({
    userId: input.userId,
    requestId: input.requestId,
    launchToken: input.launchToken,
    recover: () =>
      runFarmV2IdempotentMutation({
        userId: input.userId,
        requestId: input.requestId,
        action: "WORKSHOP:" + JSON.stringify(input.command),
        durableWallet: paid,
        isPermanentRecoveryError: isPermanentFarmV2RecoveryError,
        execute: (tx) => apply(tx, false),
        recover: (tx) => apply(tx, true),
      }),
  });
}

/**
 * A material shortfall is a normal outcome. It is refused here, before the
 * journal row, wallet call or reservation exists, so nothing needs recovering.
 * A request that already owns a journal keeps its original recovery contract
 * and is never re-prechecked: its plan and wallet effect are already decided.
 */
async function precheckNewWorkshopMaterials(input: Input) {
  if (input.command?.kind !== "synthesize") return;
  const [existing] = await journalDb
    .select({ requestId: farmV2MutationTable.requestId })
    .from(farmV2MutationTable)
    .where(
      and(
        eq(farmV2MutationTable.userId, input.userId),
        eq(farmV2MutationTable.requestId, input.requestId),
      ),
    )
    .limit(1);
  if (existing) return;
  const [player] = await db
    .select({ warehouseState: farmV2PlayerStateTable.warehouseState })
    .from(farmV2PlayerStateTable)
    .where(eq(farmV2PlayerStateTable.userId, input.userId))
    .limit(1);
  if (!player) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
  const result = precheckSynthesisMaterials({
    warehouse: player.warehouseState as WorkshopWarehouse,
    grade: input.command.grade,
  });
  if (!result.ok) throw new FarmV2PrecheckRefusal(result);
}

/** Public dispatcher: every NEW pot settlement requires verified co-location. */
export async function mutateFarmV2Workshop(input: Input) {
  await precheckNewWorkshopMaterials(input);
  if (input.command?.kind !== "synthesize" || localCoinsEnabled())
    return mutateLegacyFarmV2Workshop(input);
  const [existing] = await journalDb
    .select()
    .from(farmV2MutationTable)
    .where(
      and(
        eq(farmV2MutationTable.userId, input.userId),
        eq(farmV2MutationTable.requestId, input.requestId),
      ),
    );
  // Never attach a new atomic result to a previously committed Saga wallet leg.
  // Old requests keep their exact original recovery/compensation contract.
  const legacy =
    existing &&
    (existing.walletTransaction as { settlement?: string } | null)
      ?.settlement !== "ATOMIC_CORE_FARM";
  if (legacy || existing?.transactionState === "COMPLETED")
    return mutateLegacyFarmV2Workshop(input);
  return mutateFarmV2AtomicPot({ ...input, command: input.command });
}
