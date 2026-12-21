// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseAutoView } from "./FarmTerrace664";

describe("自動開荒狀態解析", () => {
  it("shows the authority's numbers only for an ok receipt", () => {
    expect(parseAutoView({ status: "ok", entitled: true, enabled: false, runs_today: 3 }))
      .toEqual({ state: "ready", entitled: true, enabled: false, runsToday: 3 });
  });

  it("treats a lapsed membership or a stale week as unavailable", () => {
    for (const status of ["membership_required", "stale_week"]) {
      expect(parseAutoView({ status })).toMatchObject({ state: "unavailable", entitled: false, enabled: false, runsToday: 0 });
    }
  });

  it("never invents an entitlement from a partial or failed reply", () => {
    for (const raw of [null, {}, { status: "unconfirmed" }, { status: "ok" }, { status: "ok", entitled: "yes", enabled: true, runs_today: 0 }]) {
      expect(parseAutoView(raw)).toMatchObject({ state: "unavailable", entitled: false, enabled: false, runsToday: 0 });
    }
  });
});
