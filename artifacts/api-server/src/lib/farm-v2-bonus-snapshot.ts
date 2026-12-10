import {parseVerifiedFriendCount} from "./farm-v2-friend-bonus";

const FRIEND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Project only trusted shared-friend records; never return identifiers. */
export function projectFarmV2BonusSources(friends: unknown, actorId: string) {
  if (!Array.isArray(friends)) throw new Error("FARM_BONUS_AUTHORITY_UNAVAILABLE");
  const actor = actorId.toLowerCase();
  const peers = new Set<string>();
  for (const row of friends) {
    const id = row && typeof row === "object" ? row.id : undefined;
    if (typeof id !== "string" || !FRIEND_ID.test(id) || id.toLowerCase() === actor)
      throw new Error("FARM_BONUS_AUTHORITY_UNAVAILABLE");
    peers.add(id.toLowerCase());
  }
  return projectFarmV2FriendBonusCount(peers.size,false);
}

export function projectFarmV2FriendBonusCount(count:unknown,applied:boolean) {
  const {activeFriendCount,percent}=parseVerifiedFriendCount(count);
  return {
    fieldBonusSources: {
      // No structured, published activity source is wired here. An announcement
      // is not authorization to set an activity percentage or alter gameplay.
      activities: [],
      friendship: {
        activeFriendCount,
        applied,
        growthPercent: percent,
        harvestPercent: percent,
      },
    },
  };
}
