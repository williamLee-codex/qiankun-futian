import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(join(process.cwd(), "artifacts/api-server/docs/sql/farm-v2-recurring-tasks-install.sql"), "utf8");
const row = (task: string) => {
  const m = sql.match(new RegExp(`\\('weekly',\\d+,'${task}',\\d+,'([a-z_]+)',(\\d+),(true|false)\\)`));
  if (!m) throw new Error("missing weekly row: " + task);
  return { reward: m[1], amount: Number(m[2]) };
};

describe("每週任務核定規格", () => {
  it("gives 20 farm coins for five feeds", () => {
    expect(row("feed")).toEqual({ reward: "coins", amount: 20 });
  });

  it("moves the instant-harvest reward to the all-complete task", () => {
    expect(row("all")).toEqual({ reward: "instant_harvest", amount: 3 });
  });

  it("resets every Monday 05:00 Taiwan time", () => {
    expect(sql).toContain("date_trunc('week',p_now AT TIME ZONE 'Asia/Taipei'-interval '5 hours')::date");
    expect(sql).toContain("(p_key+CASE p_period WHEN 'daily' THEN 1 ELSE 7 END+time '05:00') AT TIME ZONE 'Asia/Taipei'");
  });

  it("can be claimed in the week it accrues", () => {
    expect(sql).toContain("SELECT period,public.farm_v2_task_period(period,p_now) key");
    expect(sql).toContain("IF p_period IS NULL OR p_period NOT IN('daily','weekly') OR p_task IS NULL OR p_expected IS NULL THEN");
  });

  it("credits coins only to the farm wallet", () => {
    expect(sql).toContain("owner_id:=public.farm_v2_resolve_verified_wallet_owner(p_user)");
    expect(sql).toContain("farm_v2_bank.apply_coin_reward(owner_id,task.quantity,'farm-v2:task:'||p_user||':'||source_key");
  });

  it("counts automated qualifying actions from task events", () => {
    expect(sql).toContain("event_type text NOT NULL CHECK(event_type IN('plant','harvest','trade','visit','borrow','feed','synthesize','assist'))");
    expect(sql).toContain("public.farm_v2_resolve_verified_wallet_owner(p_user)");
  });
});
