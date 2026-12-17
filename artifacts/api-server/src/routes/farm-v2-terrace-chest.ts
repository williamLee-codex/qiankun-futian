import type {IRouter,RequestHandler} from "express";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rewardCodes=new Set(["T01","T02","T03","T04","T05","T06","T07","T08","T09","T10","T11","T12",
  "vermilion_fruit","bodhi_fruit","creation_fruit","spirit_sand","celestial_jade_marrow"]);
type Command={tier:"F"|"L"|"X";mode:"one"|"all";id:string};
type Row=Record<string,unknown>;
function row(input:unknown):Row {
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("CHEST_FORMAT");
  return input as Row;
}
function requestBody(input:unknown):Command {
  const value=row(input);
  if(Object.keys(value).length!==3 || !Object.hasOwn(value,"tier") || !Object.hasOwn(value,"mode") || !Object.hasOwn(value,"id"))
    throw Error("CHEST_INPUT");
  const {tier,mode,id}=value;
  if((tier!=="F"&&tier!=="L"&&tier!=="X")||(mode!=="one"&&mode!=="all")||typeof id!=="string"||!uuid.test(id))
    throw Error("CHEST_INPUT");
  return {tier,mode,id:id.toLowerCase()};
}
function counts(input:unknown) {
  const result=row(input);
  if(result.status!=="ok")throw Error("CHEST_FORMAT");
  const source=row(result.sealed);
  const count=(key:string)=>{
    const value=Object.hasOwn(source,key)?source[key]:0;
    if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0)throw Error("CHEST_FORMAT");
    return value;
  };
  return {status:"ok",sealed:{F:count("F"),L:count("L"),X:count("X")}};
}
function receipt(input:unknown) {
  const result=row(input);
  if(result.status!=="opened"||!Array.isArray(result.items))throw Error("CHEST_FORMAT");
  const totals:Record<string,number>=Object.create(null);
  const received=new Set<string>();
  const items=result.items.map(entry=>{
    const {chest_id,reward,amount}=row(entry);
    if(typeof chest_id!=="string"||!uuid.test(chest_id)||received.has(chest_id.toLowerCase())||
        typeof reward!=="string"||!rewardCodes.has(reward)||typeof amount!=="number"||!Number.isSafeInteger(amount)||amount<=0)
      throw Error("CHEST_FORMAT");
    received.add(chest_id.toLowerCase());
    const sum=(totals[reward]??0)+amount;
    if(!Number.isSafeInteger(sum))throw Error("CHEST_FORMAT");
    totals[reward]=sum;
    return {chest_id,reward,amount};
  });
  return {status:"opened",items,totals};
}
/** Mounted only after the Farm V2 launch identity guard. */
export function createFarmTerraceChestHandler(deps:{
  read(actor:string):Promise<unknown>;
  open(actor:string,command:Command):Promise<unknown>;
  enabled():boolean;
}):RequestHandler {
  return async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    const actor:unknown=res.locals.authenticatedUserId;
    if(typeof actor!=="string"||!uuid.test(actor)||res.locals.authenticatedAppId!=="qiankun-futian"){
      res.status(403).json({error:"TERRACE_CHEST_FARM_IDENTITY_REQUIRED"}); return;
    }
    if(!deps.enabled()){res.status(503).json({error:"TERRACE_CHEST_CLOSED"});return;}
    if(req.method!=="GET"&&req.method!=="POST"){res.status(405).json({error:"TERRACE_CHEST_METHOD"});return;}
    let command:Command|undefined;
    try{
      if(Object.keys(req.query).length || (req.method==="GET"&&req.body!=null))throw Error("CHEST_INPUT");
      if(req.method==="POST")command=requestBody(req.body);
    }catch{res.status(400).json({error:"TERRACE_CHEST_INPUT"});return;}
    try{res.json(command ? receipt(await deps.open(actor,command)) : counts(await deps.read(actor)));}
    catch{res.status(503).json({error:"TERRACE_CHEST_UNCONFIRMED"});}
  };
}

type Pool = {query(statement:string,values:unknown[]):Promise<{rows:{result?:unknown}[]}>};
export function mountFarmTerraceChest(router:Pick<IRouter,"get"|"post">,pool:Pool) {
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
