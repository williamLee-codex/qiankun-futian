import { describe, expect, it, vi } from "vitest";
import { guardFarmTerraceOrdinaryCreate, readFarmV2Capabilities } from "./farm-v2-capabilities";

describe("Farm V2 server capability authority", () => {
  it("reports every flag as off when nothing is set", () => {
    expect(readFarmV2Capabilities({})).toEqual({
      linlang: { commerce: false, display: false, growth: false, sale: false, purchase: false },
      friends: { oneClick: false, batch: false },
      talisman: false,
      merit: false,
      meritDonation: false,
      rankRead: false,
      terrace: { fruitShop: false, treasureDisplay: false, grid664: false, teamCreate: false, teamJoin: false, manualGrid: false, eventLive: false, talismanLive: false, chestLive: false, gonggongLive: false, autoHuntLive: false, randomMatchLive: false, nameDeedLive: false, boardsLive: false, breakMedalsLive: false },
      harvest: { manual0051: false, quick0051: false },
    });
  });

  it("treats only the literal deployment value as enabled", () => {
    const caps = readFarmV2Capabilities({
      FARM_V2_LINLANG_DISPLAY_ENABLED: "1",
      FARM_V2_LINLANG_GROWTH_BONUS_ENABLED: "true",
      FARM_V2_LINLANG_SALE_BONUS_ENABLED: "0",
      FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED: "1",
      FARM_V2_LINLANG_COMMERCE_ENABLED: "",
      FARM_V2_ONE_CLICK_FRIEND_PROOF: "1",
      FARM_V2_FRIEND_SOCIAL_PROOF: "yes",
      FARM_V2_TALISMAN_ENABLED: "1",
      FARM_V2_MANUAL_HARVEST_0051: "1",
      FARM_V2_QUICK_HARVEST_0051: "0",
    });
    expect(caps.linlang).toEqual({
      commerce: false, display: true, growth: false, sale: false, purchase: true,
    });
    expect(caps.friends).toEqual({ oneClick: true, batch: false });
    expect(caps.talisman).toBe(true);
    expect(caps.harvest).toEqual({ manual0051: true, quick0051: false });
  });
});

it("scopes QA ordinary create before any SQL or payment authority opens", () => {
  const qa="11111111-1111-4111-8111-111111111111";
  const other="22222222-2222-4222-8222-222222222222";
  const env={FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_QA_ACTOR:qa};
  const sqlOrPaymentAuthority=vi.fn();
  for(const who of [{},{actor:other,app:"qiankun-futian"},{actor:qa,app:"other"}]){
    expect(guardFarmTerraceOrdinaryCreate(env,who,sqlOrPaymentAuthority)).toBe(false);
  }
  expect(sqlOrPaymentAuthority).not.toHaveBeenCalled();
  expect(guardFarmTerraceOrdinaryCreate(env,{actor:qa,app:"qiankun-futian"},sqlOrPaymentAuthority)).toBe(true);
  expect(sqlOrPaymentAuthority).toHaveBeenCalledTimes(1);
  expect(readFarmV2Capabilities(env,qa).terrace.teamCreate).toBe(true);
  expect(readFarmV2Capabilities(env,other).terrace.teamCreate).toBe(false);
  expect(readFarmV2Capabilities(env).terrace.teamCreate).toBe(false);
  expect(readFarmV2Capabilities({FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_QA_ACTOR:"*"},qa).terrace.teamCreate).toBe(false);
  expect(readFarmV2Capabilities({FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED:"1"},other).terrace.teamCreate).toBe(true);
});

it("advertises explicit daily Terrace events only when all independent gates are on", () => {
  const keys=["FARM_V2_TERRACE_GRID_664_ENABLED","FARM_V2_TERRACE_GRID_READ_V1_ENABLED","FARM_V2_TERRACE_NATIVE_EVENT_ENABLED"];
  for(const missing of keys){
    const flags=Object.fromEntries(keys.map(key=>[key,key===missing?"0":"1"]));
    expect(readFarmV2Capabilities(flags).terrace.eventLive).toBe(false);
  }
  const flags=Object.fromEntries(keys.map(key=>[key,"1"]));
  expect(readFarmV2Capabilities(flags).terrace.eventLive).toBe(true);
  expect(readFarmV2Capabilities(flags).terrace.manualGrid).toBe(false);
});

it("keeps native chest closed unless explicitly enabled and pinned",()=>{
  const env={FARM_V2_TERRACE_CHEST_ENABLED:"1",FARM_V2_TERRACE_CHEST_NATIVE_ONLY:"1",FARM_V2_TERRACE_CHEST_NATIVE_SHA256:"a".repeat(64)};
  expect(readFarmV2Capabilities(env).terrace.chestLive).toBe(true);
  for(const key of Object.keys(env)) expect(readFarmV2Capabilities({...env,[key]:""}).terrace.chestLive).toBe(false);
  expect(readFarmV2Capabilities({...env,FARM_V2_TERRACE_CHEST_NATIVE_SHA256:"unverified"}).terrace.chestLive).toBe(false);
});
it('never exposes medal capability through deployment configuration alone',()=>{
 const actor='51000000-0000-4000-8000-000000000088';
 const env={FARM_V2_TERRACE_GRID_664_ENABLED:'1',FARM_V2_TERRACE_BREAK_MEDALS_READ_V1:'1',FARM_V2_TERRACE_BREAK_MEDALS_SHA256:'a'.repeat(64)};
 expect(readFarmV2Capabilities(env,actor).terrace.breakMedalsLive).toBe(false);
 expect(readFarmV2Capabilities(env,actor,true).terrace.breakMedalsLive).toBe(true);
 expect(readFarmV2Capabilities(env,undefined,true).terrace.breakMedalsLive).toBe(false);
 expect(readFarmV2Capabilities({...env,FARM_V2_TERRACE_GRID_664_ENABLED:'0'},actor,true).terrace.breakMedalsLive).toBe(false);
});