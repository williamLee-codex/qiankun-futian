import { expect, it, vi } from "vitest";
import { terraceChestLaunchGate } from "./terraceChestLaunchGate";
const transport = { read: vi.fn(), open: vi.fn() };
it.each([undefined, "", "0", "false", "true", " 1", 1])("stays off for %s", flag => {
  expect(terraceChestLaunchGate(flag, transport)).toBeUndefined();
});
it("keeps the existing authenticated transport, only on explicit opt-in", () => {
  expect(terraceChestLaunchGate("1", transport)).toEqual({ transport, artwork: true });
  expect(terraceChestLaunchGate("1", undefined)).toBeUndefined();
});
