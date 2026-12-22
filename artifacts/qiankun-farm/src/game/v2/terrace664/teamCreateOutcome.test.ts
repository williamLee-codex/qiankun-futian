import { describe, expect, it } from "vitest";
import { interpretCreateResult } from "./teamCreateOutcome";

const created = { status: "created", teamId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", week: "2026-12-14", charged: 88 };

describe("建隊結果判讀", () => {
  it("accepts only a created result that carries the 88 coin charge", () => {
    expect(interpretCreateResult(created)).toEqual({ ok: true, teamId: created.teamId, week: created.week, charged: 88, message: expect.stringContaining("88") });
  });

  it("refuses a created result that does not prove the charge", () => {
    for (const raw of [{ ...created, charged: 0 }, { ...created, charged: 176 }, { ...created, charged: undefined },
                       { ...created, teamId: "nope" }, { ...created, week: "14-12-2026" }]) {
      const outcome = interpretCreateResult(raw);
      expect(outcome.ok).toBe(false);
    }
  });

  it("passes the server's own refusal through with its wording", () => {
    expect(interpretCreateResult({ status: "name_unverified" })).toMatchObject({ ok: false, status: "name_unverified", message: "隊名尚未通過審核。" });
    expect(interpretCreateResult({ status: "name_taken" })).toMatchObject({ ok: false, message: "隊名已被使用，請換一個。" });
    expect(interpretCreateResult({ status: "insufficient_farm_coins" })).toMatchObject({ ok: false, message: "福田金幣不足 88。" });
  });

  it("treats a missing or unknown answer as unconfirmed, never as success", () => {
    for (const raw of [null, undefined, {}, { status: "weird" }, { error: "x" }]) {
      expect(interpretCreateResult(raw).ok).toBe(false);
    }
  });
});
