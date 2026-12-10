import { describe, expect, it } from "vitest";
import type { WorkshopWarehouse, PotAsset } from "./workshopRuntime";
import { workshopPublicState } from "./workshopRuntime";

const workshop = (...pots: PotAsset[]) =>
  ({
    crops: {},
    workshop: { pots, decor: [], potGallery: {}, decorGallery: {}, materials: { 蘊靈砂: 0, 九霄玉髓: 0 } },
  }) as WorkshopWarehouse;
const pot = (species: PotAsset["species"], grade: PotAsset["grade"], displayed = true): PotAsset =>
  ({ id: String(species), species, grade, displayed, acquiredAt: 0 });

describe("real Farm V2 workshop red-ginseng capacity projection", () => {
  it("keeps authoritative display and cave lingyun separate from friend capacity", () => {
    const result = workshopPublicState(workshop(pot(1, "神"), pot(3, "玄"), pot(4, "神"), pot(6, "黃")));
    expect(result.friendCapacity).toBe(40);
    expect(result.lingyun).toBe(41);
    expect(result.unlockedSlots).toBe(3);
  });
  it("does not count a stored pot or bad duplicate displayed record", () => {
    expect(workshopPublicState(workshop(pot(3, "神", false), pot(6, "神"))).friendCapacity).toBe(30);
    expect(workshopPublicState(workshop(pot(3, "神"), pot(3, "黃"))).friendCapacity).toBe(30);
  });
});
