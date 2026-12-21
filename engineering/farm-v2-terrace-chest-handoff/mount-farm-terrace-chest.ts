import {createFarmTerraceChestHandler} from "../../artifacts/api-server/src/routes/farm-v2-terrace-chest";
type RequestHandler = ReturnType<typeof createFarmTerraceChestHandler>;
type Pool = {query(statement:string,values:unknown[]):Promise<{rows:{result?:unknown}[]}>};
export function mountFarmTerraceChest(router:{
 get(path:string,handler:RequestHandler):unknown;
 post(path:string,handler:RequestHandler):unknown;
},pool:Pool) {
 const read=async(actor:string)=>(await pool.query(
   "SELECT farm_v2_terrace_chest_delivery.read_mine($1::uuid) AS result",[actor])).rows[0]?.result;
 const handle=createFarmTerraceChestHandler({
   enabled:()=>process.env.FARM_V2_TERRACE_CHEST_ENABLED==="1",
   read,
   open:async(actor,cmd)=>(await pool.query(
     "SELECT farm_v2_terrace_chest_delivery.open_mine($1::uuid,$2::uuid,$3::text,$4::integer) AS result",
     [actor,cmd.id,cmd.tier,cmd.mode==="one"?1:2147483647])).rows[0]?.result,
 });
 router.get("/farm/v2/terrace/chests",handle);
 router.post("/farm/v2/terrace/chests",handle);
}
