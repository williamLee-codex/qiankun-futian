type Query=(sql:string,values:unknown[])=>Promise<{rows:Record<string,unknown>[]}>;
type Env=Readonly<Record<string,string|undefined>>;
const record=(x:unknown):x is Record<string,unknown>=>Boolean(x&&typeof x==="object"&&!Array.isArray(x));

/** The legacy per-species state cannot report per-pot progress. No fallback. */
export function mountainInstanceAuthority(query:Query,env:()=>Env=()=>process.env){
 const stateEnabled=()=>env().FARM_V2_MOUNTAIN_STATE_V1_ENABLED==="1";
 const canPlant=()=>stateEnabled()&&env().FARM_V2_MOUNTAIN_PLANT_V1_ENABLED==="1";
 return Object.freeze({
   canPlant,
   async read(owner:string){
    if(!stateEnabled())return null;
    const {rows}=await query("select public.farm_v2_mountain_instance_snapshot($1::uuid) as result",[owner]);
    const data=rows.length===1?rows[0].result:null;
    return record(data)&&data.ownerId===owner?{ownerId:owner,snapshot:data.snapshot}:null;
   },
   async plant(owner:string,requestId:string,species:number){
    if(!canPlant())return null;
    if(!Number.isInteger(species)||species<1||species>6)throw Error("MERIT_SPECIES_INVALID");
    const {rows}=await query("select public.farm_v2_mountain_plant_instance($1::uuid,$2::uuid,$3::int) as result",[owner,requestId,species]);
    const data=rows.length===1?rows[0].result:null;
    return record(data)&&data.status==="committed"&&data.requestId===requestId&&data.species===species?data:null;
   },
 });
}
