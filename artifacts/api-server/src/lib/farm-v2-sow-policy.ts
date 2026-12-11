import { additiveFarmHarvestEnabled } from "./farm-v2-harvest-policy";
import { executeSowTransaction } from "../../../qiankun-farm/src/game/v2/farmActionTransactions";

type SowInput = Omit<Parameters<typeof executeSowTransaction>[0], "additivePlanterGrowth" | "additiveHarvest">;

/** Server-controlled opt-in; old deployments and client inputs cannot activate it. */
export function executeAuthenticatedFarmV2Sow(input: SowInput) {
  return executeSowTransaction({
    ...input,
    additiveHarvest: additiveFarmHarvestEnabled(),
    additivePlanterGrowth: process.env.FARM_V2_PLANTER_GROWTH_ENABLED === "1",
  });
}
