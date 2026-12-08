import { beforeEach, expect, it, vi } from "vitest";
import { useFarmV2Talisman } from "./farm-v2-talisman";

const { replay, databaseAccess } = vi.hoisted(() => ({ replay: vi.fn(), databaseAccess: vi.fn() }));
vi.mock("@workspace/db", () => ({ farmV2LandTable: {}, farmV2PlayerStateTable: {} }));
vi.mock("./farm-v2-idempotency", () => ({ runFarmV2IdempotentMutation: replay }));
vi.mock("./farm-v2-active-talisman-effect", () => ({ redeemArmedDouble: vi.fn() }));
vi.mock("./farm-v2-reservation-guard", () => ({
  assertLandAssetsFree: databaseAccess, assertOwnerAssetsFree: databaseAccess,
}));
vi.mock("./farm-v2-mappers", () => ({
  farmV2LandEntityToPersistence: vi.fn(), farmV2LandRowToEntity: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  replay.mockImplementation(async ({ execute }) => execute({select:databaseAccess,execute:databaseAccess}));
});
it.each([1,2,3,4,5,6])("stale plot-%s requests must refresh without applying any effect", async (landId) => {
  await expect(useFarmV2Talisman({userId:"fixture",requestId:"stale-tab",item:"double_harvest",landId}))
    .rejects.toThrow("FARM_TALISMAN_REFRESH_REQUIRED");
  expect(replay).toHaveBeenCalledWith(expect.objectContaining({ action:"TALISMAN:double_harvest:"+landId }));
  expect(databaseAccess).not.toHaveBeenCalled();
});
it("preserves the action key and successful receipt of an already-completed old request", async () => {
  const receipt={successful:true,armedLandId:6};
  replay.mockResolvedValueOnce(receipt);
  await expect(useFarmV2Talisman({userId:"fixture",requestId:"old-receipt",item:"double_harvest",landId:6})).resolves.toEqual(receipt);
  expect(replay).toHaveBeenCalledWith(expect.objectContaining({ action:"TALISMAN:double_harvest:6" }));
  expect(databaseAccess).not.toHaveBeenCalled();
});
