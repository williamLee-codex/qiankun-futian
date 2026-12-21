import { describe, expect, it } from "vitest";
import { terrace664Transport } from "./farmTerrace664Transport";

describe("隨機配隊傳輸", () => {
  it("posts the week to the match path with the offered request id", async () => {
    const calls: { path: string; method: string; body: unknown; id?: string }[] = [];
    const transport = terrace664Transport(async (path, method, body, id) => {
      calls.push({ path, method, body, id });
      return { status: "ok", seat: 4, notice: "" };
    }, () => "generated-id");
    await transport.match!({ requestId: "req-match", scope: { week: "2026-12-14" } as never });
    expect(calls[0].path).toBe("farm/v2/terrace/team/match");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ requestId: "req-match", scope: { week: "2026-12-14" } });
    expect(calls[0].id).toBe("req-match");
  });

  it("rejects without a week and never sends", async () => {
    let sent = 0;
    const transport = terrace664Transport(async () => { sent++; return {}; }, () => "g");
    await expect(transport.match!({ requestId: "r" })).rejects.toThrow("FARM_TERRACE_SCOPE_REQUIRED");
    expect(sent).toBe(0);
  });

  it("reuses the pending request id on a repeat call", async () => {
    const ids: string[] = [];
    const transport = terrace664Transport(async (_p, _m, _b, id) => { ids.push(String(id)); return { status: "unconfirmed", seat: null, notice: "" }; }, () => "generated");
    const scope = { week: "2026-12-14" } as never;
    await transport.match!({ requestId: "same", scope });
    await transport.match!({ requestId: "same", scope });
    expect(ids).toEqual(["same", "same"]);
  });
});
