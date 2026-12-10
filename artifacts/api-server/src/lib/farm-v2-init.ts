import { additiveFarmHarvestEnabled } from "./farm-v2-harvest-policy";
import { localCoinsEnabled } from "./farm-v2-local-coins";
import { assertFarmAuthorityFence } from "./farm-v2-authority-context";
import { eq, sql } from "drizzle-orm";
import { createOrdinaryChaosMailbox } from "./farm-v2-ordinary-chaos-mail";
import { db, pool, farmV2LandTable, farmV2PlayerStateTable } from "@workspace/db";
import { createInitialFarmAccess } from "../../../qiankun-farm/src/game/v2/accessRuntime";
import { createInitialLandEntities } from "../../../qiankun-farm/src/game/v2/landRuntime";
import { createMissionState } from "../../../qiankun-farm/src/game/v2/missionRuntime";
import { createFarmPetState } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { createFarmerState } from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import {
  encodeFarmAccessState,
  encodeFarmPetState,
} from "./farm-v2-json-codecs";

const ordinaryChaosMailbox = createOrdinaryChaosMailbox((sql, params) => pool.query(sql, params));

export async function ensureFarmV2PlayerInitialized(input: {
  userId: string;
  now?: number;
}) {
  const userId = input.userId.trim();
  if (!userId) throw new Error("ACTOR_UID_REQUIRED");
  const now = input.now ?? Date.now();
  const enteredAt = new Date(now);
  if (!Number.isFinite(now) || now <= 0 || !Number.isFinite(enteredAt.getTime())) {
    throw new Error("INVALID_FIRST_FARM_ENTRY_TIME");
  }

  const snapshot = await db.transaction(async (tx) => {
    await assertFarmAuthorityFence(tx);
    // Read an existing farm in a single statement, without taking the
    // initialization lock. The join keeps the player and lands in one snapshot.
    const existing = await tx
      .select({
        player: farmV2PlayerStateTable,
        land: farmV2LandTable,
      })
      .from(farmV2PlayerStateTable)
      .leftJoin(
        farmV2LandTable,
        eq(farmV2PlayerStateTable.userId, farmV2LandTable.userId),
      )
      .where(eq(farmV2PlayerStateTable.userId, userId))
      .orderBy(farmV2LandTable.landId);

    const first = existing[0];
    if (first) {
      const lands = existing.flatMap(({ land }) => (land ? [land] : []));
      if (lands.length !== 6) throw new Error("FARM_INITIALIZATION_INCOMPLETE");
      return { player: first.player, lands };
    }

    // Recheck under the lock in case another request just created the farm.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId + ":farm-v2-init"}, 0))`,
    );

    let player = await tx.query.farmV2PlayerStateTable.findFirst({
      where: eq(farmV2PlayerStateTable.userId, userId),
    });

    if (!player) {
      const access = createInitialFarmAccess();
      const [created] = await tx
        .insert(farmV2PlayerStateTable)
        .values({
          userId,
          firstFarmEnteredAt: enteredAt,
          effectivePaidCrystals: 0,
          accessState: encodeFarmAccessState(access),
          warehouseState: createEmptyFarmWarehouse(),
          missionState: createMissionState(now),
          petState: encodeFarmPetState(createFarmPetState()),
          farmerState: createFarmerState(),
          chaosSeedState: null,
        })
        .returning();
      player = created;

      const lands = createInitialLandEntities(access.accessActive);
      await tx.insert(farmV2LandTable).values(
        lands.map((land) => ({
          userId,
          landId: land.landId,
          lifecycle: land.lifecycle,
          accessActive: land.accessActive,
          plantedQuantity: land.plantedQuantity,
          plantedAt: null,
          maturesAt: null,
          version: 0,
        })),
      );
    }

    const lands = await tx
      .select()
      .from(farmV2LandTable)
      .where(eq(farmV2LandTable.userId, userId))
      .orderBy(farmV2LandTable.landId);

    if (lands.length !== 6) throw new Error("FARM_INITIALIZATION_INCOMPLETE");
    return { player, lands };
  });
  const additiveHarvest = additiveFarmHarvestEnabled();
  const localCoins = localCoinsEnabled();
  const additivePlanterGrowth = process.env.FARM_V2_PLANTER_GROWTH_ENABLED==="1";
  // Only Land 6 owners have a 72-hour anchor. No early-land request needs the probe.
  const inboxMode = snapshot.player.chaosSeedState
    ? await ordinaryChaosMailbox.mode().catch(() => undefined) : undefined;
  const ordinaryChaosInbox = inboxMode === "inbox" || inboxMode === "paused";
  return localCoins || additiveHarvest || additivePlanterGrowth || ordinaryChaosInbox
    ? {...snapshot, features:{
       ...(localCoins ? {localCoins:true} : {}),
       ...(additiveHarvest ? {additiveHarvest:true} : {}),
       ...(additivePlanterGrowth ? {additivePlanterGrowth:true} : {}),
       ...(ordinaryChaosInbox ? {ordinaryChaosInbox:true} : {}),
     }}
    : snapshot;
}
