// Typed reconstruction of released 0051 farmer app settlement.
import type { FarmerState, FarmerLandSettlement } from "./farmerRuntime";
import type { FarmLandEntity } from "./landRuntime";
import { FARM_V2_LANDS, type FarmLandId } from "./canonicalLandData";
import { applyHarvestYield, formationBonuses, type FormationBonuses } from "./formationEffects";
import { applyNewbieHarvestMultiplier, isNewbieHarvestWindow } from "./timeRuntime";
import { depositHarvest } from "./warehouseRuntime";
import { addWholeHarvestToReceipt, creditFarmHarvestCarry, forgetFarmHarvestBatch, stampFarmHarvestBatch } from "./farmHarvestCarry";
import { creditLinlangYield, stampLinlangYieldBatch } from "./linlangYieldBonus";
import type { readFieldBonusSources } from "./farmAdditiveFieldBonuses";

type CarryWarehouse = Parameters<typeof stampFarmHarvestBatch>[0];
type CarryReceipt = Parameters<typeof addWholeHarvestToReceipt>[0];
type FieldSources = ReturnType<typeof readFieldBonusSources>;
type Activity = { event: "harvest" | "plant"; species: FarmLandId; quantity: number; occurredAt: number };
type RankBatch = { occurredAt: number; creditedQuantity: number; newcomerExtraQuantity: number };
type CycleInput = {
  farmer: FarmerState; land: FarmLandEntity; now: number; seedsAvailable: number;
  durationAt?: (at: number) => number | undefined; waiveSeedDebit?: (at: number) => boolean;
  onPlant?: (plantedAt: number) => void;
  onHarvest?: (quantity: number, maturity: number, plantedAt: number) => void;
  onActivity?: (event: Activity) => void;
};
type Input = {
  farmer: FarmerState; land: FarmLandEntity; warehouse: CarryWarehouse;
  now: number; firstFarmEnteredAt: number;
  harvestCutoverMs?: number; harvestSourceAt?: (land: FarmLandId, at: number) => FieldSources | undefined;
  growthAt?: (land: FarmLandId, at: number) => number | undefined;
  linlangGrowthDurationAt?: (land: FarmLandId, at: number) => number | undefined;
  linlangYieldUnitsAt?: (land: FarmLandId, at: number) => number | undefined;
  stampNewHarvestBatches?: boolean;
  fixedSpiritYieldAt?: (land: FarmLandId, at: number) => number | undefined;
  waiveSeedDebit?: (land: FarmLandId, at: number) => boolean;
  onActivity?: (activity: Activity) => void; onRankHarvest?: (batch: RankBatch) => void;
};
type Result = {land: FarmLandEntity; warehouse: CarryWarehouse; rawHarvestedQuantity: number;
  creditedHarvestQuantity: number; completedCycles: number; harvestCarry?: CarryReceipt};

