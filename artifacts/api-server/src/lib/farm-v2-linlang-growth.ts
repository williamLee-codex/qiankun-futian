import { readFieldBonusSources, totalFieldBonusPercent } from "../../../qiankun-farm/src/game/v2/farmAdditiveFieldBonuses";
import { executeSowTransaction, type FarmActionState } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import { formationBonuses, type FormationBonuses } from "../../../qiankun-farm/src/game/v2/formationEffects";
import { workshopState, type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { stampLinlangYieldBatch, type LinlangYieldWarehouse } from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";
import type { FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import { verifiedLinlangDisplayBonus } from "./farm-v2-linlang-display";

type Rate = FormationBonuses["growthSpeed"];

/** Add exact half-percent units to the existing speed ratio, before rounding duration. */
export function addLinlangGrowthSpeed(existing: Rate, halfUnits: number): Rate {
  if (halfUnits === 0) return existing;
  const numerator = existing.numerator * 200 + halfUnits * existing.denominator;
  const denominator = existing.denominator * 200;
  let a = numerator;
  let b = denominator;
  while (b !== 0) [a,b] = [b,a%b];
  return {numerator:numerator/a, denominator:denominator/a};
}

/** Run only when sowing a new batch, using the warehouse held by the existing player lock. */
export function executeLinlangSowTransaction(input: {
  state: FarmActionState;
  now: number;
  display: unknown;
  growth: unknown;
  additiveHarvest?: boolean;
  lockLinlangYield?: boolean;
  waiveSeedDebit?: (landId: FarmLandId, plantedAt:number)=>boolean;
}): FarmActionState {
  const {state, now} = input;
  const halfUnits = linlangGrowthUnitsForDisplay(state.warehouse, input.display, input.growth);
  const formation=formationBonuses(state.warehouse,now);
  const existing=input.additiveHarvest ? {
    numerator:100+totalFieldBonusPercent(readFieldBonusSources(state.warehouse,state.land.landId,now,formation)).growth,
    denominator:100,
  } : formation.growthSpeed;
  const result=executeSowTransaction({state,now,growthSpeed:addLinlangGrowthSpeed(existing,halfUnits),
    additiveHarvest:input.additiveHarvest,waiveSeedDebit:input.waiveSeedDebit});
  if(!input.lockLinlangYield) return result;
  return {...result,warehouse:stampSownLinlangYield({
    warehouse:result.warehouse,land:result.land,display:input.display,
  }) as FarmActionState["warehouse"]};
}

/**
 * Fixes the yield rate for the batch that was just sown. Runs under the same
 * player lock as the sow transaction; a later display change cannot alter it.
 */
export function linlangYieldUnitsForDisplay(warehouse: unknown, display: unknown): number {
  if (display !== "1") return 0;
  const workshop = workshopState(warehouse as WorkshopWarehouse);
  if (workshop.decorMode !== "auto" && workshop.decorMode !== "manual") return 0;
  return verifiedLinlangDisplayBonus(workshop, true).yieldPct * 2;
}

export function linlangGrowthUnitsForDisplay(warehouse: WorkshopWarehouse, display: unknown, growth: unknown): number {
  if (display !== "1" || growth !== "1") return 0;
  const workshop = workshopState(warehouse);
  if (workshop.decorMode !== "auto" && workshop.decorMode !== "manual") return 0;
  return verifiedLinlangDisplayBonus(workshop, true).speedPct * 2;
}

export function stampSownLinlangYield(input: {
  warehouse: unknown;
  land: { landId: FarmLandId; plantedAt: number | null };
  display: unknown;
}): unknown {
  const { warehouse, land, display } = input;
  if (land.plantedAt === null) return warehouse;
  const units = linlangYieldUnitsForDisplay(warehouse, display);
  if (units <= 0) return warehouse;
  return stampLinlangYieldBatch(
    warehouse as LinlangYieldWarehouse, land.landId, land.plantedAt, units,
  );
}
