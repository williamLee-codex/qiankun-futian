import type { FarmActionState } from "./farmActionTransactions";
import { addWholeHarvestToReceipt, creditFarmHarvestCarry, forgetFarmHarvestBatch } from "./farmHarvestCarry";
import { applyHarvestYield, formationBonuses } from "./formationEffects";
import { creditLinlangYield, type LinlangYieldWarehouse } from "./linlangYieldBonus";
import { harvestMatureLand, settleLandMaturity } from "./landRuntime";
import { recordMissionEvent } from "./missionRuntime";
import { applyNewbieHarvestMultiplier, isNewbieHarvestWindow } from "./timeRuntime";
import { depositHarvest } from "./warehouseRuntime";

/** Release 0051 pure owner-settlement projection. The caller must supply
 * trusted spirit evidence and the already-determined stamped batch mode. */
export function executeOwnerHarvest0051(input: {
  state: FarmActionState;
  firstFarmEnteredAt: number;
  now: number;
  additiveHarvest?: boolean;
  fixedSpiritYieldPercent?: number;
}) {
  const matureLand = settleLandMaturity(input.state.land, input.now);
  const harvested = harvestMatureLand(matureLand);
  const additive = input.additiveHarvest ? creditFarmHarvestCarry({
    warehouse: input.state.warehouse,
    land: matureLand,
    rawQuantity: harvested.harvestedQuantity,
    firstFarmEnteredAt: input.firstFarmEnteredAt,
    harvestedAt: input.now,
    spiritHarvestPercent: input.fixedSpiritYieldPercent,
  }) : null;

  let warehouse, creditedQuantity, newcomerExtraQuantity;
  if (additive) {
    ({ warehouse, creditedQuantity } = additive);
    newcomerExtraQuantity = isNewbieHarvestWindow(input.firstFarmEnteredAt, input.now)
      ? harvested.harvestedQuantity * 5 : 0;
  } else {
    const bonuses = formationBonuses(input.state.warehouse, input.now);
    const spirit = input.fixedSpiritYieldPercent;
    const { numerator, denominator } = bonuses.harvestYield;
    const legacyBonus = matureLand.landId <= 5 && (spirit === 10 || spirit === 15)
      ? { ...bonuses, harvestYield: { numerator: numerator * 100 + denominator * spirit, denominator: denominator * 100 } }
      : bonuses;
    const withYield = applyHarvestYield(harvested.harvestedQuantity, legacyBonus);
    creditedQuantity = applyNewbieHarvestMultiplier(withYield, input.firstFarmEnteredAt, input.now);
    newcomerExtraQuantity = creditedQuantity - withYield;
    warehouse = depositHarvest(
      forgetFarmHarvestBatch(input.state.warehouse, matureLand), matureLand.landId, creditedQuantity,
    );
  }

  // The Linlang yield rate was fixed when this batch was sown; it is credited
  // once on the raw harvested quantity and never re-read from the live display.
  const yieldCredit = creditLinlangYield({
    warehouse: warehouse as LinlangYieldWarehouse,
    landId: matureLand.landId,
    plantedAt: matureLand.plantedAt,
    rawQuantity: harvested.harvestedQuantity,
  });
  warehouse = yieldCredit.warehouse;
  creditedQuantity += yieldCredit.creditedQuantity;
  const harvestCarry = additive
    ? addWholeHarvestToReceipt(additive.harvestCarry, yieldCredit.creditedQuantity)
    : undefined;

  return {
    land: harvested.land,
    warehouse,
    missions: recordMissionEvent(input.state.missions, "HARVEST", input.now),
    creditedQuantity,
    newcomerExtraQuantity,
    ...(harvestCarry ? { harvestCarry } : {}),
  };
}
