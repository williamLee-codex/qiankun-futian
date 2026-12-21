import { describe, expect, it } from "vitest";
import { terrace664Transport } from "./farmTerrace664Transport";

describe("建隊傳輸", () => {
  it("sends exactly name and badge, with the request id in the header", async () => {
    const calls: any[] = [];
    const transport = terrace664Transport(async (path, method, body, id) => {
      calls.push({ path, method, body, id });
      return { status: "created", teamId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", week: "2026-12-14", charged: 88 };
    }, () => "generated");
    await transport.createTeam!({ requestId: "req-create", name: "天工小隊", badge: 3 });
    expect(calls[0].path).toBe("farm/v2/terrace/team/create");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ name: "天工小隊", badge: 3 });
    expect(calls[0].body).not.toHaveProperty("teamId");
    expect(calls[0].body).not.toHaveProperty("actorId");
    expect(calls[0].body).not.toHaveProperty("requestId");
    expect(calls[0].id).toBe("req-create");
  });

  it("retries the same request id instead of creating a second team", async () => {
    const ids: string[] = [];
    const transport = terrace664Transport(async (_p, _m, _b, id) => {
      ids.push(String(id));
      return { status: "unconfirmed" };
    }, () => "generated");
    await transport.createTeam!({ requestId: "same", name: "隊", badge: 1 });
    await transport.createTeam!({ requestId: "same", name: "隊", badge: 1 });
    expect(ids).toEqual(["same", "same"]);
  });
});
