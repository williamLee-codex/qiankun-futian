import { randomInt } from "node:crypto";
import { eq, and, sql, inArray } from "drizzle-orm";
import { farmV2PlayerStateTable, farmV2LandTable } from "@workspace/db";
import { runFarmV2IdempotentMutation } from "./farm-v2-idempotency";
import {isCandidateFriendDatabase,type CandidateFriendDatabase} from "./farm-v2-friend-candidate-db";
import { assertOwnerAssetsFree } from "./farm-v2-reservation-guard";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import {
  farmV2LandRowToEntity,
  farmV2LandEntityToPersistence,
} from "./farm-v2-mappers";
import { decodeFarmPetState } from "./farm-v2-json-codecs";
import { reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { getActiveFarmPetEffects } from "../../../qiankun-farm/src/game/v2/petEffectsRuntime";
import {
  assertFriendInteractionEligible,
  createFriendInteractionState,
} from "../../../qiankun-farm/src/game/v2/friendInteractionRuntime";
import { executeLockedBorrowLandTransaction } from "../../../qiankun-farm/src/game/v2/borrowLandTransaction";
import { executeLockedAssistLandTransaction } from "../../../qiankun-farm/src/game/v2/assistLandTransaction";
import { startOfFarmDay } from "../../../qiankun-farm/src/game/v2/timeRuntime";
import { isFarmerActiveOnAnyLand } from "../../../qiankun-farm/src/game/v2/farmerInteractionBridge";
import {
  workshopState,
  type WorkshopWarehouse,
} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import type { FarmerState } from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import { readVerifiedFarmFriendCapacity } from "../../../qiankun-farm/src/game/v2/friendsRosterViewerMetrics";
import { executeOneClickBorrowTransaction, executeOneClickAssistTransaction } from "../../../qiankun-farm/src/game/v2/friendOneClickTransaction";
import { verifiedOneClickCoreRoster, oneClickDailyLimit, type ReadOneClickCoreRoster } from "./farm-v2-friend-one-click-roster";
type FriendMutation = { userId:string; targetId:string; requestId:string; kind:"BORROW"|"ASSIST" };
type BatchBorrowMutation = FriendMutation & { expectedFarmDayStart?:number };
export function mutateFarmV2Friend(input: FriendMutation & {landId:number}) {
  return mutateWithPolicy(input);
}
/**
 * Not an HTTP route. A later permitted adapter must bind the signed-in actor,
 * both Core operation permits and an authoritative complete mutual roster.
 */
export function mutateFarmV2FriendOneClick(input: BatchBorrowMutation, readVerifiedCoreRoster: ReadOneClickCoreRoster) {
  if (process.env.FARM_V2_ONE_CLICK_FRIEND_PROOF!=="1")
    throw new Error("FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY");
  return mutateWithPolicy(input,readVerifiedCoreRoster);
}
type HostedFriendLease={marker:string;farmDeployment:string;coreDeployment:string;expires:number;coreProofExpires:number};
/** New unmounted preview adapter only. The old disposable entry is still loopback-only. */
export function mutateFarmV2FriendHostedPreview(input:FriendMutation, roster:ReadOneClickCoreRoster, lease:HostedFriendLease) {
  if(process.env.VERCEL_ENV!=="preview"||process.env.FARM_V2_FRIEND_HOSTED_PREVIEW!=="1"||
     process.env.VERCEL_PROJECT_ID!=="prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL"||process.env.VERCEL_DEPLOYMENT_ID!==lease.farmDeployment)
    throw new Error("FARM_FRIEND_PREVIEW_LEASE_EXPIRED");
  return mutateWithPolicy(input,roster,lease);
}
export type FriendBatchCandidateLease = {
  marker:string; farmDeployment:string; coreDeployment:string; expires:number;
  parentId:string; dayStart:number;
};
/** Unmounted candidate child only. Core-held Begin and the new native Farm
 * pair gate must both exist; never substitutes the old proof/preview gate. */
export function mutateFarmV2FriendBatchCandidate(input:BatchBorrowMutation, roster:ReadOneClickCoreRoster, lease:FriendBatchCandidateLease, scoped:CandidateFriendDatabase) {
  if(!isCandidateFriendDatabase(scoped) || process.env.VERCEL_ENV!=="preview" || process.env.VERCEL_TARGET_ENV!=="fixed664-qa" ||
     process.env.VERCEL_PROJECT_ID!=="prj_yHLoOaazys2QKouxgRwWox4czYRy" ||
     process.env.VERCEL_DEPLOYMENT_ID!==lease.farmDeployment ||
     process.env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1!=="1" ||
     process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1!=="0" ||
     process.env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1!=="0" ||
     process.env.FARM_V2_FRIEND_HOSTED_PREVIEW!=="0" ||
     input.expectedFarmDayStart!==lease.dayStart || !Number.isSafeInteger(lease.expires) ||
     Date.now()>=lease.expires)
    throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
  return mutateWithPolicy(input,roster,undefined,lease,scoped);
}
function mutateWithPolicy(input:BatchBorrowMutation & {landId?:number}, readVerifiedCoreRoster?:ReadOneClickCoreRoster,hosted?:HostedFriendLease, batchLease?:FriendBatchCandidateLease, scoped?:CandidateFriendDatabase) {
  const oneClick=readVerifiedCoreRoster!==undefined;
  const landId=input.landId ?? 0;
  if (
    input.userId === input.targetId ||
    !["BORROW", "ASSIST"].includes(input.kind) ||
    (!oneClick && (!Number.isInteger(landId) || landId < 1 || landId > 6))
  )
    throw new Error("INVALID_FRIEND_REQUEST");
  const authority = farmAuthorityContext.getStore();
  if (
    authority?.userId !== input.userId ||
    authority.targetQualification === undefined ||
    !authority.participants?.some((p) => p.userId === input.targetId)
  )
    throw new Error("FARM_FRIEND_AUTHORITY_REQUIRED");
  return runFarmV2IdempotentMutation({
    userId: input.userId,
    requestId: input.requestId,
    participantUserIds: [input.targetId],
    action: `FRIEND:${input.kind}:${input.targetId}:${oneClick ? "AUTO" : landId}`,
    execute: async (tx) => {
      if(batchLease) {
        const p2=authority.participants?.find(p=>p.userId===input.targetId)?.operationId;
        if(!p2 || Date.now()>=batchLease.expires || startOfFarmDay(Date.now())!==batchLease.dayStart)
          throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
        // This reviewed candidate SQL ABI must prove the exact local durable
        // pair, QA actor/target and deployment binding under the original tx.
        const guard=await tx.execute(sql`select public.farm_v2_friend_batch_lock_pair_candidate_v1(
          ${batchLease.marker}::uuid,${batchLease.farmDeployment},${batchLease.coreDeployment},
          ${input.userId}::uuid,${input.targetId}::uuid,${batchLease.parentId}::uuid,
          ${input.requestId},${input.kind},${batchLease.dayStart}::bigint,
          ${authority.operationId}::uuid,${p2}::uuid,${batchLease.expires}::bigint
        ) as locked`);
        if(guard.rows[0]?.locked!==true)throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
      }else if(hosted) {
        // Recheck the database-owned scope and both synthetic members while
        // this real transaction holds the existing Core permits. A missing
        // installed function fails before reading or writing game assets.
        if(Date.now()>=Math.min(hosted.expires,hosted.coreProofExpires))
          throw new Error("FARM_FRIEND_PREVIEW_LEASE_EXPIRED");
        const p2=authority.participants?.find(p=>p.userId===input.targetId)?.operationId;
        if(!p2)throw new Error("FARM_FRIEND_PREVIEW_LEASE_EXPIRED");
        const fence=await tx.execute(sql`select public.farm_v2_friend_preview_lock_actor_pair_qa(
          ${hosted.marker}::uuid,${hosted.farmDeployment},${hosted.coreDeployment},
          ${input.userId}::uuid,${input.targetId}::uuid,${input.requestId},${input.kind},
          ${authority.operationId}::uuid,${p2}::uuid,${hosted.coreProofExpires}::bigint
        ) as locked`);
        if(fence.rows[0]?.locked!==true)throw new Error("FARM_FRIEND_PREVIEW_LEASE_EXPIRED");
      }else if(oneClick) {
        const gate=await tx.execute(sql`select pg_catalog.inet_server_addr()='127.0.0.1'::inet AND pg_catalog.current_database()='farm_v2_friend_one_click' AS isolated`);
        if(gate.rows[0]?.isolated!==true)throw new Error("FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY");
      }
      // The target's reserved assets belong to its unresolved plan.
      await assertOwnerAssetsFree(
        tx as never,
        input.targetId,
        input.requestId,
        "WORKSHOP_RECOVERY_REQUIRED",
      );
      const [actor] = await tx
        .select()
        .from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.userId));
      const [target] = await tx
        .select()
        .from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, input.targetId));
      if (!actor || !target) throw new Error("FARM_PLAYER_STATE_NOT_FOUND");
      if(input.kind==="BORROW" && process.env.FARM_V2_TALISMAN_ENABLED==="1"){
        const guard=await tx.execute(sql`select farm_v2_rewards.talisman_protection_active(${input.targetId}) as protected`);
        if((guard.rows[0] as {protected?:boolean})?.protected===true) throw new Error("FARM_TALISMAN_PROTECTED");
      }
      const now = Date.now();
      if (input.expectedFarmDayStart!==undefined &&
          (!oneClick||startOfFarmDay(now)!==input.expectedFarmDayStart))
        throw new Error("BORROW_ALL_FARM_DAY_ROLLED");
      const ownerWarehouse = target.warehouseState as WorkshopWarehouse,
        actorWarehouse = actor.warehouseState as WorkshopWarehouse;
      const state = workshopState(actorWarehouse),
        interactionState =
          state.friendInteractions ?? createFriendInteractionState(now);
      const rawFarmer = target.farmerState as FarmerState;
      const farmer = {
        ...rawFarmer,
        entitled: authority.targetQualification! >= 999,
        enabledByLand: rawFarmer.enabledByLand ?? {
          1: true,
          2: true,
          3: true,
          4: true,
          5: true,
          6: true,
        },
      };
      const targetFarmerActive = isFarmerActiveOnAnyLand(farmer);
      // Relationship/identity and both paid qualifications are held by the Core permits.
      // The guard runs before quota, maturity, quantity and random pet rolls.
      if (targetFarmerActive) throw new Error("TARGET_FARMER_ACTIVE");
      let dailyLimit:number|undefined;
      if(readVerifiedCoreRoster) {
        const authorized=verifiedOneClickCoreRoster(
          await readVerifiedCoreRoster({actorId:input.userId,targetId:input.targetId}),input.userId,input.targetId);
        if(authorized.find(f=>f.id===input.targetId)?.farmerEligible!==(authority.targetQualification!>=999))
          throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
        const entitledIds=authorized.filter(x=>x.farmerEligible).map(x=>x.id);
        const farms=entitledIds.length ? await tx.select({id:farmV2PlayerStateTable.userId,
          farmer:farmV2PlayerStateTable.farmerState}).from(farmV2PlayerStateTable)
          .where(inArray(farmV2PlayerStateTable.userId,entitledIds)) : [];
        dailyLimit=oneClickDailyLimit(authorized,new Map(farms.map(f=>[f.id,f.farmer])));
      }
      assertFriendInteractionEligible({
        state: interactionState,
        kind: input.kind,
        friendUid: input.targetId,
        now,
        eligibility: { mutualFriends: true, targetFarmerActive },
        authoritativeDailyLimit: dailyLimit,
      });
      if (!oneClick && (landId < 2 || landId > 5))
        throw new Error("FRIEND_LAND_NOT_ALLOWED");
      const rows = await tx
        .select()
        .from(farmV2LandTable)
        .where(eq(farmV2LandTable.userId, input.targetId))
        .orderBy(farmV2LandTable.landId)
        .for("update");
      const targetRow = rows.find((r) => r.landId === landId);
      if (!oneClick && !targetRow) throw new Error("FARM_LAND_NOT_FOUND");
      const eligible = (id: number) =>
        id >= (oneClick && input.kind === "ASSIST" ? 1 : 2) &&
        id <= 5 &&
        (id < 4 || authority.targetQualification! >= (id === 4 ? 100 : 300));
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
          state: Array.isArray((actor.petState as { owned?: unknown }).owned)
            ? decodeFarmPetState(actor.petState)
            : emptyPet,
          effectivePaidCrystals: authority.qualification,
          now,
        });
        const targetPets = reconcileMilestonePets({
          state: Array.isArray((target.petState as { owned?: unknown }).owned)
            ? decodeFarmPetState(target.petState)
            : emptyPet,
          effectivePaidCrystals: authority.targetQualification!,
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
            ...(process.env.FARM_V2_VERIFIED_SPIRIT_CHANCES === "1"
              ? { rules: "revised" as const, tingDoubleEligible: a.tingSecondField }
              : {}),
          },
          rng: { next: () => randomInt(0, 0x100000000) / 0x100000000 },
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
        if (!target.firstFarmEnteredAt)
          throw new Error("FIRST_FARM_ENTERED_AT_REQUIRED");
        const assist = {
          interactionState,
          friendUid: input.targetId,
          now,
          mutualFriends: true,
          targetFarmerActive,
          ownerWarehouse,
          helperWarehouse: actorWarehouse,
          ownerFirstFarmEnteredAt: target.firstFarmEnteredAt.getTime(),
        };
        const result = oneClick ? executeOneClickAssistTransaction({...assist,lands,authoritativeDailyLimit:dailyLimit!})
          : executeLockedAssistLandTransaction({...assist,land:main!});
        actorNext = result.helperWarehouse;
        ownerNext = result.ownerWarehouse;
        nextInteractions = result.interactionState;
        changedLands = "changedLands" in result ? result.changedLands : [result.land];
        successful = result.successful;
      }
      // A roster lookup may span the 05:00 reset; recheck before any mutation.
      if(input.expectedFarmDayStart!==undefined&&startOfFarmDay(Date.now())!==input.expectedFarmDayStart)
        throw new Error("BORROW_ALL_FARM_DAY_ROLLED");
      let friendScore: {actorPermit:string;targetPermit:string;actorCapacity:number;targetCapacity:number;atMs:number;hosted?:HostedFriendLease}|undefined;
      if (successful) {
        for (const land of changedLands) {
          const row = rows.find((r) => r.landId === land.landId)!;
          await tx
            .update(farmV2LandTable)
            .set({
              ...farmV2LandEntityToPersistence(land),
              version: row.version + 1,
            })
            .where(
              and(
                eq(farmV2LandTable.userId, input.targetId),
                eq(farmV2LandTable.landId, land.landId),
              ),
            );
        }
        actorNext = {
          ...actorNext,
          workshop: {
            ...workshopState(actorNext),
            friendInteractions: nextInteractions,
          },
        };
        await tx
          .update(farmV2PlayerStateTable)
          .set({ warehouseState: actorNext, updatedAt: new Date(now) })
          .where(eq(farmV2PlayerStateTable.userId, input.userId));
        if (input.kind === "ASSIST")
          await tx
            .update(farmV2PlayerStateTable)
            .set({ warehouseState: ownerNext, updatedAt: new Date(now) })
            .where(eq(farmV2PlayerStateTable.userId, input.targetId));
        if (oneClick && (hosted || process.env.FARM_V2_FRIEND_SOCIAL_PROOF === "1")) {
          if (!hosted && (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV)) {
            throw new Error("FARM_FRIEND_SOCIAL_DISPOSABLE_ONLY");
          }
          const actorCapacity = readVerifiedFarmFriendCapacity(actorWarehouse);
          const targetCapacity = readVerifiedFarmFriendCapacity(ownerWarehouse);
          if (actorCapacity === null || targetCapacity === null) {
            throw new Error("FARM_FRIEND_SOCIAL_UNVERIFIED");
          }
          const targetPermit=authority.participants?.find(v=>v.userId===input.targetId)?.operationId;
          const installed=await tx.execute(sql`select exists (
            select from pg_catalog.pg_trigger g
            join pg_catalog.pg_class c on c.oid=g.tgrelid
            join pg_catalog.pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relname='farm_v2_mutation'
              and g.tgname=${hosted?"farm_v2_capture_completed_friend_preview_qa":"farm_v2_capture_completed_friend_proof"} and g.tgenabled in ('O','A')
           ) as trigger_ready`);
          if(!targetPermit||installed.rows[0]?.trigger_ready!==true)throw new Error("FARM_FRIEND_SOCIAL_UNVERIFIED");
          // Internal settlement metadata only. The HTTP router returns a separate safe receipt.
          friendScore={actorPermit:authority.operationId,targetPermit,actorCapacity,targetCapacity,atMs:now,...(hosted?{hosted}:{})};
        }
      }
      return oneClick ? {successful,interactionState:nextInteractions,oneClick:true,landIds:successful?changedLands.map(l=>l.landId):[],...friendScore&&{friendScore}}
        : { successful, interactionState: nextInteractions, ...(spiritBorrowDoubled ? { spiritBorrowDoubled } : {}) };
    },
  }, scoped);
}
