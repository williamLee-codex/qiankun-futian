import { describe, expect, it } from "vitest";
import {
  FARM_FRIEND_THRESHOLD_FULL,
  FARM_FRIEND_THRESHOLD_OPEN,
  farmFriendBatchEnabled,
  farmFriendThreshold,
} from "./farmFriendThresholds";

describe("仙緣閣 friend thresholds", () => {
  it("uses the approved 30 and 50 friend thresholds", () => {
    expect(FARM_FRIEND_THRESHOLD_OPEN).toBe(30);
    expect(FARM_FRIEND_THRESHOLD_FULL).toBe(50);
  });

  it("counts down to the open threshold", () => {
    const state = farmFriendThreshold(29);
    expect(state.openMet).toBe(false);
    expect(state.fullMet).toBe(false);
    expect(state.remainingToOpen).toBe(1);
    expect(state.remainingToFull).toBe(21);
    expect(state.label).toBe("尚差 1 位開啟仙緣閣批次操作");
  });

  it("opens at exactly thirty friends and points at the full state", () => {
    const state = farmFriendThreshold(30);
    expect(state.openMet).toBe(true);
    expect(state.fullMet).toBe(false);
    expect(state.label).toBe("已達 30 位，再 20 位圓滿");
  });

  it("is full at fifty friends and beyond", () => {
    for (const value of [50, 73]) {
      const state = farmFriendThreshold(value);
      expect(state.fullMet).toBe(true);
      expect(state.remainingToFull).toBe(0);
      expect(state.label).toBe(`仙緣圓滿（${value} 位）`);
    }
  });

  it("treats missing or malformed counts as zero without throwing", () => {
    for (const value of [undefined, null, -3, 2.5, Number.NaN, "30"])
      expect(farmFriendThreshold(value).count).toBe(0);
  });

  it("keeps batch controls disabled below the threshold and while busy", () => {
    expect(farmFriendBatchEnabled(29)).toBe(false);
    expect(farmFriendBatchEnabled(30)).toBe(true);
    expect(farmFriendBatchEnabled(30, true)).toBe(false);
  });
});
