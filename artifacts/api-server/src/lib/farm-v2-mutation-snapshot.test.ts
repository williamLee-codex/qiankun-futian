import { expect, it } from "vitest";
import { completeFarmV2Mutation } from "./farm-v2-mutation-snapshot";

it("returns a fresh committed snapshot after mutation and farmer settlement", async () => {
  const events: string[] = [];
  const snapshot = { player: { warehouseState: { seeds: { 1: 0 } } }, lands: [{ landId: 1, lifecycle: "GROWING" }] };
  const result = await completeFarmV2Mutation({
    mutate: async () => { events.push("commit"); return { replayed: true }; },
    settle: async () => { events.push("settle"); },
    read: async () => { events.push("read"); return snapshot; },
  });
  expect(events).toEqual(["commit", "settle", "read"]);
  expect(result).toEqual({ replayed: true, snapshot });
});

it("does not return a snapshot when mutation or settlement fails", async () => {
  let reads = 0;
  for (const phase of ["mutate", "settle"]) {
    await expect(completeFarmV2Mutation({
      mutate: async () => { if (phase === "mutate") throw new Error("denied"); return {}; },
      settle: async () => { throw new Error("denied"); },
      read: async () => { reads++; return {}; },
    })).rejects.toThrow("denied");
  }
  expect(reads).toBe(0);
});

it("passes only the newly committed farmer settlement to the snapshot reader", async () => {
  const farmer = { harvestCarry: [{ landId: 1, creditedQuantity: 4, carryIn: 95, carryOut: 25 }] };
  const result = await completeFarmV2Mutation({
    mutate: async () => ({ harvestCarry: [{ landId: 2, creditedQuantity: 18 }] }),
    settle: async () => farmer,
    read: async (settled: typeof farmer) => ({ farmerHarvestCarry: settled?.harvestCarry }),
  });
  expect(result).toEqual({
    harvestCarry: [{ landId: 2, creditedQuantity: 18 }],
    snapshot: { farmerHarvestCarry: farmer.harvestCarry },
  });
});
