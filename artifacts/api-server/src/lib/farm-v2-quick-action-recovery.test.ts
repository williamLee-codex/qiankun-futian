import { afterEach, describe, expect, it, vi } from "vitest";

const x = vi.hoisted(() => ({
  run: vi.fn(), plan: vi.fn(), legacy: vi.fn(), coordinator: vi.fn(),
  owner: vi.fn(), input: vi.fn(), rank: vi.fn(), attach: vi.fn((result, _ranks) => result),
  write: vi.fn(), decode: vi.fn(),
}));
vi.mock("@workspace/db", () => ({
  farmV2LandTable: {userId: {}, landId: {}, version: {}},
  farmV2PlayerStateTable: {userId: {}},
}));
vi.mock("drizzle-orm", () => ({and: vi.fn(), eq: vi.fn()}));
vi.mock("./farm-v2-idempotency", () => ({runFarmV2IdempotentMutation: x.run}));
vi.mock("./farm-v2-quick-harvest-0051", () => ({coordinateQuickFarmV2Harvest0051: x.coordinator}));
vi.mock("./farm-v2-rank-receipt", () => ({
  attachRankEarnings: x.attach, readPublicFarmReceipt: x.decode, writeFarmReceipt: x.write, settledHarvestRank: x.rank,
}));
vi.mock("./farm-v2-harvest-input-0051", () => ({manualHarvest0051Inputs: x.input}));
vi.mock("./farm-v2-linlang-growth", () => ({executeLinlangSowTransaction: vi.fn()}));
vi.mock("./farm-v2-local-coins", () => ({localCoinsEnabled: vi.fn(), postLocalCoin: vi.fn()}));
vi.mock("./farm-v2-mappers", () => ({farmV2LandRowToEntity: (land:unknown) => land, farmV2LandEntityToPersistence: (land:unknown) => land}));
vi.mock("../../../qiankun-farm/src/game/v2/farmV2QuickActionPlan", () => ({planFarmV2QuickAction: x.plan}));
vi.mock("../../../qiankun-farm/src/game/v2/farmActionTransactions", () => ({executeOwnerHarvestTransaction: x.legacy}));
vi.mock("../../../qiankun-farm/src/game/v2/ownerHarvest0051", () => ({executeOwnerHarvest0051: x.owner}));

import {runFarmV2QuickAction} from "./farm-v2-quick-action";
const now = new Date("2026-12-16T01:00:00Z");
const base = {userId:"synthetic-player",requestId:"quick.test",launchToken:"local",action:"harvest" as const,now};
const row = {landId:2, version:1, plantedAt:1};
const player = {firstFarmEnteredAt:new Date(0), warehouseState:{seeds:{}},missionState:{},petState:{},effectivePaidCrystals:1};
function fixture(cas = true) {
  const rows = {for: vi.fn(async () => [row])};
  const state = {limit: vi.fn(async () => [player])};
  const chain = {from:vi.fn(() => ({where:vi.fn(() => ({for:vi.fn(() => state),orderBy:vi.fn(() => rows)}))}))};
  const update = vi.fn(() => ({set:vi.fn(() => ({where:vi.fn(() => ({returning:vi.fn(async () => cas ? [{version:2}] : [])}))}))}));
  const tx = {select:vi.fn(() => chain),update};
  x.plan.mockReturnValue({harvest:[2],purchases:[],sow:[]});
  x.legacy.mockReturnValue({land:row,warehouse:player.warehouseState,missions:player.missionState});
  x.run.mockImplementation(async input => input.execute(tx));
  x.coordinator.mockResolvedValue({lands:new Map([[2,row]]),warehouse:player.warehouseState,missions:player.missionState,changed:new Set([2]),harvestCarry:[{creditedQuantity:18}],rankings:[null]});
  return {tx,update};
}
afterEach(() => {vi.clearAllMocks();vi.unstubAllEnvs();});
describe("maintained quick action release-0051 integration", () => {
  it("preserves legacy when disabled but still sanitizes any old private replay", async () => {
    vi.stubEnv("FARM_V2_QUICK_HARVEST_0051","0");
    fixture();
    const result=await runFarmV2QuickAction(base);
    expect(x.legacy).toHaveBeenCalledOnce();
    expect(x.coordinator).not.toHaveBeenCalled();
    const {receiptProtocol} = x.run.mock.calls[0][0];
    expect(receiptProtocol.decode).toBe(x.decode);
    expect(await receiptProtocol.encode(result,vi.fn())).toBe(result);
    expect(result).not.toHaveProperty("harvestCarry");
  });
  it("uses verified coordination in the same request transaction and returns carry only when present", async () => {
    vi.stubEnv("FARM_V2_QUICK_HARVEST_0051","1");
    const {tx,update}=fixture();
    const result=await runFarmV2QuickAction(base);
    expect(x.coordinator).toHaveBeenCalledExactlyOnceWith(tx,expect.objectContaining({requestId:"quick.test",harvest:[2]}),expect.objectContaining({settle:x.owner}),process.env);
    expect(x.legacy).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({harvested:[2],harvestCarry:[{creditedQuantity:18}]});
    expect(x.run.mock.calls[0][0].receiptProtocol.encode).toBe(x.write);
  });
  it("rejects a changed land before writes to player state or creation of rank receipt", async () => {
    vi.stubEnv("FARM_V2_QUICK_HARVEST_0051","1");
    const {update}=fixture(false);
    await expect(runFarmV2QuickAction(base)).rejects.toThrow("FARM_LAND_CONCURRENT_MODIFICATION");
    expect(update).toHaveBeenCalledTimes(1);
    expect(x.attach).not.toHaveBeenCalled();
    expect(x.write).not.toHaveBeenCalled();
  });
});
