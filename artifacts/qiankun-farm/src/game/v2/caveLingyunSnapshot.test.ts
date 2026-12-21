import { describe, expect, it } from "vitest";
import { CAVE_LIGHT_LABELS, projectLinlangDisplaySlots, readCaveLingyunSnapshot, resolveCaveLingyunSnapshot } from "./caveLingyunSnapshot";

const projection = {
  total: 105, max: 120, lightTier: 2,
  displayed: [
    { species: 6, grade: "神", contribution: 36 },
    { species: 4, grade: "神", contribution: 24 },
    { species: 2, grade: "天", contribution: 5 },
    { species: 3, grade: null, contribution: 0 },
    { species: 1, grade: "仙", contribution: 8 },
    { species: 5, grade: "神", contribution: 24 },
  ],
  slots: [0, 20, 40, 60, 80, 100].map((threshold, i) => ({ slot: i + 1, threshold, unlocked: true })),
  unlockedCount: 6, nextRequired: null,
};

describe("Cave Lingyun server projection", () => {
  it("does not derive figures from pot art, grade, or empty slots", () => {
    const data = readCaveLingyunSnapshot(projection);
    expect(data?.displayed.map(x=>x.species)).toEqual([1,2,3,4,5,6]);
    expect(data?.total).toBe(105);
    expect(data?.displayed[2]).toEqual({species:3,grade:null,contribution:0});
    expect(CAVE_LIGHT_LABELS[data!.lightTier]).toBe("靈光Ⅱ");
    expect(data?.nextRequired).toBeNull();
    expect(CAVE_LIGHT_LABELS).toEqual(["無特殊效果","靈光Ⅰ","靈光Ⅱ","靈光Ⅲ","靈光Ⅳ","靈光Ⅴ・圓滿"]);
  });
  it("uses the confirmed total without enforcing an obsolete 120 cap", () => {
    expect(readCaveLingyunSnapshot({...projection, total: 142, max: undefined})?.total).toBe(142);
  });
  it.each([
    { input: null },
    { input: { ...projection, nextRequired: undefined } },
    { input: { ...projection, displayed: projection.displayed.slice(1) } },
    { input: { ...projection, displayed: [projection.displayed[0], ...projection.displayed.slice(0,5)] } },
    { input: { ...projection, displayed: [{ species: 6, grade: null, contribution: 1 }, ...projection.displayed.slice(1)] } },
  ])("does not invent an unavailable projection", ({input}) => {
    expect(readCaveLingyunSnapshot(input)).toBeNull();
  });
  it("only preserves a prior confirmed tally on an ordinary unrelated mutation", () => {
    const previous = readCaveLingyunSnapshot(projection);
    expect(resolveCaveLingyunSnapshot({ value:undefined, directRead:false, previous, sameDisplay:true })).toBe(previous);
    expect(resolveCaveLingyunSnapshot({ value:undefined, directRead:false, previous, sameDisplay:false })).toBeNull();
    expect(resolveCaveLingyunSnapshot({ value:undefined, directRead:true, previous, sameDisplay:true })).toBeNull();
    expect(resolveCaveLingyunSnapshot({ value:null, directRead:false, previous, sameDisplay:true })).toBeNull();
    const updated = { ...projection, total:80, lightTier:0, nextRequired:20, unlockedCount:5,
      slots:projection.slots.map(s=>({...s,unlocked:s.threshold<=80})) };
    expect(resolveCaveLingyunSnapshot({ value:updated, directRead:true,previous,sameDisplay:false })).toMatchObject({total:80,nextRequired:20,unlockedCount:5});
  });
});

it("projects approved ordinary 20/40/60/80/100 unlocks only in enabled owner display mode", () => {
  for(const total of [0,19,20,80,99,100]) {
    const legacy = readCaveLingyunSnapshot({...projection,total,
      nextRequired:total>=100?null:20-(total%20),
      unlockedCount:Math.min(6,Math.floor(total/20)+1),
      slots:projection.slots.map(s=>({...s,unlocked:s.threshold<=total})),
    })!;
    expect(projectLinlangDisplaySlots(legacy,false)).toBe(legacy);
    const enabled = projectLinlangDisplaySlots(legacy,true)!;
    expect(enabled.slots.slice(0,5).map(s=>s.threshold)).toEqual([20,40,60,80,100]);
    expect(enabled.slots.slice(0,5).filter(s=>s.unlocked)).toHaveLength(Math.min(5,Math.floor(total/20)));
    expect(enabled.slots[5]).toBe(legacy.slots[5]);
    expect(enabled.total).toBe(legacy.total);
    expect(enabled.displayed).toBe(legacy.displayed);
  }
  expect(projectLinlangDisplaySlots(null,true)).toBeNull();
});
