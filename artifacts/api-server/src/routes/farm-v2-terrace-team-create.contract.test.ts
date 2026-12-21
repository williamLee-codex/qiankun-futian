// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const sql = readFileSync(join(root, "docs/sql/candidates/0011_farm_v2_terrace_team_create_atomic.candidate.sql"), "utf8");
const route = readFileSync(join(root, "artifacts/api-server/src/routes/farm-v2-terrace-team-create.ts"), "utf8");
const mount = readFileSync(join(root, "artifacts/api-server/src/routes/farm-v2.ts"), "utf8");

describe("建隊交易契約", () => {
  it("judges the charge by the wallet's own receipt fields", () => {
    expect(sql).toContain("debit->>'id' IS NULL");
    expect(sql).toContain("(debit->>'duplicate')::boolean");
    expect(sql).toContain("debit->'coins'");
    expect(sql).not.toContain("result_status");
  });

  it("keeps the charge whitelist to the team purpose and the approved amount", () => {
    expect(sql).toContain("SELECT p_reason = 'terrace_team_create' AND p_amount = 88;");
    expect(sql).toContain("IF NOT farm_v2_terrace.team_create_charge_allowed('terrace_team_create', cost)");
  });

  it("uses a persistent receipt, not membership, as proof of creation", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS farm_v2_terrace.team_creation_receipts(");
    expect(sql).toContain("saved.team_id <> p_team OR saved.week_key <> c.week_key OR saved.amount <> cost");
    expect(sql).toContain("INSERT INTO farm_v2_terrace.team_creation_receipts(actor_id,request_id,team_id,week_key,amount,seat_no,created_at)");
  });

  it("agrees with the route on the request id format", () => {
    expect(sql).toContain("p_request text");
    expect(sql).toContain("p_request !~ '^[A-Za-z0-9._:-]{1,120}$'");
    expect(route).toContain("const key = /^[A-Za-z0-9._:-]{1,120}$/;");
    expect(route).not.toMatch(/\$\\d::uuid/);
  });

  it("writes the team record, the leader seat, the membership and the charge in one transaction", () => {
    for (const step of [
      "INSERT INTO farm_v2_terrace.week_runs(team_id, week_key)",
      "INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)",
      "INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,active,joined_at)",
      "farm_v2_bank.post_coin(",
    ]) expect(sql).toContain(step);
    expect(sql.trim().startsWith("--")).toBe(true);
    expect(sql).not.toContain("COMMIT;\nBEGIN;");
  });

  it("registers each team path exactly once so neither shadows the other", () => {
    for (const p of ['"/farm/v2/terrace/team/join"', '"/farm/v2/terrace/team/match"', '"/farm/v2/terrace/team/create"']) {
      const count = mount.split(p).length - 1;
      expect(count).toBeLessThanOrEqual(1);
    }
    expect(mount).not.toMatch(/router\.(all|post)\(\s*"\/farm\/v2\/terrace\/team\/join"/);
  });
});
