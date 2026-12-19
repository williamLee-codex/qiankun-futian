import {sql, type SQL} from "drizzle-orm";
import type {FarmLandId} from "../../../qiankun-farm/src/game/v2/canonicalLandData";

type Reader={execute(statement:SQL):Promise<{rows:Record<string,unknown>[]} >};
type StampReader={harvestSettlementV1?:{batchByLand?:Partial<Record<FarmLandId,{plantedAt:number}>>}};
const notReady=()=>new Error("FARM_HARVEST_CARRY_NOT_READY");

export function parseHarvestCarryCutover(raw:unknown):number|undefined {
  if(typeof raw!=="string"||!/^[1-9][0-9]{12,15}$/.test(raw))return undefined;
  const epoch=Number(raw);
  return Number.isSafeInteger(epoch)&&epoch<=864e13?epoch:undefined;
}
export function isFarmHarvestBatchStamped(warehouse:StampReader,land:FarmLandId,plantedAt:number|null){
  return plantedAt!==null&&Number.isSafeInteger(plantedAt)&&warehouse.harvestSettlementV1?.batchByLand?.[land]?.plantedAt===plantedAt;
}

// 0051 behavior. Don't start enrolling batches until the authentic shared
// farmer cutover routine, its grants, and all calling routes are verified.
export async function readFarmHarvestEnrollment(tx:Reader,now:number,env:Record<string,string|undefined>=process.env){
  if(env.FARM_V2_ADDITIVE_HARVEST_ENABLED!=="1")return undefined;
  const configured=parseHarvestCarryCutover(env.FARM_V2_ADDITIVE_HARVEST_FROM_MS);
  if(configured===undefined||!Number.isSafeInteger(now))throw notReady();
  if(now<configured)return undefined;
  const capability=await tx.execute(sql`SELECT EXISTS(
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='farm_v2_rewards' AND p.proname='farmer_growth_cutover' AND p.pronargs=0
    AND pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE') AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
  ) AS available`);
  if(capability.rows[0]?.available!==true)throw notReady();
  const r=await tx.execute(sql`select farm_v2_rewards.farmer_growth_cutover()::text as epoch`);
  if(parseHarvestCarryCutover(r.rows[0]?.epoch)!==configured)throw notReady();
  return configured;
}
