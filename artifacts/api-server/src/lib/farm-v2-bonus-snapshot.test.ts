import { describe, expect, it } from "vitest";
import { projectFarmV2BonusSources } from "./farm-v2-bonus-snapshot";

const actor = "00000000-0000-4000-8000-000000000001";
const friendId = (i: number) => `abcdef00-0000-4000-8000-${String(i).padStart(12, "0")}`;

describe("read-only Farm field bonuses snapshot", () => {
  it.each([[0, 0], [4, 0], [5, 1], [9, 1], [10, 2]])(
    "counts %i unique active friends as %i percent for each possible field",
    (count, rate) => {
      const friends = Array.from({ length: count }, (_, i) => ({ id: friendId(i), private: "never returned" }));
      expect(projectFarmV2BonusSources(friends, actor)).toEqual({
        fieldBonusSources: {
          activities: [],
          friendship: { activeFriendCount: count, applied: false, growthPercent: rate, harvestPercent: rate },
        },
      });
    },
  );
  it("does not count duplicates or disclose peer IDs", () => {
    const a = friendId(10);
    const out = projectFarmV2BonusSources([{ id: a }, { id: a.toUpperCase() }], actor);
    expect(out.fieldBonusSources.friendship.activeFriendCount).toBe(1);
    expect(JSON.stringify(out)).not.toContain(a);
  });
  it.each([
    { friends: null },
    { friends: [{ id: "" }] },
    { friends: [{ id: actor }] },
    { friends: [{ id: 42 }] },
    { friends: [null] },
  ])("does not report a fake zero from malformed authority data ($friends)", ({ friends }) => {
    expect(() => projectFarmV2BonusSources(friends, actor)).toThrow("FARM_BONUS_AUTHORITY_UNAVAILABLE");
  });
});
