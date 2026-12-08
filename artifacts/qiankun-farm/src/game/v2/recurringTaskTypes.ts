export type FarmTaskPeriod = "daily" | "weekly";
export type FarmTaskId = "plant" | "harvest" | "trade" | "visit" | "borrow" | "feed" | "talisman" | "synthesize" | "assist" | "all";
export type FarmTaskRewardItem = "coins" | "farm_protection_1h" | "double_harvest" | "instant_harvest" | "random_yellow_pot" | "spirit_sand" | "jade_marrow";
export type FarmRecurringTask = {
  id: FarmTaskId;
  target: number;
  progress: number;
  complete: boolean;
  eligible: boolean;
  claimed: boolean;
  available: boolean;
  reward: { item: FarmTaskRewardItem; quantity: number };
};
export type FarmRecurringTaskSnapshot = {
  status: "legacy" | "ready" | "claimed" | "already_claimed" | "locked" | "period_changed" | "unverified_identity" | "not_initialized" | "recovery_required" | "invalid_claim" | "inventory_overflow";
  dailyKey: string;
  weeklyKey: string;
  weeklyLegacy?: boolean;
  weeklyClaimOpen?: boolean;
  daily: FarmRecurringTask[];
  weekly: FarmRecurringTask[];
  hasUnclaimed: boolean;
};
export type FarmRecurringTaskClaim = (period: FarmTaskPeriod, taskId: FarmTaskId, periodKey: string) => Promise<FarmRecurringTaskSnapshot>;
