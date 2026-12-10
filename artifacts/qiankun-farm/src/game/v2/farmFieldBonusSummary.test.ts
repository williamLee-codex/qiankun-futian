
import { expect, it } from "vitest";
import { farmFieldBonusSummary } from "./farmFieldBonusSummary";
import { PREMIUM_FORMATION_ID } from "./formationCatalog";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { workshopState } from "./workshopRuntime";
import { mapServerLands } from "./farmV2SceneAdapter";
import { FARM_V2_LANDS } from "./canonicalLandData";

const now=Date.UTC(2026,11,7,21);
const warehouse = createEmptyFarmWarehouse();
const plots = mapServerLands(FARM_V2_LANDS.map((land) => ({
  landId: land.id, accessActive: land.id !== 6, lifecycle: land.id === 6 ? "LOCKED" : land.id === 1 ? "GROWING" : "EMPTY",
  plantedQuantity: land.id === 1 ? land.capacity : 0, plantedAt: land.id === 1 ? now - 60_000 : null,
  maturesAt: land.id === 1 ? now + 14_340_000 : null,
})));

it("uses exact Farm V2 stats and separates a batch's recorded duration", () => {
  const board=farmFieldBonusSummary({...warehouse,workshop:{...workshopState(warehouse),
    activeFormation:PREMIUM_FORMATION_ID,formations:[{id:PREMIUM_FORMATION_ID,expiresAt:null}],
    pots:[
      {id:"six",displayed:true,species:6,grade:"神",acquiredAt:now},
      {id:"hidden",displayed:false,species:2,grade:"玄",acquiredAt:now},
    ],
  }},plots,now-1000,now);
  expect(board).toMatchObject({activeFormation:"太虛星河大陣",growth:20,harvest:15,coin:15,newbie:true,lingyun:36,extraFriends:0});
  expect(board.rows).toHaveLength(6);
  expect(board.rows[0]).toMatchObject({baseMs:14_400_000,nextMs:12_000_000,recordedMs:14_400_000,baseYield:20,currentYield:138});
  expect(board.rows[5]).toMatchObject({baseMs:216_000_000,nextMs:180_000_000,baseYield:1,currentYield:12,unlocked:false});
});

it("does not count expired formations, or any pot as a harvest or speed boost", () => {
  const board=farmFieldBonusSummary({...warehouse,workshop:{...workshopState(warehouse),
    activeFormation:PREMIUM_FORMATION_ID,formations:[{id:PREMIUM_FORMATION_ID,expiresAt:now}],
    pots:[{id:"shown",displayed:true,species:2,grade:"地",acquiredAt:now}],
  }},plots,now-7*24*3_600_000,now);
  expect(board).toMatchObject({activeFormation:null,growth:0,harvest:0,coin:0,newbie:false,lingyun:3});
  for(const row of board.rows) {
    expect(row.nextMs).toBe(row.baseMs);expect(row.currentYield).toBe(row.baseYield);
  }
});


it("reports only displayed Red Ginseng capacity independently of other pots' Lingyun", () => {
  const board=farmFieldBonusSummary({...warehouse,workshop:{...workshopState(warehouse),
    pots:[
      {id:"red",displayed:true,species:3,grade:"天",acquiredAt:now},
      {id:"chaos",displayed:true,species:6,grade:"神",acquiredAt:now},
      {id:"red-hidden",displayed:false,species:3,grade:"神",acquiredAt:now},
    ],
  }},plots,null,now);
  expect(board).toMatchObject({lingyun:41,extraFriends:20});
});

it("previews the current friend boost for new sowing but uses the recorded one for an existing batch",()=>{
 const stamped={...warehouse,harvestSettlementV1:{carryByLand:{1:90},batchByLand:{
   1:{plantedAt:now-60_000,planterPercent:0,friendshipPercent:1},
 }}};
 const board=farmFieldBonusSummary(stamped,plots,now-10*24*3_600_000,now,true,{growthPercent:10,harvestPercent:10});
 expect(board.rows[0]).toMatchObject({nextMs:Math.ceil(14_400_000*100/110),recordedMs:14_400_000,currentYield:21,carry:90});
 expect(board.rows[1]).toMatchObject({baseYield:10,currentYield:11});
});
