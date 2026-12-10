type UpgradeRule<From extends string, To extends string> = {
  readonly name: string;
  readonly from: From;
  readonly to: To;
  readonly file: string | null;
  readonly source?: string;
};
export declare const planterUpgradeRules: Readonly<{
  yellow_upgrade: UpgradeRule<"黃", "玄">;
  mystic_upgrade: UpgradeRule<"玄", "地">;
  earth_upgrade: UpgradeRule<"地", "天">;
}>;
export type PlanterUpgradeItem = keyof typeof planterUpgradeRules;
export declare function isPlanterUpgradeItem(item: string): item is PlanterUpgradeItem;
