type Row = Record<string, unknown>;
type Query = (sql: string, params: string[]) => Promise<{rows: Row[]}>;

export class FarmPlanterRewardError extends Error {
  readonly status: number;
  constructor(status: number, reason: string) {
    super(reason);
    this.status = status;
  }
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PLAN_LIMIT = 720 * 3600000;
const grades = ["黃", "玄", "地", "天", "仙", "神"];
const rec = (value: unknown): Row | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : undefined;
const int = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const signature = {
  earth: "farm_v2_rewards.redeem_earth_pot_voucher(text,uuid)",
  earthBalance: "farm_v2_rewards.read_earth_pot_voucher_balance(text)",
  chaos: "farm_v2_rewards.settle_chaos_crystal(text,boolean)",
  chaosInboxSweep: "farm_v2_rewards.sweep_chaos_crystal_inbox(integer)",
} as const;

export function createFarmPlanterRewards(query: Query) {
  function trustedActor(userId: string) {
    if (!userId.trim()) throw new FarmPlanterRewardError(401, "AUTH_REQUIRED");
    return userId;
  }
  async function enabled(routine: keyof typeof signature) {
    const {rows} = await query("select coalesce(has_function_privilege(current_user,to_regprocedure('" + signature[routine] + "'),'EXECUTE'),false) as enabled", []);
    return rows[0]?.enabled === true;
  }
  return {
    async sweepChaosInbox() {
      if (!await enabled("chaosInboxSweep")) return undefined;
      const {rows} = await query("select farm_v2_rewards.sweep_chaos_crystal_inbox(5) as result", []);
      const receipt = rec(rows[0]?.result);
      if (!receipt || !["ready","paused","busy"].includes(String(receipt.status)) ||
          !int(receipt.processed) || !int(receipt.failed) || receipt.processed + receipt.failed > 5) {
        throw new Error("FARM_CRYSTAL_INBOX_BAD_SWEEP_RECEIPT");
      }
      return {status:receipt.status,processed:receipt.processed,failed:receipt.failed};
    },
    async readEarthBalance(authenticatedUserId: string) {
      const userId = trustedActor(authenticatedUserId);
      if (!await enabled("earthBalance")) return undefined;
      const {rows} = await query("select farm_v2_rewards.read_earth_pot_voucher_balance($1) as result", [userId]);
      const receipt = rec(rows[0]?.result);
      if (receipt?.status === "unverified_identity") throw new FarmPlanterRewardError(409, "AUTH_REQUIRED");
      if (receipt?.status !== "ready" || !int(receipt.quantity)) throw new Error("FARM_EARTH_VOUCHER_UNEXPECTED_BALANCE");
      return receipt.quantity;
    },
    async redeemEarth(authenticatedUserId: string, body: unknown, header?: string) {
      const userId = trustedActor(authenticatedUserId);
      const input = rec(body);
      const requestId = input?.requestId;
      if (!input || Object.keys(input).length !== 1 || typeof requestId !== "string" || !ID.test(requestId) || header !== requestId) {
        throw new FarmPlanterRewardError(400, "INVALID_FARM_RANDOM_POT_REQUEST");
      }
      if (!await enabled("earth")) throw new FarmPlanterRewardError(404, "FARM_RANDOM_POT_NOT_OPEN");
      const {rows} = await query("select farm_v2_rewards.redeem_earth_pot_voucher($1,$2::uuid) as result", [userId, requestId]);
      const receipt = rec(rows[0]?.result);
      if (receipt?.status === "redeemed" || receipt?.status === "already_redeemed") {
        const item = rec(receipt.reward);
        if (item?.grade === "地" && typeof item.id === "string" && item.id.length &&
            int(item.species) && item.species >= 1 && item.species <= 6) return receipt;
      } else if (receipt?.status === "missing_item" || receipt?.status === "unverified_identity" ||
                 receipt?.status === "recovery_required") return receipt;
      throw new Error("FARM_EARTH_VOUCHER_UNEXPECTED_RECEIPT");
    },
    async settleChaos(authenticatedUserId: string) {
      const userId = trustedActor(authenticatedUserId);
      if (!await enabled("chaos")) return {status:"not_active"};
      // Keep earned cycles pending: assets are delivered only by claiming the inbox attachment.
      const {rows} = await query("select farm_v2_rewards.settle_chaos_crystal($1,false) as result", [userId]);
      const receipt = rec(rows[0]?.result);
      if (receipt?.status === "unverified_identity" || receipt?.status === "not_active") return receipt;
      if (receipt?.status === "ready" || receipt?.status === "recovery_required") {
        const grade = receipt.displayedGrade;
        const reward = rec(receipt.cycleRewards);
        const known = typeof grade === "string" && grades.includes(grade);
        if ((grade === null && receipt.cycleRewards === null || known && int(reward?.chaosSeeds) && int(reward?.earthPotVouchers)) &&
            int(receipt.remainingActiveMs) && receipt.remainingActiveMs <= PLAN_LIMIT &&
            int(receipt.completedCycles) && int(receipt.pendingCycles) && int(receipt.deliveredCycles)) return receipt;
      }
      throw new Error("FARM_CHAOS_CRYSTAL_UNEXPECTED_RECEIPT");
    },
  };
}