function applyFixedSpiritYield(baseQuantity: number, bonuses: FormationBonuses, landId: FarmLandId, spiritPercent?: number) {
  if (landId < 1 || landId > 5 || spiritPercent !== 10 && spiritPercent !== 15)
    return applyHarvestYield(baseQuantity, bonuses);
  const { numerator, denominator } = bonuses.harvestYield;
  return applyHarvestYield(baseQuantity, {
    ...bonuses,
    harvestYield: {
      numerator: numerator * 100 + denominator * spiritPercent,
      denominator: denominator * 100
    }
  });
}
function settleFarmerLand(input: CycleInput): FarmerLandSettlement {
  const { farmer, land, now } = input;
  let seedsRemaining = input.seedsAvailable;
  if (!farmer.entitled || !farmer.enabledByLand[land.landId] || !land.accessActive) {
    return { land, seedsRemaining, harvestedQuantity: 0, completedCycles: 0 };
  }
  const def = FARM_V2_LANDS.find((x) => x.id === land.landId);
  if (!def) throw new Error("UNKNOWN_LAND");
  const capacity = def.capacity;
  const growthMs = def.growthHours * 60 * 60 * 1e3;
  function durationAt(start: number) {
    const duration = input.durationAt?.(start) ?? growthMs;
    if (!Number.isSafeInteger(duration) || duration < 1) throw new Error("INVALID_FARMER_GROWTH_DURATION");
    return duration;
  }
  let plantedAt = land.plantedAt;
  let maturesAt = land.maturesAt;
  let lifecycle = land.lifecycle;
  let plantedQuantity = land.plantedQuantity;
  let harvestedQuantity = 0;
  let completedCycles = 0;
  if ((lifecycle === "EMPTY" || lifecycle === "LOCKED") && seedsRemaining >= capacity) {
    if (!input.waiveSeedDebit?.(now)) seedsRemaining -= capacity;
    plantedAt = now;
    maturesAt = now + durationAt(now);
    lifecycle = "GROWING";
    plantedQuantity = capacity;
    input.onPlant?.(now);
    input.onActivity?.({ event: "plant", species: land.landId, quantity: capacity, occurredAt: now });
    return {
      land: { ...land, lifecycle, plantedQuantity, plantedAt, maturesAt },
      seedsRemaining,
      harvestedQuantity,
      completedCycles
    };
  }
  if (lifecycle !== "GROWING" && lifecycle !== "MATURE" || plantedAt === null || maturesAt === null || now < maturesAt) {
    return { land, seedsRemaining, harvestedQuantity, completedCycles };
  }
  input.onHarvest?.(plantedQuantity, maturesAt, plantedAt);
  harvestedQuantity += plantedQuantity;
  completedCycles += 1;
  if (plantedQuantity > 0)
    input.onActivity?.({ event: "harvest", species: land.landId, quantity: plantedQuantity, occurredAt: maturesAt });
  let nextPlantAt = maturesAt;
  while (seedsRemaining >= capacity) {
    if (!input.waiveSeedDebit?.(nextPlantAt)) seedsRemaining -= capacity;
    const nextMaturesAt = nextPlantAt + durationAt(nextPlantAt);
    input.onPlant?.(nextPlantAt);
    input.onActivity?.({ event: "plant", species: land.landId, quantity: capacity, occurredAt: nextPlantAt });
    if (now >= nextMaturesAt) {
      input.onHarvest?.(capacity, nextMaturesAt, nextPlantAt);
      harvestedQuantity += capacity;
      completedCycles += 1;
      input.onActivity?.({ event: "harvest", species: land.landId, quantity: capacity, occurredAt: nextMaturesAt });
      nextPlantAt = nextMaturesAt;
      continue;
    }
    return {
      land: {
        ...land,
        lifecycle: "GROWING",
        plantedQuantity: capacity,
        plantedAt: nextPlantAt,
        maturesAt: nextMaturesAt
      },
      seedsRemaining,
      harvestedQuantity,
      completedCycles
    };
  }
  return {
    land: {
      ...land,
      lifecycle: "EMPTY",
      plantedQuantity: 0,
      plantedAt: null,
      maturesAt: null
    },
    seedsRemaining,
    harvestedQuantity,
    completedCycles
  };
}

