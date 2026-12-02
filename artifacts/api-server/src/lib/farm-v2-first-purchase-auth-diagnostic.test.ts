import { afterEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import { firstPurchaseAuthFailure } from "./farm-v2-first-purchase-auth-diagnostic";

afterEach(() => vi.restoreAllMocks());

describe("first purchase 401 diagnostics", () => {
  it.each([
    [{ local: "MISSING_LAUNCH_TOKEN" }, "MISSING_LAUNCH_TOKEN", "farm_credential"],
    [{ local: "INVALID_LAUNCH_IDENTITY" }, "INVALID_LAUNCH_IDENTITY", "farm_identity"],
    [{ platform: { error: "INVALID_REPLIT_SECRET", sensitive: "private" } }, "INVALID_REPLIT_SECRET", "platform_bridge"],
    [{ platform: { error: "LAUNCH_TOKEN_NOT_ACTIVE" } }, "LAUNCH_TOKEN_NOT_ACTIVE", "platform_session"],
    [{ platform: { error: "untrusted-player-data" } }, "FIRST_PURCHASE_PLATFORM_UNCLASSIFIED_401", "platform_unclassified"],
  ] as const)("emits only a server-generated ID and allowlisted classification", (failure, errorCode, verificationLayer) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setHeader = vi.fn();
    firstPurchaseAuthFailure({ setHeader } as unknown as Response, failure);
    const requestId = setHeader.mock.calls[0]?.[1];
    expect(setHeader).toHaveBeenCalledWith("X-Farm-Diagnostic-Id", expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(warn).toHaveBeenLastCalledWith(JSON.stringify({
      event: "farm_v2_first_purchase_401", requestId, errorCode, verificationLayer,
    }));
  });
});
