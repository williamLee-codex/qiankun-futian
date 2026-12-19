const FRIEND_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const unavailable = () => new Error("FARM_BONUS_AUTHORITY_UNAVAILABLE");

// Matches the production 0051 display estimate. This read never grants a bonus.
export function projectFarmV2BonusSources(friends: unknown, actorId: string) {
  if (!Array.isArray(friends)) throw unavailable();
  const actor = actorId.toLowerCase();
  const peers = new Set<string>();
  for (const row of friends) {
    const id = row && typeof row === "object" ? (row as { id?: unknown }).id : undefined;
    if (typeof id !== "string" || !FRIEND_ID.test(id) || id.toLowerCase() === actor)
      throw unavailable();
    peers.add(id.toLowerCase());
  }
  const activeFriendCount = peers.size;
  const percent = Math.floor(activeFriendCount / 5);
  return {
    fieldBonusSources: {
      activities: [],
      friendship: {activeFriendCount, applied: false, growthPercent: percent, harvestPercent: percent},
    },
  };
}
