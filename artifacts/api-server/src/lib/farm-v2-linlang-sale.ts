import type { FarmCurrency } from "../../../qiankun-farm/src/game/v2/canonicalEconomyData";
import {
  applyCoinReward, type FormationBonuses,
} from "../../../qiankun-farm/src/game/v2/formationEffects";
import {
  workshopState, type WorkshopWarehouse,
} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { verifiedLinlangDisplayBonus } from "./farm-v2-linlang-display";

/** Fresh quote under the existing warehouse lock only. Replays use the saved wallet intent. */
export function quoteLinlangCropSale(input: {
  warehouse: WorkshopWarehouse;
  currency: FarmCurrency;
  base: number;
  formation: FormationBonuses;
  display: unknown;
  sale: unknown;
}): number {
  const { currency, base, formation, warehouse } = input;
  if (currency !== "coins") return base;
  const legacy = () => applyCoinReward(base, formation);
  if (input.display !== "1" || input.sale !== "1") return legacy();
  const state = workshopState(warehouse);
  if (state.decorMode !== "auto" && state.decorMode !== "manual") return legacy();
  const halfUnits = verifiedLinlangDisplayBonus(state, true).salePct * 2;
  if (halfUnits === 0) return legacy();
  if (!Number.isSafeInteger(base) || base < 0) throw new Error("INVALID_COIN_REWARD");
  const { numerator, denominator } = formation.coinReward;
  // 0.5% is exactly 1/200; add to the formation ratio before one rounding.
  const oldDenominator = BigInt(denominator);
  const commonDenominator = oldDenominator * 200n;
  const fullNumerator = BigInt(numerator) * 200n + BigInt(halfUnits) * oldDenominator;
  const result = Number((BigInt(base) * fullNumerator + commonDenominator - 1n) / commonDenominator);
  if (!Number.isSafeInteger(result)) throw new Error("INVALID_COIN_REWARD");
  return result;
}
