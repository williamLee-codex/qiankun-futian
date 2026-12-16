import { describe, expect, it, vi } from "vitest";
import { meritErrorText, meritTransport } from "./farmV2MeritTransport";
import { FarmV2ApiError } from "./farmV2ApiClient";

const state = {
  merit: "600", permanentAura: "500", displayAura: 2, totalAura: "600", realm: 2,
  month: "2026-12-01", monthCoins: "600", carry: 0, mountains: [], realms: [], history: [],
};

describe("功德殿 transport", () => {
  it("reads state and rejects a body without a ledger", async () => {
    const transport = meritTransport(async () => state, () => "id");
    expect((await transport.state()).merit).toBe("600");
    const broken = meritTransport(async () => ({ merit: 1 }), () => "id");
    await expect(broken.state()).rejects.toThrow("MERIT_RESPONSE_INVALID");
  });

  it("quotes and commits through the shared command path", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ amount: 500, wallet: 800, remaining: 300, gain: "500", eligible: true, month: "2026-12-01", coins: "500", carry: 0 })
      .mockResolvedValueOnce({ status: "committed", meritGain: 500, newRealms: [1, 2] })
      .mockResolvedValueOnce({ status: "committed", species: 3 });
    const transport = meritTransport(request, () => "33333333-3333-4333-8333-333333333333");
    expect((await transport.quote!(500)).remaining).toBe(300);
    expect(await transport.commit!({ kind: "donateMerit", amount: 500, month: "2026-12-01", coins: "500", carry: 0 }))
      .toEqual({ status: "committed", meritGain: 500, newRealms: [1, 2] });
    expect(await transport.commit!({ kind: "plantMountain", species: 3 })).toEqual({ status: "committed" });
    expect(request).toHaveBeenNthCalledWith(1, "farm/v2/merit", "POST", { kind: "quoteMeritDonation", amount: 500 });
    expect(request).toHaveBeenNthCalledWith(2, "farm/v2/merit", "POST",
      { kind: "donateMerit", amount: 500, requestId: "33333333-3333-4333-8333-333333333333" });
    expect(request).toHaveBeenNthCalledWith(3, "farm/v2/merit", "POST",
      { kind: "plantMountain", species: 3, requestId: "33333333-3333-4333-8333-333333333333" });
  });

  it("turns server refusals into readable text", () => {
    expect(meritErrorText(new FarmV2ApiError(409, "MERIT_WALLET_INSUFFICIENT"))).toBe("仙幣不足，無法捐獻");
    expect(meritErrorText(new Error("boom"))).toBe("操作失敗，請稍後再試");
  });
});
