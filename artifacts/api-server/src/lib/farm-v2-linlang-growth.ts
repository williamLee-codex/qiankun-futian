import { executeSowTransaction, type FarmActionState } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";
import { formationBonuses, type FormationBonuses } from "../../../qiankun-farm/src/game/v2/formationEffects";
import { workshopState } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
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
}): FarmActionState {
  const {state, now} = input;
  if (input.display === "1" && input.growth === "1") {
    const workshop = workshopState(state.warehouse);
    if (workshop.decorMode === "auto" || workshop.decorMode === "manual") {
      const halfUnits = verifiedLinlangDisplayBonus(workshop, true).speedPct * 2;
      if (halfUnits > 0) {
        const formation = formationBonuses(state.warehouse, now);
        return executeSowTransaction({
          state, now,
          growthSpeed: addLinlangGrowthSpeed(formation.growthSpeed, halfUnits),
        });
      }
    }
  }
  return executeSowTransaction({state, now});
}
