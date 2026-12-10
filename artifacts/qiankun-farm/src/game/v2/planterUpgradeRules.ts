import { planterUpgradeTiers, type PlanterUpgradeItem } from "./farmV2ApiClient";
export type { PlanterUpgradeItem };

export const planterUpgradeRules = {
  yellow_upgrade: {name:"黃級盆栽升級符",...planterUpgradeTiers.yellow_upgrade,file:"yellow-upgrade.webp",source:"第 9 日簽到獎勵。"},
  mystic_upgrade: {name:"玄級盆栽升級符",...planterUpgradeTiers.mystic_upgrade,file:"mystic-upgrade.webp",source:"第 19、26 日簽到獎勵。"},
  earth_upgrade: {name:"地級盆栽升級符",...planterUpgradeTiers.earth_upgrade,file:null,source:undefined},
} as const;

export function isPlanterUpgradeItem(item: string): item is PlanterUpgradeItem {
  return Object.prototype.hasOwnProperty.call(planterUpgradeRules,item);
}
