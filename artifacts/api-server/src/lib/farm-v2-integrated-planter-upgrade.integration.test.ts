import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { it,expect,vi } from "vitest";

const target=process.env.FARM_V2_PLANTER_HTTP_TEST_URL;
it.skipIf(!target)("applies all three exact-tier upgrades through the combined Farm API using independent local PostgreSQL", async () => {
  const uri=new URL(target!);
  if(uri.username!=="postgres"||uri.hostname!=="127.0.0.1"||uri.port!=="57648"||uri.pathname!=="/farm_v2_chaos_qa")throw new Error("ISOLATED_TEST_DATABASE_REQUIRED");
  const nativeFetch=globalThis.fetch;
  const owner=randomUUID(), other=randomUUID();
  const runtime=new URL(uri);runtime.username="farm_v2_runtime";
  vi.stubEnv("DATABASE_URL",runtime.toString());
  vi.stubEnv("VERCEL_ENV","");
  vi.stubEnv("FARM_V2_ENTRY_ENABLED","1");
  vi.stubEnv("PLATFORM_BASE_URL","https://platform.test");
  vi.stubEnv("FARM_V2_BRIDGE_SHARED_SECRET","fixture-only-in-memory");
  vi.stubEnv("REPLIT_APP_SHARED_SECRET","fixture-only-in-memory");
  vi.stubEnv("FARM_V2_TALISMAN_ENABLED","0");
  const {pool}=await import("@workspace/db");
  const admin=new (pool.constructor as new (options:{connectionString:string})=>typeof pool)({connectionString:uri.toString()});
  expect((await pool.query("select current_user as role")).rows[0].role).toBe("farm_v2_runtime");
  const {ensureFarmV2PlayerInitialized}=await import("./farm-v2-init");
  const grades=["黃","玄","地","天"] as const;
  const items=["yellow_upgrade","mystic_upgrade","earth_upgrade"] as const;
  const pots=Array.from({length:6},(_,i)=>({id:"upgrade-"+(i+1),species:i+1,grade:grades[0],displayed:i%2===0,acquiredAt:100+i}));
  for(const id of [owner,other]){
    await admin.query("insert into auth.users(id) values($1)",[id]);
    await ensureFarmV2PlayerInitialized({userId:id});
    await admin.query("insert into core_wallets(owner_id,status) values($1,'active') on conflict(owner_id) do nothing",[id]);
    const workshop={pots,decor:[],potGallery:{},decorGallery:{},materials:{},formations:[]};
    await admin.query("update farm_v2_player_state set warehouse_state=jsonb_set(warehouse_state,'{workshop}',$2) where user_id=$1",[id,workshop]);
    await admin.query("insert into farm_v2_consumable_balances(user_id,item_id,quantity) select $1,item,6 from unnest($2::text[]) item",[id,items]);
  }
  const token=(index:number)=>"fvs1."+(index===1?"V":"Y").repeat(43);
  vi.stubGlobal("fetch",async (input:URL|string,init?:RequestInit)=>{
    const url=new URL(String(input));
    if(url.hostname!=="platform.test")throw new Error("Network fixture rejects external destinations");
    const payload=JSON.parse(String(init?.body));
    if(url.pathname.endsWith("/identity")){
      const userId=payload.launchToken===token(1)?owner:payload.launchToken===token(2)?other:null;
      if(!userId)return Response.json({error:"FARM_SESSION_NOT_ACTIVE"},{status:401});
      return Response.json({userId,appId:"qiankun-futian",expiresAt:new Date(Date.now()+600000).toISOString()});
    }
    if(url.pathname.endsWith("/authorization"))return Response.json(payload.phase==="end"?
      {settled:true}:{operationId:payload.operationId,effectivePaidCrystals:0});
    throw new Error("Unknown fixture route");
  });
  const {default:app}=await import("../app");
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    const addr=server.address();if(!addr||typeof addr==="string")throw Error("missing server");
    const send=async(path:string,key:string,body:object={},actor=1,expected=200)=>{
      const res=await nativeFetch("http://127.0.0.1:"+addr.port+"/api/farm/v2/"+path,{method:"POST",
        headers:{authorization:"Bearer "+token(actor),"content-type":"application/json","x-request-id":key},
        body:JSON.stringify(body)});
      const result=await res.json();
      if(expected===200)expect(res.status,JSON.stringify(result)).toBe(200);
      else expect(res.status,JSON.stringify(result)).toBe(expected);
      return result;
    };
    const submit=(itemId:string,species:number,requestId:string,expected=200,actor=1)=>send("consumables/planter-upgrade",requestId,{itemId,potId:"upgrade-"+species},actor,expected);
    await submit(items[0],1,"before-activation",404);
    const apply=(file:string)=>admin.query(readFileSync(new URL("../../docs/sql/"+file,import.meta.url),"utf8"));
    await apply("farm-v2-planter-upgrades-activate.sql");
    await submit(items[1],1,"wrong-tier",409);
    await submit("random_earth_pot",1,"wrong-item",400);
    for(let t=0;t<3;t++){
      const item=items[t];
      for(let i=1;i<=6;i++){
        const req="rank-"+t+"-species-"+i;
        const expected={successful:true,potId:"upgrade-"+i,species:i,itemId:item,fromGrade:grades[t],toGrade:grades[t+1]};
        if(i===1){
          const both=await Promise.all([submit(item,i,req),submit(item,i,req)]);
          expect(both).toEqual([expected,expected]);
        } else expect(await submit(item,i,req)).toEqual(expected);
      }
    }
    const {rows}=await admin.query("select item_id,quantity from farm_v2_consumable_balances where user_id=$1 order by item_id",[owner]);
    expect(rows).toHaveLength(3);expect(rows.every(b=>b.quantity===0)).toBe(true);
    expect((await admin.query("select count(*)::int n,sum(quantity)::int debit from farm_v2_consumable_ledger where user_id=$1",[owner])).rows[0]).toEqual({n:18,debit:-18});
    const state=async(id:string)=>(await admin.query("select warehouse_state#>'{workshop,pots}' as items from farm_v2_player_state where user_id=$1",[id])).rows[0].items;
    expect(await state(owner)).toEqual(pots.map(p=>({...p,grade:"天"})));
    expect(await state(other)).toEqual(pots);
    await apply("farm-v2-planter-upgrades-pause.sql");
    await submit(items[0],2,"after-pause",404,2);
    expect(await state(other)).toEqual(pots);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    vi.unstubAllGlobals();vi.unstubAllEnvs();await pool.end();await admin.end();
  }
},35000);
