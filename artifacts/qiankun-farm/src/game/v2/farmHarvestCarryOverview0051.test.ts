import {expect,it} from "vitest";
import {projectFarmHarvestCarryOverview} from "./farmHarvestCarry";
import {createEmptyFarmWarehouse} from "./warehouseRuntime";

it("projects released exact hundredths, durations, carry-only mode and excludes spirit from land 6",()=>{
 const now=Date.UTC(2026,11,17), firstFarmEnteredAt=now-30*86400000;
 const warehouse=createEmptyFarmWarehouse();
 const input={active:true,now,firstFarmEnteredAt,warehouse,spiritYieldPercent:10};
 const overview=projectFarmHarvestCarryOverview(input);
 expect(overview?.fields).toHaveLength(6);
 expect(overview?.fields[0]).toMatchObject({id:1,nextMs:4*3600000,exactPlants:2200,spirit:10});
 expect(overview?.fields[5]).toMatchObject({id:6,nextMs:60*3600000,exactPlants:100,spirit:0});
 expect(projectFarmHarvestCarryOverview({...input,firstFarmEnteredAt:now-100} )?.fields[0])
   .toMatchObject({exactPlants:12200});
 expect(projectFarmHarvestCarryOverview({...input,active:false})).toBeNull();
 expect(projectFarmHarvestCarryOverview({...input,active:false,warehouse:{
   ...warehouse,harvestSettlementV1:{batchByLand:{},carryByLand:{1:48}},
 }})?.fields[0]).toEqual({id:1,carry:48});
});