// ../qiankun-farm/src/game/v2/farmerLandTransaction.ts
export function executeHistoricFarmerLandTransaction0051(input: Input): Result {
  const landId = input.land.landId;
  const waiveSeedDebit = input.waiveSeedDebit ? (at: number) => input.waiveSeedDebit!(landId, at) : void 0;
  const { harvestCutoverMs, harvestSourceAt } = input;
  const enroll = input.stampNewHarvestBatches !== false;
  const stampVerifiedLinlangOnSow = (warehouse: CarryWarehouse, plantedAt: number): CarryWarehouse => {
    const units = input.linlangYieldUnitsAt?.(landId, plantedAt);
    // Only an authoritative sow-time display snapshot may establish a new rate.
    return units === undefined || units === 0 ? warehouse : stampLinlangYieldBatch(warehouse, landId, plantedAt, units);
  };
  if (harvestCutoverMs !== void 0 && harvestSourceAt) {
    const { land, now, firstFarmEnteredAt } = input;
    const legacyFormation = formationBonuses(input.warehouse, now);
    let warehouse = input.warehouse;
    let wholeLegacy = 0;
    let wholeLinlang = 0;
    let receipt: CarryReceipt | undefined;
    const settlement2 = settleFarmerLand({
      farmer: input.farmer,
      land,
      seedsAvailable: warehouse.seeds[landId],
      now,
      onActivity: input.onActivity,
      onPlant: plantedAt => { warehouse = stampVerifiedLinlangOnSow(warehouse, plantedAt); },
      waiveSeedDebit,
      durationAt: at => input.linlangGrowthDurationAt?.(landId, at) ?? (enroll ? input.growthAt?.(landId, at) : undefined),
      onHarvest: (raw, occurredAt, plantedAt) => {
        const historicSpirit = landId <= 5 ? input.fixedSpiritYieldAt?.(landId, occurredAt) : void 0;
        const stamped = warehouse.harvestSettlementV1?.batchByLand?.[landId]?.plantedAt === plantedAt;
        const plantedSources = enroll && plantedAt >= harvestCutoverMs && !stamped ? harvestSourceAt(landId, plantedAt) : void 0;
        const matureSources = plantedSources || stamped ? harvestSourceAt(landId, occurredAt) : void 0;
        if (stamped && !matureSources) throw new Error("FARM_FARMER_HARVEST_SNAPSHOT_MISSING");
        if ((stamped || plantedSources) && matureSources) {
          const batch = { ...land, plantedAt };
          if (!stamped) warehouse = stampFarmHarvestBatch(warehouse, batch, plantedSources!.planter.harvest);
          const settled = creditFarmHarvestCarry({
            warehouse,
            land: batch,
            rawQuantity: raw,
            firstFarmEnteredAt,
            harvestedAt: occurredAt,
            formationPercentAtHarvest: matureSources.formation.harvest,
            spiritHarvestPercent: historicSpirit
          });
          if (!settled) throw new Error("FARM_FARMER_HARVEST_SNAPSHOT_MISSING");
          const linlang = creditLinlangYield({ warehouse: settled.warehouse, landId, plantedAt, rawQuantity: raw });
          warehouse = linlang.warehouse;
          const credited = settled.creditedQuantity + linlang.creditedQuantity;
          const batchReceipt = addWholeHarvestToReceipt(settled.harvestCarry, linlang.creditedQuantity);
          receipt = receipt ? {
            ...batchReceipt,
            carryIn: receipt.carryIn,
            cropHundredths: receipt.cropHundredths + batchReceipt.cropHundredths,
            creditedQuantity: receipt.creditedQuantity + credited
          } : batchReceipt;
          if (!Number.isSafeInteger(receipt.cropHundredths) || !Number.isSafeInteger(receipt.creditedQuantity))
            throw new Error("FARM_FARMER_HARVEST_OVERFLOW");
          input.onRankHarvest?.({
            occurredAt,
            creditedQuantity: credited,
            newcomerExtraQuantity: isNewbieHarvestWindow(firstFarmEnteredAt, occurredAt) ? raw * 5 : 0
          });
          return;
        }
        const yieldQuantity = applyFixedSpiritYield(raw, legacyFormation, landId, historicSpirit);
        const creditedQuantity = applyNewbieHarvestMultiplier(yieldQuantity, firstFarmEnteredAt, occurredAt);
        const linlang = creditLinlangYield({ warehouse, landId, plantedAt, rawQuantity: raw });
        warehouse = linlang.warehouse;
        wholeLegacy += creditedQuantity;
        // Bonus has been deposited by its own ledger, not via depositHarvest below.
        wholeLinlang += linlang.creditedQuantity;
        input.onRankHarvest?.({ occurredAt, creditedQuantity: creditedQuantity + linlang.creditedQuantity, newcomerExtraQuantity: creditedQuantity - yieldQuantity });
      }
    });
    if (settlement2.land.plantedAt !== land.plantedAt) {
      warehouse = forgetFarmHarvestBatch(warehouse, land);
      const plantedAt = settlement2.land.plantedAt;
      const sources = enroll && plantedAt !== null && plantedAt >= harvestCutoverMs ? harvestSourceAt(landId, plantedAt) : void 0;
      if (sources) {
        warehouse = stampFarmHarvestBatch(warehouse, settlement2.land, sources.planter.harvest);
      }
    }
    return {
      land: settlement2.land,
      warehouse: {
        ...depositHarvest(warehouse, landId, wholeLegacy),
        seeds: { ...warehouse.seeds, [landId]: settlement2.seedsRemaining }
      },
      rawHarvestedQuantity: settlement2.harvestedQuantity,
      creditedHarvestQuantity: wholeLegacy + wholeLinlang + (receipt?.creditedQuantity ?? 0),
      completedCycles: settlement2.completedCycles,
      ...receipt ? { harvestCarry: addWholeHarvestToReceipt(receipt, wholeLegacy + wholeLinlang) } : {}
    };
  }
  let warehouse = input.warehouse;
  const linlangByMaturity = new Map<number, number>();
  const settlement = settleFarmerLand({
    farmer: input.farmer,
    land: input.land,
    seedsAvailable: input.warehouse.seeds[landId],
    now: input.now,
    durationAt: at => input.linlangGrowthDurationAt?.(landId, at),
    onActivity: input.onActivity,
    onPlant: plantedAt => { warehouse = stampVerifiedLinlangOnSow(warehouse, plantedAt); },
    // A batch without a matching authoritative sow-time stamp never gains a rate here.
    onHarvest: (rawQuantity, occurredAt, plantedAt) => {
      const linlang = creditLinlangYield({ warehouse, landId, plantedAt, rawQuantity });
      warehouse = linlang.warehouse;
      if (linlang.creditedQuantity > 0) linlangByMaturity.set(occurredAt, linlang.creditedQuantity);
    },
    waiveSeedDebit
  });
  const bonuses = formationBonuses(input.warehouse, input.now);
  let creditedHarvestQuantity = 0;
  if (settlement.completedCycles > 0 && input.land.maturesAt !== null) {
    const growthMs = FARM_V2_LANDS.find((x) => x.id === landId)!.growthHours * 36e5;
    const capacity = FARM_V2_LANDS.find((x) => x.id === landId)!.capacity;
    const spiritAt = landId === 6 ? void 0 : input.fixedSpiritYieldAt;
    const yieldAt = (base: number, occurredAt: number) => applyFixedSpiritYield(base, bonuses, landId, spiritAt?.(landId, occurredAt));
    const firstYield = yieldAt(input.land.plantedQuantity, input.land.maturesAt);
    const firstCredit = applyNewbieHarvestMultiplier(
      firstYield,
      input.firstFarmEnteredAt,
      input.land.maturesAt
    );
    const later = settlement.completedCycles - 1;
    const end = input.firstFarmEnteredAt + 7 * 24 * 36e5;
    const blessed = Math.max(
      0,
      Math.min(later, Math.ceil((end - input.land.maturesAt) / growthMs) - 1)
    );
    const nextYield = applyHarvestYield(capacity, bonuses);
    creditedHarvestQuantity = spiritAt ? firstCredit : firstCredit + nextYield * (blessed * 6 + later - blessed);
    if (firstCredit > 0) input.onRankHarvest?.({
      occurredAt: input.land.maturesAt,
      creditedQuantity: firstCredit + (linlangByMaturity.get(input.land.maturesAt) ?? 0),
      newcomerExtraQuantity: firstCredit - firstYield
    });
    if (spiritAt || input.onRankHarvest) for (let i = 1; i <= later; i++) {
      const occurredAt = input.land.maturesAt + i * growthMs;
      const batchYield = spiritAt ? yieldAt(capacity, occurredAt) : nextYield;
      const newcomerExtraQuantity = i <= blessed ? batchYield * 5 : 0;
      const batchCredit = batchYield + newcomerExtraQuantity;
      if (spiritAt) creditedHarvestQuantity += batchCredit;
      input.onRankHarvest?.({
        occurredAt,
        creditedQuantity: batchCredit + (linlangByMaturity.get(occurredAt) ?? 0),
        newcomerExtraQuantity
      });
    }
  }
  return {
    land: settlement.land,
    warehouse: {
      ...depositHarvest(warehouse, landId, creditedHarvestQuantity),
      seeds: {
        ...input.warehouse.seeds,
        [landId]: settlement.seedsRemaining
      }
    },
    rawHarvestedQuantity: settlement.harvestedQuantity,
    creditedHarvestQuantity: creditedHarvestQuantity + [...linlangByMaturity.values()].reduce((n, value) => n + value, 0),
    completedCycles: settlement.completedCycles
  };
}
