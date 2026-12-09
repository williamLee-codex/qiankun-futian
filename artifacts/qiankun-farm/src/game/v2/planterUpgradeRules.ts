export const planterUpgradeRules = {
  yellow_upgrade: {name:"黃級盆栽升級符",from:"黃",to:"玄",file:"yellow-upgrade.webp",source:"第 9 日簽到獎勵。"},
  mystic_upgrade: {name:"玄級盆栽升級符",from:"玄",to:"地",file:"mystic-upgrade.webp",source:"第 19、26 日簽到獎勵。"},
  earth_upgrade: {name:"地級盆栽升級符",from:"地",to:"天",file:null,source:undefined},
} as const;

export type PlanterUpgradeItem = keyof typeof planterUpgradeRules;
export function isPlanterUpgradeItem(item: string): item is PlanterUpgradeItem {
  return Object.prototype.hasOwnProperty.call(planterUpgradeRules,item);
}
