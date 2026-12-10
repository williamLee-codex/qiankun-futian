import { afterEach, expect,it,vi } from "vitest";
import { farmV2SpiritOverview } from "./farm-v2-spirit-overview";
import { createInitialLandEntities } from "../../../qiankun-farm/src/game/v2/landRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { stampFarmHarvestBatch } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { parseFarmSpiritOverview } from "../../../qiankun-farm/src/game/v2/farmSpiritOverview";

const now=Date.UTC(2026,11,11);
const lands=createInitialLandEntities(new Set([1,2,3,4,5,6]));
const one={...lands[0], lifecycle:"GROWING" as const,plantedAt:now-2000,plantedQuantity:20,maturesAt:now+2000};
const input={now,petState:{owned:["尋星犬"],activePetId:"尋星犬",activeUntil:now+1000},
  qualification:0,warehouse:stampFarmHarvestBatch(createEmptyFarmWarehouse(),one,0),lands:[one,...lands.slice(1)],
  firstFarmEnteredAt:now-9*24*3600000};
afterEach(()=>vi.unstubAllEnvs());
it("projects only enabled and authoritative fixed yield and never previews an unmatched batch or sixth field",()=>{
  const before=JSON.stringify(input.warehouse);
  expect(farmV2SpiritOverview(input).fields).toEqual([]);
  vi.stubEnv("FARM_V2_SPIRIT_YIELD_ENABLED","1");vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_ENABLED","1");
  const view=farmV2SpiritOverview(input);
  expect(parseFarmSpiritOverview(view)).toEqual(view);
  expect(view.fields.map(f=>f.id)).toEqual([1,2,3,4,5]);
  expect(view.fields[0]).toEqual({id:1,percent:10,estimate:22,cropAt:now-2000});
  expect(view.fields[1].estimate).toBeNull();
  expect(JSON.stringify(input.warehouse)).toBe(before);
  expect(farmV2SpiritOverview({...input,now:now+1000}).fields).toEqual([]);
  expect(farmV2SpiritOverview({...input,petState:{...input.petState,activeUntil:null}}).active).toBeNull();
  const qilin={owned:["乾坤麒麟"],activePetId:"乾坤麒麟",activeUntil:now+1000};
  expect(farmV2SpiritOverview({...input, petState:qilin,qualification:798}).active).toBeNull();
  expect(farmV2SpiritOverview({...input, petState:qilin,qualification:799}).fields[0].estimate).toBe(23);
});
