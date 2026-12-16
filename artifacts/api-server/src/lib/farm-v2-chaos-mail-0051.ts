// Reconstructed from the archived 0051 server bundle; database implementation remains separate.
 type Query = (sql: string, params: string[]) => Promise<{ rows: Array<Record<string, any>> }>;
// src/lib/farm-v2-ordinary-chaos-mail.ts
var member = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
var routines = {
  mode: "farm_v2_rewards.ordinary_chaos_inbox_mode()",
  queue: "farm_v2_rewards.queue_ordinary_chaos(text)",
  sweep: "farm_v2_rewards.sweep_ordinary_chaos_inbox(integer)"
};
var validMode = (v: unknown) => v === "legacy" || v === "inbox" || v === "paused";
var int = (n: unknown, max: number) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max;
function object(x: unknown) {
  return x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, any> : void 0;
}
export function createOrdinaryChaosMailbox(query: Query) {
  async function capability(key: keyof typeof routines) {
    const r = await query("select routine is not null as installed, coalesce(has_function_privilege(current_user,routine,'EXECUTE'),false) as allowed from (select to_regprocedure('" + routines[key] + "') as routine) f", []);
    if (r.rows[0]?.allowed === true) return "allowed";
    return r.rows[0]?.installed === false ? "absent" : "unavailable";
  }
  async function mode(knownQueueAbsent = false) {
    const permit = await capability("mode");
    if (permit === "unavailable") return "unavailable";
    if (permit === "absent") return knownQueueAbsent || await capability("queue") === "absent" ? "legacy" : "unavailable";
    const val = (await query("select farm_v2_rewards.ordinary_chaos_inbox_mode() as result", [])).rows[0]?.result;
    if (!validMode(val)) throw new Error("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
    return val;
  }
  return {
    mode: () => mode(),
    async queue(authenticatedUserId: string) {
      if (!member.test(authenticatedUserId)) throw new Error("AUTH_REQUIRED");
      const permit = await capability("queue");
      if (permit !== "allowed") {
        if (permit === "absent" && await mode(true) === "legacy") return { status: "legacy" };
        throw new Error("FARM_ORDINARY_CHAOS_MAIL_UNAVAILABLE");
      }
      const val = object((await query("select farm_v2_rewards.queue_ordinary_chaos($1) as result", [authenticatedUserId])).rows[0]?.result);
      const s = val?.status;
      if (s === "legacy" || s === "paused" || s === "ineligible" || s === "busy" || s === "unverified_identity") return { status: s };
      if (val && s === "inbox" && int(val?.queued, 23) && int(val?.pendingInbox, Number.MAX_SAFE_INTEGER) && val.queued <= val.pendingInbox)
        return { status: s, queued: val.queued, pendingInbox: val.pendingInbox };
      throw new Error("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
    },
    async sweep() {
      const permit = await capability("sweep");
      if (permit !== "allowed") {
        if (permit === "absent" && await mode() === "legacy") return void 0;
        throw new Error("FARM_ORDINARY_CHAOS_MAIL_UNAVAILABLE");
      }
      const val = object((await query("select farm_v2_rewards.sweep_ordinary_chaos_inbox(5) as result", [])).rows[0]?.result);
      if (val && (validMode(val.status) || val.status === "busy") && int(val?.processed, 5) && int(val?.failed, 5) && val.processed + val.failed <= 5)
        return { status: val.status, processed: val.processed, failed: val.failed };
      throw new Error("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
    }
  };
}

// src/lib/farm-v2-planter-rewards.ts
export const FarmPlanterRewardError = class extends Error {
  status: number;
  constructor(status: number, reason: string) {
    super(reason);
    this.status = status;
  }
};
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
var PLAN_LIMIT = 720 * 36e5;
var grades = ["\u9EC3", "\u7384", "\u5730", "\u5929", "\u4ED9", "\u795E"];
var rec = (value: unknown) => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : void 0;
var int2 = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
var signature = {
  earth: "farm_v2_rewards.redeem_earth_pot_voucher(text,uuid)",
  earthBalance: "farm_v2_rewards.read_earth_pot_voucher_balance(text)",
  chaos: "farm_v2_rewards.settle_chaos_crystal(text,boolean)",
  chaosInboxSweep: "farm_v2_rewards.sweep_chaos_crystal_inbox(integer)"
};
export function createFarmPlanterRewards(query: Query) {
  function trustedActor(userId: string) {
    if (!userId.trim()) throw new FarmPlanterRewardError(401, "AUTH_REQUIRED");
    return userId;
  }
  async function enabled(routine: keyof typeof signature) {
    const { rows: rows2 } = await query("select coalesce(has_function_privilege(current_user,to_regprocedure('" + signature[routine] + "'),'EXECUTE'),false) as enabled", []);
    return rows2[0]?.enabled === true;
  }
  return {
    async sweepChaosInbox() {
      if (!await enabled("chaosInboxSweep")) return void 0;
      const { rows: rows2 } = await query("select farm_v2_rewards.sweep_chaos_crystal_inbox(5) as result", []);
      const receipt = rec(rows2[0]?.result);
      if (!receipt || !["ready", "paused", "busy"].includes(String(receipt.status)) || !int2(receipt.processed) || !int2(receipt.failed) || receipt.processed + receipt.failed > 5) {
        throw new Error("FARM_CRYSTAL_INBOX_BAD_SWEEP_RECEIPT");
      }
      return { status: receipt.status, processed: receipt.processed, failed: receipt.failed };
    },
    async readEarthBalance(authenticatedUserId: string) {
      const userId = trustedActor(authenticatedUserId);
      if (!await enabled("earthBalance")) return void 0;
      const { rows: rows2 } = await query("select farm_v2_rewards.read_earth_pot_voucher_balance($1) as result", [userId]);
      const receipt = rec(rows2[0]?.result);
      if (receipt?.status === "unverified_identity") throw new FarmPlanterRewardError(409, "AUTH_REQUIRED");
      if (receipt?.status !== "ready" || !int2(receipt.quantity)) throw new Error("FARM_EARTH_VOUCHER_UNEXPECTED_BALANCE");
      return receipt.quantity;
    },
    async redeemEarth(authenticatedUserId: string, body: unknown, header: unknown) {
      const userId = trustedActor(authenticatedUserId);
      const input = rec(body);
      const requestId = input?.requestId;
      if (!input || Object.keys(input).length !== 1 || typeof requestId !== "string" || !ID.test(requestId) || header !== requestId) {
        throw new FarmPlanterRewardError(400, "INVALID_FARM_RANDOM_POT_REQUEST");
      }
      if (!await enabled("earth")) throw new FarmPlanterRewardError(404, "FARM_RANDOM_POT_NOT_OPEN");
      const { rows: rows2 } = await query("select farm_v2_rewards.redeem_earth_pot_voucher($1,$2::uuid) as result", [userId, requestId]);
      const receipt = rec(rows2[0]?.result);
      if (receipt?.status === "redeemed" || receipt?.status === "already_redeemed") {
        const item = rec(receipt.reward);
        if (item?.grade === "\u5730" && typeof item.id === "string" && item.id.length && int2(item.species) && item.species >= 1 && item.species <= 6) return receipt;
      } else if (receipt?.status === "missing_item" || receipt?.status === "unverified_identity" || receipt?.status === "recovery_required") return receipt;
      throw new Error("FARM_EARTH_VOUCHER_UNEXPECTED_RECEIPT");
    },
    async settleChaos(authenticatedUserId: string) {
      const userId = trustedActor(authenticatedUserId);
      if (!await enabled("chaos")) return { status: "not_active" };
      const { rows: rows2 } = await query("select farm_v2_rewards.settle_chaos_crystal($1,false) as result", [userId]);
      const receipt = rec(rows2[0]?.result);
      if (receipt?.status === "unverified_identity" || receipt?.status === "not_active") return receipt;
      if (receipt?.status === "ready" || receipt?.status === "recovery_required") {
        const grade = receipt.displayedGrade;
        const reward = rec(receipt.cycleRewards);
        const known = typeof grade === "string" && grades.includes(grade);
        if ((grade === null && receipt.cycleRewards === null || known && int2(reward?.chaosSeeds) && int2(reward?.earthPotVouchers)) && int2(receipt.remainingActiveMs) && receipt.remainingActiveMs <= PLAN_LIMIT && int2(receipt.completedCycles) && int2(receipt.pendingCycles) && int2(receipt.deliveredCycles)) {
          const delivery = receipt.mailDelivery;
          const mailDelivery = delivery === "paused" ? "paused" : receipt.status === "recovery_required" || delivery === "delayed" ? "delayed" : delivery === "active" ? "active" : "unknown";
          return { ...receipt, mailDelivery };
        }
      }
      throw new Error("FARM_CHAOS_CRYSTAL_UNEXPECTED_RECEIPT");
    }
  };
}




