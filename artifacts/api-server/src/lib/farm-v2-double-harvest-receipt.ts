import {sql, type SQL} from "drizzle-orm";
import type {FarmLandId} from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import {depositHarvest,type FarmWarehouse} from "../../../qiankun-farm/src/game/v2/warehouseRuntime";

type Tx={execute(statement:SQL):Promise<{rows:Record<string,unknown>[]}>};

// This is a receipt adapter, not a new grant or reward routine. Attach only
// within the original idempotent, owner-locked transaction after SQL parity.
export async function redeemArmedDouble(tx:Tx,input:{
  actorId:string;requestId:string;ownerId?:string;landId:FarmLandId;warehouse:FarmWarehouse;
},env:Record<string,string|undefined>=process.env){
  if(env.FARM_V2_TALISMAN_ENABLED!=="1")return {warehouse:input.warehouse,bonus:0};
  const owner=input.ownerId??input.actorId;
  const {rows}=await tx.execute(sql`select farm_v2_rewards.finish_double_harvest(${input.actorId},${input.requestId},${owner},${input.landId}) as bonus`);
  const bonus=rows[0]?.bonus;
  if(typeof bonus!=="number"||!Number.isSafeInteger(bonus)||bonus<0)throw new Error("INVALID_FARM_HARVEST_BONUS");
  return {warehouse:bonus?depositHarvest(input.warehouse,input.landId,bonus):input.warehouse,bonus};
}
