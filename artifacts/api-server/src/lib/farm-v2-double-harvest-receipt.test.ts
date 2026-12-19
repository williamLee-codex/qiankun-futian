import {PgDialect} from "drizzle-orm/pg-core";
import {expect,it,vi} from "vitest";
import {createEmptyFarmWarehouse} from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import {redeemArmedDouble} from "./farm-v2-double-harvest-receipt";

const warehouse=createEmptyFarmWarehouse();
const input={actorId:"actor",ownerId:"friend",requestId:"req",landId:4 as const,warehouse};
it("contributes no reward and sends no SQL when talisman redemption is off",async()=>{
 const tx={execute:vi.fn()};
 expect(await redeemArmedDouble(tx,input,{})).toEqual({warehouse,bonus:0});
 expect(tx.execute).not.toHaveBeenCalled();
});
it("adds only the committed whole crop amount to the intended owner's field",async()=>{
 const tx={execute:vi.fn(async(_statement:import("drizzle-orm").SQL)=>({rows:[{bonus:3}]}))};
 const result=await redeemArmedDouble(tx,input,{FARM_V2_TALISMAN_ENABLED:"1"});
 expect(result.bonus).toBe(3);
 expect(result.warehouse.crops[4]).toBe(3);
 expect(warehouse.crops[4]).toBe(0);
 const query=new PgDialect().sqlToQuery(tx.execute.mock.calls[0][0]);
 expect(query.sql).toBe("select farm_v2_rewards.finish_double_harvest($1,$2,$3,$4) as bonus");
 expect(query.params).toEqual(["actor","req","friend",4]);
});
it.each([undefined,"3",-1,0.5,Infinity])("rejects invalid SQL result %s",async(bonus)=>{
 const tx={execute:vi.fn(async()=>({rows:[{bonus}]}))};
 await expect(redeemArmedDouble(tx,input,{FARM_V2_TALISMAN_ENABLED:"1"})).rejects.toThrow("INVALID_FARM_HARVEST_BONUS");
});
