import type { Router } from "express";

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: { [key: string]: unknown }[] }>;
const voucherId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const routines = {
  yellow: "redeem_random_yellow_pot",
  earth: "redeem_earth_pot_voucher",
} as const;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;

// Reconstructed from the released 0051 API. No local reward logic: each
// existing DB routine owns atomic deduction, grant and receipt/replay.
export function mountFarmV2PlanterVouchers(router: Router, query: Query, chaosMailOn: () => boolean) {
  for (const [grade, routine] of Object.entries(routines)) {
    router.post("/farm/v2/consumables/random-" + grade + "-pot", async (req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      const actor = String(res.locals.authenticatedUserId ?? "").trim();
      const error = (status: number, reason: string) => res.status(status).json({error: reason});
      if (grade === "earth" && !chaosMailOn()) return error(404, "FARM_CHAOS_MAIL_DISABLED");
      if (grade === "earth" && !actor) return error(401, "AUTH_REQUIRED");
      const input = record(req.body);
      const requestId = input?.requestId;
      if (!input || Object.keys(input).length !== 1 || typeof requestId !== "string" ||
          !voucherId.test(requestId) || req.header("x-request-id") !== requestId)
        return error(400, "INVALID_FARM_RANDOM_POT_REQUEST");
      if (!actor) return error(401, "AUTH_REQUIRED");
      try {
        const capability = await query("select coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards." + routine + "(text,uuid)'),'EXECUTE'),false) as enabled");
        if (capability.rows[0]?.enabled !== true) return error(404, "FARM_RANDOM_POT_NOT_OPEN");
        const result = record((await query("select farm_v2_rewards." + routine + "($1,$2::uuid) as result", [actor, requestId])).rows[0]?.result);
        if (!result) throw new Error(grade === "yellow" ? "FARM_RANDOM_POT_UNEXPECTED_RECEIPT" : "FARM_EARTH_VOUCHER_UNEXPECTED_RECEIPT");
        if (grade === "yellow") {
          if (["redeemed", "already_redeemed", "missing_item", "unverified_identity"].includes(String(result.status)))
            return res.json(result);
          throw new Error("FARM_RANDOM_POT_UNEXPECTED_RECEIPT");
        }
        if (["missing_item", "unverified_identity", "recovery_required"].includes(String(result.status)))
          return res.json(result);
        const reward = record(result.reward);
        if ((result.status === "redeemed" || result.status === "already_redeemed") && reward?.grade === "地" &&
            typeof reward.id === "string" && reward.id.length > 0 && typeof reward.species === "number" &&
            Number.isSafeInteger(reward.species) && reward.species >= 1 && reward.species <= 6)
          return res.json(result);
        throw new Error("FARM_EARTH_VOUCHER_UNEXPECTED_RECEIPT");
      } catch (e) {
        const cause = e as {message?: string; cause?: {message?:string}};
        const reason = cause?.cause?.message ?? cause?.message;
        if (grade === "yellow" && (reason === "WORKSHOP_RECOVERY_REQUIRED" || reason === "FARM_RANDOM_POT_INVALID_WORKSHOP"))
          return error(409, reason);
        return next(e);
      }
    });
  }
}
