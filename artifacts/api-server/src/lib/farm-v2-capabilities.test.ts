import { describe, expect, it } from "vitest";
import { readFarmV2Capabilities } from "./farm-v2-capabilities";

describe("Farm V2 server capability authority", () => {
  it("reports every flag as off when nothing is set", () => {
    expect(readFarmV2Capabilities({})).toEqual({
      linlang: { commerce: false, display: false, growth: false, sale: false, purchase: false },
      friends: { oneClick: false, batch: false },
      talisman: false,
      merit: false,
      rankRead: false,
      terrace: { fruitShop: false, treasureDisplay: false, grid664: false, grid664LiveRead: false, grid664Writes: false, chestOpen: false, eventLive: false, teamCreate: false },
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

it("exposes live Terrace controls only when their separate server authority is configured",()=>{
  const base={VERCEL_ENV:"production",FARM_V2_TERRACE_GRID_664_ENABLED:"1",FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED:"1",FARM_V2_TERRACE_CHEST_ENABLED:"1"};
  expect(readFarmV2Capabilities(base).terrace).toMatchObject({grid664LiveRead:false,grid664Writes:false,chestOpen:false});
  const live={...base,FARM_V2_TERRACE_GRID_READ_V1_ENABLED:"1",FARM_V2_TERRACE_GRID_WRITE_AUTHORITY_SHA256:"a".repeat(64),FARM_V2_TERRACE_CHEST_NATIVE_SHA256:"b".repeat(64)};
  expect(readFarmV2Capabilities(live).terrace).toMatchObject({grid664LiveRead:true,grid664Writes:true,chestOpen:true});
  expect(readFarmV2Capabilities({...live,VERCEL_ENV:"preview"}).terrace.chestOpen).toBe(false);
});

it("publishes ordinary team creation only from its exact existing route flag", () => {
  const grid = {FARM_V2_TERRACE_GRID_664_ENABLED:"1", FARM_V2_TERRACE_GRID_READ_V1_ENABLED:"1"};
  expect(readFarmV2Capabilities(grid).terrace.teamCreate).toBe(false);
  expect(readFarmV2Capabilities({...grid,FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED:"true"}).terrace.teamCreate).toBe(false);
  const result = readFarmV2Capabilities({...grid,FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED:"1"});
  expect(result.terrace).toMatchObject({teamCreate:true,grid664Writes:false,eventLive:false,chestOpen:false});
});
