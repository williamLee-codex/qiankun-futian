import { describe, expect, it } from "vitest";
import { farmerMissionState } from "./farmerMissionEvents";
import { createMissionState, FARM_V2_MISSIONS, type MissionState } from "./missionRuntime";
import type { FarmerSettlementActivity } from "./farmerRuntime";

const now = Date.parse("2026-12-17T09:00:00Z");
const activity = (event: FarmerSettlementActivity["event"], quantity: number, at: number): FarmerSettlementActivity =>
  ({ event, species: 1, quantity, occurredAt: at });

function progress(state: MissionState, event: "SOW" | "HARVEST", cycles: number) {
  return FARM_V2_MISSIONS.filter((mission) => mission.event === event)
    .every((mission) => state.progress[mission.id]!.progress === Math.min(mission.target, cycles));
}

describe("farmer mission counters", () => {
  it("counts one sow and one harvest per settled cycle", () => {
    const state = farmerMissionState(createMissionState(now), [
      activity("plant", 20, now - 6000),
      activity("harvest", 20, now - 3000),
      activity("plant", 20, now - 2000),
      activity("harvest", 20, now - 1000),
    ], now);
    expect(progress(state, "SOW", 2)).toBe(true);
    expect(progress(state, "HARVEST", 2)).toBe(true);
  });

  it("leaves the counters alone when the farmer did nothing", () => {
    const before = createMissionState(now);
    expect(farmerMissionState(before, [], now)).toEqual(before);
  });

  it("cannot double count the same settlement", () => {
    const once = farmerMissionState(createMissionState(now), [activity("harvest", 20, now - 1000)], now);
    const twice = farmerMissionState(createMissionState(now), [activity("harvest", 20, now - 1000)], now);
    expect(twice).toEqual(once);
  });
});
