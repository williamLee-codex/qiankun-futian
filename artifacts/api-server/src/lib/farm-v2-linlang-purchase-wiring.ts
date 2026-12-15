import { RELEASED_DECOR } from "../../../qiankun-farm/src/game/v2/decorCatalog";
import { LINLANG_SERIES_ITEMS } from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import { workshopPublicState, workshopState, type WorkshopWarehouse, type WorkshopCommand } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { planLinlangPurchase } from "./farm-v2-linlang-purchase";

const legacyIds = new Set<string>(RELEASED_DECOR.map(item => item.id));
const expandedIds = new Set<string>(LINLANG_SERIES_ITEMS.map(item => item.id).filter(id => !legacyIds.has(id)));

// Called under the authoritative warehouse lock; the bank must use the same
// transaction so no remote wallet fallback can approve net cost alone.
export function planExpandedLinlangPurchase(
  before: WorkshopWarehouse,
  command: WorkshopCommand,
  assetId: string,
  now: number,
  flag: unknown,
  sameTransactionCoins: boolean,
) {
  if (flag !== "1" || command.kind !== "buyDecor" || !expandedIds.has(command.catalogId)) return;
  if (!sameTransactionCoins) throw new Error("FARM_LINLANG_ATOMIC_COINS_REQUIRED");
  const plan = planLinlangPurchase(workshopState(before), command.catalogId, assetId, now);
  const warehouse = { ...before, workshop: plan.state };
  return { warehouse, ...workshopPublicState(warehouse), cost: plan.cost, reward: plan.reward,
    referenceId: plan.referenceId, requiredGrossCoins: plan.cost };
}
