import type { FarmerSettlementActivity } from "./farmerRuntime";
import { recordMissionEvent, type MissionState } from "./missionRuntime";

/**
 * The farmer settles the same sow/harvest cycles as a manual player, so the
 * daily and weekly task counters count his activity feed once per event.
 * This is the only place farmer work becomes mission progress; downloading a
 * settlement twice cannot double count because the feed is rebuilt per call
 * from the persisted land timeline.
 */
export function farmerMissionState(
  missions: MissionState,
  activity: readonly FarmerSettlementActivity[],
  now: number,
): MissionState {
  let next = missions;
  for (const item of activity)
    next = recordMissionEvent(next, item.event === "plant" ? "SOW" : "HARVEST", now);
  return next;
}
