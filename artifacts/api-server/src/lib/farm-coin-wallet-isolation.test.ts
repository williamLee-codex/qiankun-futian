import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 福田金幣一律入福田錢包。唯一允許碰中央金幣的程式是玩家主動的
 * `farm_v2_bank.transfer`（金幣轉換）。這支測試是防線：新增任何
 * `core_wallet_apply_transaction(..., 'coin', 'credit', ...)` 都會失敗。
 */
const ROOTS = ["lib/db/migrations", "artifacts/api-server/docs/sql"];
const SANCTIONED = new Set(["farm_v2_bank.transfer"]);
/** 已存在的違規，只能減少不能增加；修好一項就把它從清單刪掉。 */
const BASELINE = new Set([
  "0006_farm_v2_coin_compensation.sql:public.farm_v2_post_coin_compensation",
  "0010_farm_v2_compensation_takeover.sql:public.farm_v2_post_coin_compensation",
  "0014_farm_v2_production_incremental.sql:public.farm_v2_post_coin_compensation",
  "0014_farm_v2_production_incremental.sql:public.farm_v2_signin_claim_coin_day",
  "0014_farm_v2_production_incremental.sql:public.farm_v2_signin_claim_perfect",
  "0014_farm_v2_production_incremental.sql:public.farm_v2_signin_makeup_coin_day",
  "farm-v2-recurring-tasks-install.sql:farm_v2_rewards.recurring_tasks",
  "farm-v2-signin-claim-coin-day.sql:public.farm_v2_signin_claim_coin_day",
  "farm-v2-signin-isolated-install.sql:public.farm_v2_signin_claim_coin_day",
  "farm-v2-signin-isolated-install.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-isolated-install.sql:public.farm_v2_signin_makeup_coin_day",
  "farm-v2-signin-makeup-coin.sql:public.farm_v2_signin_makeup_coin_day",
  "farm-v2-signin-perfect-attendance.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-perfect-natural-days.rollback.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-perfect-natural-days.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-production-install.sql:public.farm_v2_signin_claim_coin_day",
  "farm-v2-signin-production-install.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-production-install.sql:public.farm_v2_signin_makeup_coin_day",
  "farm-v2-signin-v21-grants.rollback.sql:public.farm_v2_signin_claim_coin_day",
  "farm-v2-signin-v21-grants.rollback.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-v21-grants.rollback.sql:public.farm_v2_signin_makeup_coin_day",
  "farm-v2-signin-v21-grants.sql:public.farm_v2_signin_claim_coin_day",
  "farm-v2-signin-v21-grants.sql:public.farm_v2_signin_claim_perfect",
  "farm-v2-signin-v21-grants.sql:public.farm_v2_signin_makeup_coin_day",
]);

function sqlFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) sqlFiles(full, out);
    else if (entry.name.endsWith(".sql")) out.push(full);
  }
  return out;
}

function scan(): { key: string; snippet: string }[] {
  const found: { key: string; snippet: string }[] = [];
  for (const root of ROOTS) {
    for (const file of sqlFiles(root)) {
      const name = file.split("/").pop() as string;
      const text = readFileSync(file, "utf8");
      const marks = [...text.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([A-Za-z0-9_.]+)/gi)]
        .map((m) => ({ at: m.index ?? 0, name: m[1] }));
      for (const m of text.matchAll(/core_wallet_apply_transaction/g)) {
        const at = m.index ?? 0;
        const segment = text.slice(at, at + 120);
        if (!/'coin'/.test(segment) || !/'credit'/.test(segment)) continue;
        const fn = marks.filter((d) => d.at < at).pop()?.name ?? "";
        if (SANCTIONED.has(fn)) continue;
        found.push({ key: `${name}:${fn}`, snippet: `${name}:${fn} ${segment.split("\n")[0].trim()}` });
      }
    }
  }
  return found;
}

describe("farm coin wallet isolation", () => {
  it("only the player-initiated conversion may touch central coins", () => {
    const violations = scan();
    const added = violations.filter((v) => !BASELINE.has(v.key));
    expect(added.map((v) => v.snippet)).toEqual([]);
  });

  it("keeps the known-violation baseline honest", () => {
    const keys = new Set(scan().map((v) => v.key));
    const stale = [...BASELINE].filter((k) => !keys.has(k));
    // A fixed entry must be removed from BASELINE in the same change.
    expect(stale).toEqual([]);
  });
});
