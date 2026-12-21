import { describe, expect, it } from "vitest";
import { terrace664Transport } from "./farmTerrace664Transport";

const team = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const week = "2026-12-14";

describe("自動開荒傳輸", () => {
  it("reads the status with a GET carrying only team and week", async () => {
    const calls: any[] = [];
    const transport = terrace664Transport(async (path, method, body, id) => { calls.push({ path, method, body, id }); return { status: "ok", entitled: true, enabled: false, runs_today: 0 }; }, () => "g");
    await transport.autoStatus!({ teamId: team, week });
    expect(calls[0].method).toBe("GET");
    expect(calls[0].path).toBe(`farm/v2/terrace/team/auto?teamId=${team}&week=${week}`);
    expect(calls[0].body).toBeUndefined();
  });

  it("toggles with the offered request id and the scope the route expects", async () => {
    const calls: any[] = [];
    const transport = terrace664Transport(async (path, method, body, id) => { calls.push({ path, method, body, id }); return { status: "ok", entitled: true, enabled: true, runs_today: 1 }; }, () => "g");
    await transport.autoToggle!({ requestId: "req-auto", teamId: team, week, enabled: true });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].path).toBe("farm/v2/terrace/team/auto");
    expect(calls[0].body).toEqual({ requestId: "req-auto", enabled: true, scope: { teamId: team, week } });
    expect(calls[0].id).toBe("req-auto");
  });

  it("reuses the pending request id on a repeat toggle", async () => {
    const ids: string[] = [];
    const transport = terrace664Transport(async (_p, _m, _b, id) => { ids.push(String(id)); return { status: "unconfirmed" }; }, () => "g");
    await transport.autoToggle!({ requestId: "same", teamId: team, week, enabled: false });
    await transport.autoToggle!({ requestId: "same", teamId: team, week, enabled: false });
    expect(ids).toEqual(["same", "same"]);
  });
});
