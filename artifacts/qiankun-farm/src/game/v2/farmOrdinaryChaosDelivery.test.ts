import { expect, it } from "vitest";
import { resolveFarmOrdinaryChaosDelivery as resolve, type FarmOrdinaryChaosFeature } from "./farmOrdinaryChaosDelivery";

it("only an initial old backend falls back to the approved legacy flow", () => {
  expect(resolve(undefined,true)).toBe("legacy");
  expect(resolve({localCoins:true} as FarmOrdinaryChaosFeature,true,"legacy")).toBe("legacy");
});
it("keeps the previously observed safe delivery mode when mutation snapshots omit feature flags", () => {
  for(const last of ["inbox","paused","unavailable"] as const) expect(resolve(undefined,false,last)).toBe(last);
});
it("old full snapshots after inbox activation cannot reopen the direct payout entry", () => {
  expect(resolve(undefined,true,"inbox")).toBe("unavailable");
  expect(resolve(undefined,true,"paused")).toBe("unavailable");
});
it("uses the next explicit state and handles old boolean-only servers", () => {
  expect(resolve({ordinaryChaosDelivery:"paused",ordinaryChaosInbox:true},true,"inbox")).toBe("paused");
  expect(resolve({ordinaryChaosDelivery:"inbox",ordinaryChaosInbox:true},true,"paused")).toBe("inbox");
  expect(resolve({ordinaryChaosDelivery:"legacy"},true,"paused")).toBe("legacy");
  expect(resolve({ordinaryChaosInbox:true},true)).toBe("inbox");
});
it("contradictory or unsupported responses do not offer direct payout", () => {
  expect(resolve({ordinaryChaosDelivery:"legacy",ordinaryChaosInbox:true},true)).toBe("unavailable");
  expect(resolve({ordinaryChaosDelivery:"unknown"} as unknown as FarmOrdinaryChaosFeature,true)).toBe("unavailable");
});
