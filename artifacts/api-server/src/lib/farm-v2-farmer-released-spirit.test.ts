import { describe, expect, it } from "vitest";
import { createFarmerSpiritEffects, createFarmerSpiritSchedule } from "../../../qiankun-farm/src/game/v2/farmerSpiritSchedule";

const t = Date.UTC(2026, 11, 17);
const dog = { pet:"尋星犬", untilMs:t+50 };
const qilin = { pet:"乾坤麒麟", untilMs:t+100 };

describe("released farmer's historical spirit evidence", () => {
  it("uses the active recorded dog for seed eligibility and the right rate at each maturity", () => {
    const timeline = { activeFromMs:t, baseline:dog, events:[{atMs:t+30,spirit:qilin},{atMs:t+70,spirit:null}] };
    const effects = createFarmerSpiritEffects(timeline)!;
    expect(effects.dogSeedEligibleAt(t-1)).toBe(false);
    expect(effects.dogSeedEligibleAt(t+29)).toBe(true);
    expect(effects.dogSeedEligibleAt(t+30)).toBe(false);
    expect(effects.fixedYieldAt(1,t-1)).toBeUndefined();
    expect(effects.fixedYieldAt(1,t+29)).toBe(10);
    expect(effects.fixedYieldAt(1,t+30)).toBe(15);
    expect(effects.fixedYieldAt(6,t+30)).toBe(0);
    expect(effects.fixedYieldAt(1,t+70)).toBe(0);
    expect(createFarmerSpiritSchedule(timeline)?.(5,t+29)).toBe(10);
  });
  it("never applies an expired or unavailable historical dog", () => {
    const effects = createFarmerSpiritEffects({activeFromMs:t,baseline:dog,events:[]})!;
    expect(effects.dogSeedEligibleAt(t+49)).toBe(true);
    expect(effects.dogSeedEligibleAt(t+50)).toBe(false);
    expect(effects.fixedYieldAt(1,t+50)).toBe(0);
    expect(createFarmerSpiritEffects({activeFromMs:t,baseline:dog,events:[{atMs:t-1,spirit:dog}]})).toBeUndefined();
  });
});

it("only draws the released one-in-ten seed decision for a proven dog and never backdates login status", async () => {
  const priorHistory=process.env.FARM_V2_FARMER_SPIRIT_HISTORY;
  const priorDog=process.env.FARM_V2_DOG_SEED_BATCH_FROM_MS;
  process.env.FARM_V2_FARMER_SPIRIT_HISTORY="1";
  process.env.FARM_V2_DOG_SEED_BATCH_FROM_MS=String(t);
  try {
    const {releasedFarmerSpiritOptions}=await import("./farm-v2-farmer-released-spirit");
    let probes=0, draws=0;
    const reader={
      execute:async()=>{
        probes++;
        return {rows:[probes===1 ? {available:true} : {timeline:{activeFromMs:t,baseline:null,
          events:[{atMs:t+20,spirit:{pet:"尋星犬",untilMs:t+35}}]}}]};
      },
    };
    const options=await releasedFarmerSpiritOptions(reader,{
      userId:"isolated-fixture",now:t+50,effectivePaidCrystals:999,
      petState:{owned:["尋星犬"],activePetId:"尋星犬",activeUntil:t+100},
      candidates:[{landId:1,plantedAt:t-3_600_000,maturesAt:t+10}],
    },()=>{draws++;return draws===1?0:7;});
    expect(probes).toBe(2);
    expect(options.waiveSeedDebit?.(1,t-1)).toBe(false);
    expect(options.waiveSeedDebit?.(1,t+10)).toBe(false);
    expect(options.waiveSeedDebit?.(1,t+35)).toBe(false);
    expect(draws).toBe(0);
    expect(options.waiveSeedDebit?.(1,t+30)).toBe(true);
    expect(options.waiveSeedDebit?.(1,t+50)).toBe(false);
    expect(draws).toBe(2);
    expect(options.fixedSpiritYieldAt?.(1,t+30)).toBe(10);
  } finally {
    if(priorHistory===undefined) delete process.env.FARM_V2_FARMER_SPIRIT_HISTORY;
    else process.env.FARM_V2_FARMER_SPIRIT_HISTORY=priorHistory;
    if(priorDog===undefined) delete process.env.FARM_V2_DOG_SEED_BATCH_FROM_MS;
    else process.env.FARM_V2_DOG_SEED_BATCH_FROM_MS=priorDog;
  }
});

it("uses a fresh waiver draw for each legal sow and never draws before cutoff or after dog expiry", async () => {
  const key = "FARM_V2_DOG_SEED_BATCH_FROM_MS";
  const prior = process.env[key];
  try {
    process.env[key] = String(t);
    const { releasedCurrentSowWaiver } = await import("./farm-v2-farmer-released-spirit");
    const actor = {
      effectivePaidCrystals: 999,
      petState: { owned: [dog.pet], activePetId: dog.pet, activeUntil: t + 50 },
    };
    let draws = 0;
    const draw = () => (++draws === 1 ? 0 : 9);
    expect(releasedCurrentSowWaiver({ ...actor, now: t - 1 }, draw)).toBeUndefined();
    expect(releasedCurrentSowWaiver({ ...actor, now: t + 50 }, draw)).toBeUndefined();
    const waive = releasedCurrentSowWaiver({ ...actor, now: t }, draw)!;
    expect(waive(1, t - 1)).toBe(false);
    expect(draws).toBe(0);
    expect(waive(1, t)).toBe(true);
    expect(waive(2, t)).toBe(false);
    expect(draws).toBe(2);
  } finally {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  }
});
